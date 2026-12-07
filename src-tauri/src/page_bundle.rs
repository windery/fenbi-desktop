//! 页面脚本包：注入粉笔页面的那一整串脚本。
//!
//! 清单只有一份，是仓库顶层的 `page/manifest.json`：拼哪几个脚本、按什么顺序、哪个只在 debug 构建里拼、
//! 有哪些占位符。顺序为什么这样排，写在清单每一项的 `note` 里。`build.rs` 读清单生成 [`SCRIPTS`] 和
//! [`PLACEHOLDERS`]；测试用的 `scripts/page-bundle.mjs` 读的是同一份清单。
//!
//! 对外只有 [`assemble`]：给启动时的设置、跳转目标和诊断开关，拿回拼好、占位符都填好的整串脚本，
//! 交给 `WebviewBuilder::initialization_script`。

/// 清单里的一个脚本。
pub(crate) struct PageScript {
    /// 文件名，只用于诊断。
    #[allow(dead_code)]
    pub name: &'static str,
    /// 源文件的绝对路径：debug 构建运行时从这里读，改脚本重开应用就生效，不用重编译。
    pub path: &'static str,
    /// 编译时 `include_str!` 进来的内容：release 只用它；debug 下源文件读不到时也用它。
    pub embedded: &'static str,
    /// 只在 debug 构建里拼（诊断片段）。
    pub debug_build_only: bool,
}

include!(concat!(env!("OUT_DIR"), "/page_scripts.rs"));

/// 填进占位符的值。
pub(crate) struct Fill<'a> {
    /// 启动时的功能设置，JSON 对象（`Settings::to_js`）。
    pub settings: &'a str,
    /// 跳转目标，已经序列化成带引号的 JSON 字符串字面量。
    pub target: &'a str,
    /// 诊断日志开关。
    pub debug: bool,
}

/// 按清单顺序拼出注入粉笔页面的脚本，并填好全部占位符。
pub(crate) fn assemble(fill: &Fill) -> String {
    assemble_with(fill, cfg!(debug_assertions), load)
}

/// [`assemble`] 的实现。构建模式和读脚本的办法由参数给，测试按 release 拼、换掉读脚本的办法。
fn assemble_with(fill: &Fill, debug_build: bool, load: impl Fn(&PageScript) -> String) -> String {
    let joined = SCRIPTS
        .iter()
        .filter(|script| debug_build || !script.debug_build_only)
        .map(load)
        .collect::<Vec<_>>()
        .join("\n");
    // 用户数据（设置）最后填：填进去的值不会再被后面的替换扫到。
    values(fill)
        .iter()
        .fold(joined, |script, (key, value)| script.replace(key, value))
}

/// 每个占位符填什么，按填的先后排。清单里的占位符和这里必须一一对应（有测试锁住）。
fn values(fill: &Fill) -> [(&'static str, String); 4] {
    [
        // 快捷键表填的是 Rust 编译进去、拿来校验的同一份，粉笔页面和 Rust 不会各用一份。
        ("__SHORTCUT_TABLE__", super::shortcuts::RAW.to_string()),
        ("__DEBUG__", fill.debug.to_string()),
        ("__TARGET_URL__", fill.target.to_string()),
        ("__FENBI_SETTINGS__", fill.settings.to_string()),
    ]
}

/// debug 构建优先读源文件，读不到（例如二进制拷到了别的机器上）就用编译进去的那份；release 只用编译进去的。
fn load(script: &PageScript) -> String {
    if cfg!(debug_assertions)
        && let Ok(text) = std::fs::read_to_string(script.path)
    {
        return text;
    }
    script.embedded.to_string()
}

#[cfg(test)]
mod tests;
