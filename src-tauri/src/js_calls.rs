//! Rust 调两个页面里 `window.__fenbi*` 函数时 `eval` 的那一行脚本。每个函数名只在这里写一次。
//!
//! - 函数由页面自己挂在 `window` 上：工具栏页面的在 `toolbar/`，粉笔页面的在 `page/`。测试锁住这里调的每个函数
//!   在那一侧都挂了。
//! - 页面还没挂上（文档刚提交、脚本还没跑）时什么都不做：`window.f && window.f(…)`。推设置例外，见 [`apply_settings`]。
//! - 参数在这里变成 JS 字面量：文字用 JSON 序列化，逃不出字符串；数字原样；调用方给的快照和设置已经是 JSON。
//! - 往哪个页面 `eval`、什么时候 `eval`（例如推给粉笔页面之前先过 `settings::push_allowed`）由调用方决定。

/// `window.<name> && window.<name>(<args>);`
fn call(name: &str, args: &str) -> String {
    format!("window.{name} && window.{name}({args});")
}

fn text_literal(text: &str) -> String {
    serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into())
}

// ── 工具栏页面（toolbar/）────────────────────────────

/// 叫工具栏页面重读状态（`toolbar_state` 命令）再重画。
pub fn refresh_toolbar() -> String {
    call("__fenbiRefreshToolbar", "")
}

/// 把一份工具栏状态快照（JSON 数组，见 `toolbar.rs` 的 `ToolbarSnapshot`）直接交给工具栏页面。
pub fn apply_toolbar_state(snapshot: &str) -> String {
    call("__fenbiApplyToolbarState", snapshot)
}

/// 在工具栏状态位上显示一种固定提示。`kind` 由调用方先核对过（`toolbar.rs` 的 `PAGE_HINTS`）。
pub fn show_hint(kind: &str, value: u32) -> String {
    call(
        "__fenbiShowHint",
        &format!("{}, {value}", text_literal(kind)),
    )
}

/// 在工具栏的提示位上显示一句报错。
pub fn show_error(text: &str) -> String {
    call("__fenbiShowError", &text_literal(text))
}

// ── 粉笔页面（page/）─────────────────────────────────

/// 提醒页面重读登录判定快照（init.js）。只喊一声，不带序号或判定（理由见 lib.rs 的 `refresh_page_decision`）。
pub fn refresh_login_decision() -> String {
    call("__fenbiRefreshLoginDecision", "")
}

/// 「清除全部标记」之后：页面清掉已经显示的划词标记，换上新代次（highlight.js）。
pub fn clear_marks(generation: u64) -> String {
    call("__fenbiClearMarks", &generation.to_string())
}

/// 仅 debug 构建：驱动站点自己的「退出登录」（init-debug.js），验证登出检测链路。
#[cfg(debug_assertions)]
pub fn debug_request_logout() -> String {
    call("__fenbiDebugRequestLogout", "")
}

/// 把一份设置（JSON 对象）推给粉笔页面（page-settings.js）。
/// 文档刚提交时这段 eval 可能先于 initialization_script 执行：那时入口还没有，就把值放在
/// `window.__fenbiLatestSettings`，page-settings.js 一开始接过去。
pub fn apply_settings(settings: &str) -> String {
    APPLY_TEMPLATE.replace("__SETTINGS__", settings)
}

/// `tests/js/highlight.test.mjs` 读这一行，在替身里执行同一段脚本。
const APPLY_TEMPLATE: &str = "if (window.__fenbiApplySettings) window.__fenbiApplySettings(__SETTINGS__); else window.__fenbiLatestSettings = __SETTINGS__;";

#[cfg(test)]
mod tests;
