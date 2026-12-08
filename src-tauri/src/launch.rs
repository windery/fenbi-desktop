//! 启动参数：跳转目标、窗口入口和诊断开关。三样都有默认值，都能用环境变量覆盖。
//!
//! - 两个地址由 [`resolve_urls`] 在 `tauri::Builder::run()` 之前一次读好、校验好，`lib.rs` 只调它。
//!   放行策略本身是纯逻辑，在 `login_state::entry_url_policy`。
//! - 诊断开关 [`debug_enabled`] 每次现读：打诊断日志的地方（`lib.rs`、`login_watch.rs`）和页面脚本包都看它。

use crate::login_state;

/// 刷题入口页 = 题库目录页。
///
/// 这个页面会由粉笔自己**恢复用户上次选择的题库分类**，所以 wrapper 不需要
/// 知道用户刷的是行测还是事业单位，跳过去就行。
const PRACTICE_URL: &str = "https://www.fenbi.com/spa/tiku/guide/catalog";

/// 诊断日志开关。debug 构建默认开；release 下用环境变量打开：
///   FENBI_DEBUG=1 open -a 粉笔刷题
/// 打开后注入脚本会把行为日志送到 127.0.0.1:8799（见 CONTRIBUTING.md 排查一节）。
pub fn debug_enabled() -> bool {
    if cfg!(debug_assertions) {
        return true;
    }
    matches!(
        std::env::var("FENBI_DEBUG").as_deref(),
        Ok("1") | Ok("true") | Ok("yes")
    )
}

/// 环境变量覆盖，仅用于对着本地假站点验证跳转逻辑：
///   FENBI_PRACTICE_URL   跳转目标（注入脚本里的 TARGET_URL）
///   FENBI_ENTRY_URL      窗口初始加载的 URL（不设则等于目标）
fn practice_url() -> String {
    std::env::var("FENBI_PRACTICE_URL").unwrap_or_else(|_| PRACTICE_URL.to_string())
}

fn entry_url(target: &str) -> String {
    std::env::var("FENBI_ENTRY_URL").unwrap_or_else(|_| target.to_string())
}

/// 解析并放行一个会进入 WebView 的 URL。
///
/// 这两个地址都可以被环境变量覆盖，所以必须校验：入口决定窗口加载什么，
/// 跳转目标会被序列化进注入脚本。放行策略在 `login_state::entry_url_policy`。
fn parse_checked_url(raw: &str, what: &str) -> Result<tauri::Url, Box<dyn std::error::Error>> {
    let url = tauri::Url::parse(raw).map_err(|e| format!("{what}不是合法 URL：{raw}（{e}）"))?;
    login_state::entry_url_policy(url.scheme(), url.host_str())
        .map_err(|e| format!("{what}被拒绝：{raw}（{e}）"))?;
    Ok(url)
}

/// 启动前把两个会被环境变量覆盖的地址解析并校验好。
/// 返回 `(跳转目标原文, 解析后的跳转目标, 解析后的窗口入口)`。
///
/// 必须在 `tauri::Builder::run()` **之前**调用：setup 里返回的错误会被 Tauri 的
/// 事件循环当成"无法 unwind 的 panic"处理，打出一屏 backtrace，
/// 真正的拒绝原因反而被埋掉。
pub fn resolve_urls() -> Result<(String, tauri::Url, tauri::Url), Box<dyn std::error::Error>> {
    let target = practice_url();
    let entry = entry_url(&target);
    // 入口决定窗口加载什么，跳转目标会被序列化进注入脚本，两个都要先放行
    let parsed_target = parse_checked_url(&target, "跳转目标")?;
    let parsed_entry = parse_checked_url(&entry, "窗口入口")?;
    Ok((target, parsed_target, parsed_entry))
}

#[cfg(test)]
mod tests;
