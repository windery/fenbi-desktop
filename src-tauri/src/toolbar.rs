//! App-owned toolbar and content occupy separate child WebViews.
use super::js_calls;
use super::store;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, Webview, Window};

pub const CONTENT: &str = "main"; // Preserve the existing webview identity and data store.
pub const TOOLBAR: &str = "toolbar";
pub const EXPANDED_HEIGHT: f64 = 36.0;
pub const COLLAPSED_HEIGHT: f64 = 24.0;

/// 工具栏页面要画的状态。`revision` 每变一次加一，页面靠它丢掉晚到的旧快照。
#[derive(Clone, Copy, Debug, PartialEq)]
struct View {
    revision: u64,
    collapsed: bool,
    /// 设置页面开着没有。只活在内存里，重启后是关着的。
    settings_open: bool,
    practice_page: bool,
}

type ToolbarSnapshot = (u64, bool, bool, bool, bool);

impl View {
    fn snapshot(self, updates: &super::update::UpdateState) -> ToolbarSnapshot {
        (
            self.revision,
            self.collapsed,
            updates.has_unseen_update(),
            self.settings_open,
            self.practice_page,
        )
    }

    fn update_practice_page(&mut self, url: &tauri::Url) -> bool {
        let practice = matches!(super::marks::practice_of(url), Some((_, false)));
        if self.practice_page == practice {
            return false;
        }
        self.practice_page = practice;
        self.revision += 1;
        true
    }

    /// 设置页面开着时，工具栏上只有齿轮能用。
    fn actions_enabled(&self) -> bool {
        !self.settings_open
    }

    /// 返回有没有真的切换。
    fn toggle_collapsed(&mut self) -> bool {
        if !self.actions_enabled() {
            return false;
        }
        self.revision += 1;
        self.collapsed = !self.collapsed;
        true
    }

    /// 返回有没有真的切换。收起时也能开（快捷键 ⌘, / Ctrl+,，WP-96）：设置页面撑满窗口，和收没收起无关；
    /// 关掉后回到原来的收起 / 展开状态。
    fn toggle_settings(&mut self) -> bool {
        self.revision += 1;
        self.settings_open = !self.settings_open;
        true
    }
}

/// 工具栏收起状态的文件名（数据目录里，见 store.rs）。内容是 `collapsed` 或 `expanded`。
const STATE_FILE: &str = "toolbar-state";
/// 这个文件不会比这更大；更大的不是包装层写的，当作展开。
const MAX_STATE_BYTES: usize = 64;

pub struct ToolbarState {
    view: Mutex<View>,
    target: String,
    /// 收起状态存在哪个文件；空表示不存盘。
    state_path: Option<PathBuf>,
}

impl ToolbarState {
    pub fn new(app: &tauri::AppHandle, target: &str) -> Self {
        Self::open(store::path(app, STATE_FILE), target)
    }

    /// 读回上次的收起状态。文件没有或读不懂，就是展开。
    fn open(state_path: Option<PathBuf>, target: &str) -> Self {
        let collapsed = state_path
            .as_deref()
            .and_then(|path| store::read_capped(path, MAX_STATE_BYTES))
            .is_some_and(|s| s.trim() == "collapsed");
        Self {
            view: Mutex::new(View {
                revision: 0,
                collapsed,
                settings_open: false,
                practice_page: false,
            }),
            target: target.into(),
            state_path,
        }
    }

    /// 展开 / 收起工具栏并存盘，返回有没有真的切换（设置页面开着时不切）。存盘失败只打日志。
    fn toggle_collapsed(&self) -> bool {
        let collapsed = {
            let mut view = self.view.lock().unwrap();
            if !view.toggle_collapsed() {
                return false;
            }
            view.collapsed
        };
        if let Some(path) = &self.state_path {
            let text = if collapsed { "collapsed" } else { "expanded" };
            if let Err(e) = store::write_atomically(path, text.as_bytes()) {
                eprintln!("[fenbi-wrapper] toolbar state save: {e}");
            }
        }
        true
    }
}

pub fn local_url_allowed(url: &tauri::Url) -> bool {
    ((url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && url.host_str() == Some("tauri.localhost")))
        && matches!(url.path(), "" | "/" | "/index.html")
}

pub(crate) fn require_toolbar(label: &str) -> Result<(), String> {
    if label == TOOLBAR {
        Ok(())
    } else {
        Err("仅本地工具栏可调用此命令".into())
    }
}

pub(crate) fn require_content(label: &str) -> Result<(), String> {
    if label == CONTENT {
        Ok(())
    } else {
        Err("仅粉笔页面可调用此命令".into())
    }
}

#[tauri::command]
pub fn toolbar_state(
    webview: Webview,
    state: tauri::State<'_, ToolbarState>,
    updates: tauri::State<'_, super::update::UpdateState>,
) -> Result<ToolbarSnapshot, String> {
    require_toolbar(webview.label())?;
    let view = *state.view.lock().map_err(|e| e.to_string())?;
    Ok(view.snapshot(&updates))
}

/// 页面只需通知地址可能变了。Rust 核实当前地址，跨入或离开做题页才推新快照。
pub fn refresh_practice_page(webview: &Webview) -> Result<(), String> {
    let url = webview.url().map_err(|e| e.to_string())?;
    let state = webview.state::<ToolbarState>();
    let view = {
        let mut view = state.view.lock().map_err(|e| e.to_string())?;
        if !view.update_practice_page(&url) {
            return Ok(());
        }
        *view
    };
    if let Some(toolbar) = webview.get_webview(TOOLBAR) {
        let snapshot =
            serde_json::to_string(&view.snapshot(&webview.state::<super::update::UpdateState>()))
                .map_err(|e| e.to_string())?;
        toolbar
            .eval(js_calls::apply_toolbar_state(&snapshot))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 叫工具栏页面重读状态、重画。状态变了以后调。
pub fn refresh(app: &tauri::AppHandle) {
    if let Some(view) = app.get_webview(TOOLBAR) {
        let _ = view.eval(js_calls::refresh_toolbar());
    }
}

#[tauri::command]
pub fn practice_page_changed(webview: Webview) -> Result<(), String> {
    require_content(webview.label())?;
    refresh_practice_page(&webview)
}

/// Runs the whole resize transaction on the UI thread, avoiding out-of-order bounds
/// when a shortcut and a button toggle arrive together. No website navigation here.
#[tauri::command]
pub async fn toggle_toolbar(webview: Webview, app: tauri::AppHandle) -> Result<(), String> {
    if !matches!(webview.label(), CONTENT | TOOLBAR) {
        return Err("未知的 WebView".into());
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        if !handle.state::<ToolbarState>().toggle_collapsed() {
            return;
        }
        if let Some(window) = handle.get_window(super::WINDOW_LABEL)
            && let Err(e) = layout(&window)
        {
            eprintln!("[fenbi-wrapper] toolbar layout: {e}");
        }
        refresh(&handle);
        if let Some(view) = handle.get_webview(CONTENT) {
            let _ = view.set_focus();
        }
    })
    .map_err(|e| e.to_string())
}

/// Local toolbar only; site shortcuts keep operating their own history in init.js.
#[tauri::command]
pub async fn toolbar_action(
    webview: Webview,
    action: String,
    app: tauri::AppHandle,
) -> Result<(), String> {
    require_toolbar(webview.label())?;
    let state = app.state::<ToolbarState>();
    if !state
        .view
        .lock()
        .map_err(|e| e.to_string())?
        .actions_enabled()
    {
        return Ok(());
    }
    let script = action_script(&action, &state.target)?;
    let content = app.get_webview(CONTENT).ok_or("内容 WebView 不存在")?;
    content.eval(script).map_err(|e| e.to_string())?;
    content.set_focus().map_err(|e| e.to_string())
}

/// 开关设置页面。开着时工具栏 WebView 撑满窗口、拿走键盘焦点（Esc 由它收），
/// 粉笔页面挪到窗口之外；关掉时摆回原样、焦点还给粉笔页面。不碰粉笔页面的内容。
/// 粉笔页面里按「打开 / 关闭设置」快捷键也走这里（init.js；设置页面开着时焦点在工具栏，页面收不到键）。
#[tauri::command]
pub async fn toggle_settings(webview: Webview, app: tauri::AppHandle) -> Result<(), String> {
    if !matches!(webview.label(), CONTENT | TOOLBAR) {
        return Err("未知的 WebView".into());
    }
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let state = handle.state::<ToolbarState>();
        let open = {
            let mut view = state.view.lock().unwrap();
            if !view.toggle_settings() {
                return;
            }
            view.settings_open
        };
        // 打开设置页面不再直接算「看过了新版」：粉笔页面也能调这条命令（快捷键入口），
        // 页面脚本一开一关就能把新版标成已读。改由本地工具栏在新版那一行真的显示了一会儿后
        // 调 `mark_update_seen`（WP-96 深审 #1）。
        if let Some(window) = handle.get_window(super::WINDOW_LABEL)
            && let Err(e) = layout(&window)
        {
            eprintln!("[fenbi-wrapper] settings layout: {e}");
        }
        refresh(&handle);
        if let Some(view) = handle.get_webview(if open { TOOLBAR } else { CONTENT }) {
            let _ = view.set_focus();
        }
    })
    .map_err(|e| e.to_string())
}

/// 粉笔页面里的操作在工具栏状态位上回一句话（WP-96「按下去有回应」）。只收固定的几种 `kind` 和一个小整数，
/// 文案全在本地工具栏（`toolbar.js` 的 `HINTS`）里按当前键位拼：页面脚本（包括粉笔站点自己的脚本）
/// 没法借这条命令往可信的工具栏上写任意文字。和 `toolbar.js` 的 `HINTS` 一一对应，测试锁住。
pub const PAGE_HINTS: &[&str] = &[
    // 划词标记（highlight.js）
    "marksHidden",
    "marksShown",
    "penColor",
    "markUndone",
    "nothingToUndo",
    "questionCleared",
    // 题目快捷键（question-actions.js）
    "noQuestion",
    "hoverQuestion",
    "firstQuestion",
    "lastQuestion",
    "collected",
    "flagged",
    "solutionToggled",
    // 写笔记时离开页面（init.js 的快捷键、工具栏按钮）
    "leaveBlocked",
    "leaveConfirm",
];

/// `value` 的上限：颜色序号、清掉的处数，用不到更大的。
const HINT_VALUE_MAX: u32 = 999;

fn hint_script(kind: &str, value: u32) -> Result<String, String> {
    if !PAGE_HINTS.contains(&kind) {
        return Err("未知的提示".into());
    }
    Ok(js_calls::show_hint(kind, value.min(HINT_VALUE_MAX)))
}

/// 在工具栏状态位上显示一种固定提示（Rust 自己也用，例如以后的站外链接提示）。
pub fn show_hint(app: &tauri::AppHandle, kind: &str, value: u32) -> Result<(), String> {
    let script = hint_script(kind, value)?;
    if let Some(view) = app.get_webview(TOOLBAR) {
        view.eval(script).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 粉笔页面：在工具栏上回一句固定提示。只认 main WebView。
#[tauri::command]
pub fn page_hint(
    webview: Webview,
    app: tauri::AppHandle,
    kind: String,
    value: Option<u32>,
) -> Result<(), String> {
    require_content(webview.label())?;
    show_hint(&app, &kind, value.unwrap_or(0))
}

fn action_script(action: &str, target: &str) -> Result<String, String> {
    if !matches!(action, "back" | "forward" | "reload" | "catalog") {
        return Err("未知的工具栏操作".into());
    }
    let args = serde_json::to_string(&[action, target]).map_err(|e| e.to_string())?;
    let script = r#"(function ([action, target]) {
      function hasDraft(field) {
        if (!field) return false;
        if (field.tagName === "TEXTAREA") return field.textLength > 0;
        if (!field.isContentEditable) return false;
        // 空编辑器常有占位的 <br>。只看文字节点长度和媒体元素，不取正文。
        const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          if (walker.currentNode.length) return true;
        }
        return !!field.querySelector("img,video,audio,hr");
      }
      if (action === "catalog" && location.href === target) return;
      // 站点在编辑时才渲染保存栏，改过的笔记失焦后仍保留它。
      const field = document.querySelector("app-solution-note .solution-note-editor-footer") ||
        (hasDraft(document.activeElement) ? document.activeElement : null);
      if (field) {
        const last = window.__fenbiPendingLeave;
        const now = performance.now();
        if (!last || last.action !== action || last.field !== field || now >= last.until) {
          window.__fenbiPendingLeave = { action, field, until: now + 3000 };
          window.__TAURI_INTERNALS__?.invoke("page_hint", { kind: "leaveConfirm", value: 0 })
            .catch(() => console.error("离开页面提示发送失败"));
          return;
        }
      }
      delete window.__fenbiPendingLeave;
      switch (action) {
        case "back": history.back(); break;
        case "forward": history.forward(); break;
        case "reload": location.reload(); break;
        case "catalog": location.assign(target); break;
      }
    })"#;
    Ok(format!("{script}({args})"))
}

fn heights(total: f64, collapsed: bool) -> (f64, f64) {
    let bar = if collapsed {
        COLLAPSED_HEIGHT
    } else {
        EXPANDED_HEIGHT
    }
    .min(total.max(0.0));
    (bar, (total - bar).max(0.0))
}

/// 两个 WebView 各自的 (y, 高度)：先工具栏，后粉笔页面。
/// 设置页面开着时工具栏 WebView 撑满窗口；粉笔页面大小不变、挪到窗口下边缘之外，
/// 所以它不重新排版，回来时和离开时一样。
#[cfg_attr(target_os = "linux", allow(dead_code))]
fn frames(total: f64, view: View) -> ((f64, f64), (f64, f64)) {
    let (bar, content) = heights(total, view.collapsed);
    if view.settings_open {
        ((0.0, total), (total, content))
    } else {
        ((0.0, bar), (bar, content))
    }
}

/// macOS / Windows：两个子 WebView 是绝对定位的，直接给坐标和尺寸。
#[cfg(not(target_os = "linux"))]
pub fn layout(window: &Window) -> tauri::Result<()> {
    use tauri::{LogicalPosition, LogicalSize};
    let state = window.state::<ToolbarState>();
    let view = *state.view.lock().unwrap();
    let size = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?);
    let (toolbar, content) = frames(size.height, view);
    for (label, (y, h)) in [(TOOLBAR, toolbar), (CONTENT, content)] {
        if let Some(view) = window.app_handle().get_webview(label) {
            view.set_bounds(tauri::Rect {
                position: LogicalPosition::new(0.0, y).into(),
                size: LogicalSize::new(size.width, h).into(),
            })?;
        }
    }
    Ok(())
}

/// Linux：tauri-runtime-wry 把子 WebView `pack_start(expand=true)` 进窗口的 GtkBox，
/// `set_bounds` 对 GtkBox 里的子控件是空操作，结果两个 WebView 各占一半窗口高度
/// （实测：700 高的窗口里内容区 innerHeight=350，上半截是工具栏页面的空白）。
/// 这里直接改 GTK packing：工具栏不扩展、固定高度；内容区 expand 吃掉剩余空间。
/// 宽度由 GtkBox 自己填满，不用管。
/// 设置页面开着时：GtkBox 里没法把控件挪到窗口之外，所以把粉笔页面的控件隐藏、
/// 让工具栏 expand 吃掉全部空间（这一段没有在 Linux 真机上验证过）。
#[cfg(target_os = "linux")]
pub fn layout(window: &Window) -> tauri::Result<()> {
    let state = window.state::<ToolbarState>();
    let view = *state.view.lock().unwrap();
    let size = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?);
    let (height, _) = heights(size.height, view.collapsed);
    let open = view.settings_open;
    let bar_request = if open { -1 } else { height as i32 };
    for (label, expand, request, visible) in [
        (TOOLBAR, open, bar_request, true),
        (CONTENT, true, -1, !open),
    ] {
        if let Some(view) = window.app_handle().get_webview(label) {
            // 闭包在主线程执行；gtk 对象不是 Send，所以从控件自己往上找父容器，
            // 而不是在这里拿 window.default_vbox() 传进去。
            view.with_webview(move |platform| {
                use gtk::prelude::*;
                let widget = platform.inner();
                widget.set_size_request(-1, request);
                widget.set_visible(visible);
                if let Some(vbox) = widget.parent().and_then(|p| p.downcast::<gtk::Box>().ok()) {
                    vbox.set_child_packing(&widget, expand, expand, 0, gtk::PackType::Start);
                }
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
