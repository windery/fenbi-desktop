//! App-owned toolbar and content occupy separate child WebViews.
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

pub struct ToolbarState {
    view: Mutex<View>,
    target: String,
}

impl ToolbarState {
    pub fn new(app: &tauri::AppHandle, target: &str) -> Self {
        let collapsed = state_path(app)
            .and_then(|path| std::fs::read_to_string(path).ok())
            .is_some_and(|s| s.trim() == "collapsed");
        Self {
            view: Mutex::new(View {
                revision: 0,
                collapsed,
                settings_open: false,
                practice_page: false,
            }),
            target: target.into(),
        }
    }
}

fn state_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|p| p.join("toolbar-state"))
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
            .eval(format!(
                "window.__fenbiApplyToolbarState && window.__fenbiApplyToolbarState({snapshot});"
            ))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn practice_page_changed(webview: Webview) -> Result<(), String> {
    if webview.label() != CONTENT {
        return Err("仅粉笔页面可调用此命令".into());
    }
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
        let state = handle.state::<ToolbarState>();
        let collapsed = {
            let mut view = state.view.lock().unwrap();
            if !view.toggle_collapsed() {
                return;
            }
            view.collapsed
        };
        if let Some(path) = state_path(&handle) {
            let save = || -> std::io::Result<()> {
                if let Some(parent) = path.parent() {
                    std::fs::create_dir_all(parent)?;
                }
                std::fs::write(path, if collapsed { "collapsed" } else { "expanded" })
            };
            if let Err(e) = save() {
                eprintln!("[fenbi-wrapper] toolbar state save: {e}");
            }
        }
        if let Some(window) = handle.get_window(super::WINDOW_LABEL)
            && let Err(e) = layout(&window)
        {
            eprintln!("[fenbi-wrapper] toolbar layout: {e}");
        }
        if let Some(view) = handle.get_webview(TOOLBAR) {
            let _ = view.eval("window.__fenbiRefreshToolbar && window.__fenbiRefreshToolbar();");
        }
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
        if let Some(view) = handle.get_webview(TOOLBAR) {
            let _ = view.eval("window.__fenbiRefreshToolbar && window.__fenbiRefreshToolbar();");
        }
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
    let literal = serde_json::to_string(kind).map_err(|e| e.to_string())?;
    Ok(format!(
        "window.__fenbiShowHint && window.__fenbiShowHint({literal}, {});",
        value.min(HINT_VALUE_MAX)
    ))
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
    if webview.label() != CONTENT {
        return Err("仅粉笔页面可调用此命令".into());
    }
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
mod tests {
    use super::*;
    #[test]
    fn local_toolbar_accepts_normalized_index_but_rejects_other_pages() {
        for url in [
            "tauri://localhost",
            "tauri://localhost/",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
        ] {
            assert!(local_url_allowed(&url.parse().unwrap()), "{url}");
        }
        for url in [
            "https://www.fenbi.com/",
            "tauri://localhost/other.html",
            "https://evil.example/index.html",
        ] {
            assert!(!local_url_allowed(&url.parse().unwrap()), "{url}");
        }
    }

    #[test]
    fn content_and_toolbar_fill_the_window_without_overlap() {
        for total in [0.0, 15.0, 640.0, 880.5] {
            for collapsed in [false, true] {
                let (bar, content) = heights(total, collapsed);
                assert!(bar >= 0.0 && content >= 0.0);
                assert_eq!(bar + content, total);
            }
        }
        assert_eq!(heights(880.0, false), (36.0, 844.0));
        assert_eq!(heights(880.0, true), (24.0, 856.0));
    }
    #[test]
    fn website_cannot_use_toolbar_navigation_commands() {
        assert!(require_toolbar(CONTENT).is_err());
        assert!(require_toolbar("other").is_err());
        assert!(require_toolbar(TOOLBAR).is_ok());
        assert!(action_script("eval", "https://www.fenbi.com").is_err());
    }
    fn view(collapsed: bool, settings_open: bool) -> View {
        View {
            revision: 0,
            collapsed,
            settings_open,
            practice_page: false,
        }
    }
    #[test]
    fn only_entering_and_leaving_exercise_or_memorize_changes_the_toolbar_revision() {
        let mut view = view(false, false);
        for (url, practice, revision) in [
            ("https://spa.fenbi.com/tiku", false, 0),
            ("https://spa.fenbi.com/ti/exam/exercise/123", true, 1),
            ("https://spa.fenbi.com/ti/memorize/123", true, 1),
            ("https://spa.fenbi.com/ti/exam/solution/123", false, 2),
            ("https://spa.fenbi.com/ti/exam/report/123", false, 2),
            ("https://other.example/ti/exam/exercise/123", false, 2),
        ] {
            let changed = revision != view.revision;
            assert_eq!(
                view.update_practice_page(&url.parse().unwrap()),
                changed,
                "{url}"
            );
            assert_eq!(
                (view.practice_page, view.revision),
                (practice, revision),
                "{url}"
            );
        }
    }

    #[test]
    fn settings_page_gives_the_whole_window_to_the_toolbar_webview() {
        // 关着：和原来一样，上下相接。
        assert_eq!(
            frames(880.0, view(false, false)),
            ((0.0, 36.0), (36.0, 844.0))
        );
        assert_eq!(
            frames(880.0, view(true, false)),
            ((0.0, 24.0), (24.0, 856.0))
        );
        // 开着：工具栏 WebView 占满窗口；粉笔页面在窗口下边缘之外，大小不变。
        let (toolbar, content) = frames(880.0, view(false, true));
        assert_eq!(toolbar, (0.0, 880.0));
        assert!(content.0 >= 880.0, "粉笔页面必须整个在窗口之外");
        assert_eq!(content.1, 844.0, "大小不变，页面才不会重新排版");
    }
    #[test]
    fn toolbar_actions_and_collapse_do_nothing_while_settings_page_is_open() {
        let mut open = view(false, true);
        assert!(!open.actions_enabled());
        assert!(!open.toggle_collapsed());
        assert_eq!(open, view(false, true), "收起被拒绝时状态和序号都不变");
        assert!(view(false, false).actions_enabled());
    }
    #[test]
    fn settings_page_opens_and_closes_and_bumps_the_revision() {
        let mut state = view(false, false);
        assert!(state.toggle_settings());
        assert!(state.settings_open);
        assert_eq!(state.revision, 1);
        assert!(state.toggle_settings());
        assert!(!state.settings_open);
        assert_eq!(state.revision, 2);
        // 收起时也能用快捷键打开；关掉后还是收起的。
        let mut collapsed = view(true, false);
        assert!(collapsed.toggle_settings());
        assert!(collapsed.settings_open && collapsed.collapsed);
        assert!(collapsed.toggle_settings());
        assert!(!collapsed.settings_open && collapsed.collapsed);
        // 收起时开着设置页面，工具栏 WebView 照样撑满窗口。
        assert_eq!(frames(880.0, view(true, true)).0, (0.0, 880.0));
    }

    #[test]
    fn page_hints_only_accept_known_kinds_and_small_numbers() {
        assert!(hint_script("<img onerror=alert(1)>", 0).is_err());
        assert!(hint_script("", 0).is_err());
        let script = hint_script("questionCleared", 5).unwrap();
        assert_eq!(
            script,
            "window.__fenbiShowHint && window.__fenbiShowHint(\"questionCleared\", 5);"
        );
        assert!(
            hint_script("penColor", u32::MAX)
                .unwrap()
                .contains(", 999);")
        );
    }

    #[test]
    fn page_hint_kinds_match_toolbar_texts() {
        let toolbar = include_str!("../../toolbar/toolbar.js");
        let start = toolbar
            .find("var HINTS = {")
            .expect("toolbar.js 里要有 HINTS 表");
        let end = start
            + toolbar[start..]
                .find("\n  };")
                .expect("HINTS 表要以 `  };` 收尾");
        let block = &toolbar[start..end];
        let kinds: Vec<&str> = block
            .lines()
            .filter_map(|line| line.trim().split_once(':').map(|(k, _)| k.trim()))
            .filter(|k| !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric()))
            .collect();
        assert_eq!(
            kinds, PAGE_HINTS,
            "toolbar.js 的 HINTS 和 PAGE_HINTS 要一一对应、顺序一致"
        );
    }
    #[test]
    fn toolbar_navigation_protects_drafts_and_passes_the_catalog_url_as_data() {
        let target = "https://www.fenbi.com/?q=\"引号\\#目录";
        let scripts: serde_json::Map<_, _> = ["back", "forward", "reload", "catalog"]
            .map(|action| {
                (
                    action.to_owned(),
                    action_script(action, target).unwrap().into(),
                )
            })
            .into_iter()
            .collect();
        // 执行真正交给 WebView 的脚本，观察导航次数、目标和提示。编辑器只暴露长度。
        let test = r#"
          import assert from 'node:assert/strict';
          import vm from 'node:vm';
          import { bootBlurredNote } from '../tests/support/boot.mjs';
          const [scripts, target] = JSON.parse(process.argv[1]);
          const events = [];
          let now = 0;
          const field = { tagName: 'TEXTAREA', textLength: 1 };
          const rich = { isContentEditable: true, lengths: [0, 5], querySelector: () => null };
          const document = {
            activeElement: field,
            querySelector: () => null,
            createTreeWalker(el) {
              const nodes = el.lengths.map(length => ({ length }));
              return { nextNode() { return this.currentNode = nodes.shift(); } };
            },
          };
          const page = {
            document, NodeFilter: { SHOW_TEXT: 4 }, performance: { now: () => now },
            window: { __TAURI_INTERNALS__: { async invoke(command, args) {
              events.push([command, args.kind, args.value]);
            } } },
            history: { back: () => events.push('back'), forward: () => events.push('forward') },
            location: { href: 'about:blank', reload: () => events.push('reload'), assign: url => events.push(url) },
          };
          const confirm = ['page_hint', 'leaveConfirm', 0];
          function click(action, expected) {
            vm.runInNewContext(scripts[action], page);
            assert.deepEqual(events.splice(0), [expected], action);
          }
          for (const [action, destination] of Object.entries({ back: 'back', forward: 'forward', reload: 'reload', catalog: target })) {
            for (const editor of [field, rich]) {
              document.activeElement = editor;
              click(action, confirm);
              now += 2999;
              click(action, destination);
            }
          }
          click('back', confirm);
          click('reload', confirm);
          click('back', confirm);
          now += 3001;
          click('back', confirm);
          click('back', 'back');
          for (const empty of [{ tagName: 'TEXTAREA', textLength: 0 }, { ...rich, lengths: [] },
                               { tagName: 'INPUT', value: 'single line' }, null]) {
            document.activeElement = empty;
            click('reload', 'reload');
          }
          page.location.href = target;
          vm.runInNewContext(scripts.catalog, page);
          assert.deepEqual(events, []);

          const { env, save } = await bootBlurredNote();
          assert.equal(env.document.activeElement, env.document.body);
          env.evalScript(scripts.reload);
          assert.equal(env.reloads.length, 0, 'Esc 失焦后的第一次刷新只提示');
          assert.deepEqual(env.calls.at(-1), { command: 'page_hint', args: { kind: 'leaveConfirm', value: 0 } });
          env.evalScript(scripts.reload);
          assert.equal(env.reloads.length, 1, '再点同一按钮才离开');
          save.click();
          env.evalScript(scripts.reload);
          assert.equal(env.reloads.length, 2, '站点保存后一次刷新即可离开');
        "#;
        let output = std::process::Command::new("node")
            .arg("--input-type=module")
            .arg("-e")
            .arg(test)
            .arg(serde_json::json!([scripts, target]).to_string())
            .output()
            .expect("运行工具栏脚本测试需要 Node.js");
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
}
