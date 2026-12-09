// 粉笔刷题 wrapper
//
// 目标：打开 app 就直接落在刷题入口页。登录、做题、看报告全部交给粉笔网站
// 自己的逻辑处理。
//
// 这个文件只做装配：建窗口和两个 WebView、注册命令和插件、`run()`。
// 窗口入口和跳转目标从哪来、怎么校验在 `launch.rs`；登录观察在 `login_watch.rs`。
//
// ## 边界：只做展示层
//
// 它把窗口开到刷题页、按需裁剪页面元素、必要时点击**站点自己的登录入口按钮**，
// 并在做题页提供只叠底色的划词标记（`highlight.js`，见 docs/adr/0004）。
// 它不驱动答题、不提交试卷、不选分类、不调用站点私有接口。
// 它确实会读 cookie，但只看名字和域，为的是判断还要不要弹登录框，见 `login_watch.rs` 的模块文档。
//
// ## 已知的站点事实（详见 CONTRIBUTING.md「已验证的站点事实」）
//   * 刷题入口: /tiku/guide/home/{courseSet}/{prefix}
//     事业单位笔试-公基 = /tiku/guide/home/sydw/sydw?labelId=4147
//   * www.fenbi.com 与 spa.fenbi.com 是同一套 SPA
//   * 登录是页内模态框，凭证是 HttpOnly cookie，JS 读不到
//   * login.fenbi.com/api/users/{info,current} 在未登录时也返回 200 + userId，不可作判据

mod js_calls;
mod launch;
mod login_state;
mod login_watch;
mod marks;
mod page_bundle;
mod proxy;
mod settings;
mod shortcuts;
mod store;
mod toolbar;
mod update;
mod window_fit;

use login_watch::LoginWatch;
use tauri::{LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl};

const WINDOW_LABEL: &str = "main";

fn build_window(
    app: &tauri::AppHandle,
    target: &str,
    parsed_target: &tauri::Url,
    parsed_entry: tauri::Url,
    login: LoginWatch,
) -> Result<(), Box<dyn std::error::Error>> {
    let entry = parsed_entry.as_str().to_string();
    if launch::debug_enabled() {
        println!("[fenbi-wrapper] entry={entry} target={target}");
    }

    // 跳转目标用 JSON 序列化嵌进脚本，而不是手工转义引号——
    // 序列化器负责所有转义，目标里出现换行或引号也逃不出字符串字面量。
    let target_literal = serde_json::to_string(parsed_target.as_str())?;
    // 注入粉笔页面的脚本按 page/manifest.json 拼（见 page_bundle.rs）。
    let script = page_bundle::assemble(&page_bundle::Fill {
        settings: &app.state::<settings::SettingsState>().current().to_js(),
        target: &target_literal,
        debug: launch::debug_enabled(),
    });

    app.manage(toolbar::ToolbarState::new(app, parsed_target.as_str()));
    // 主窗口先隐藏着建好、按上次的记录摆好（window_fit.rs），加上两个 WebView 后才显示。
    let window = window_fit::build_hidden(app, WINDOW_LABEL, "粉笔刷题", (1180.0, 880.0))?;
    // Visible uses FullSizeContentView on macOS and clips child views under the titlebar.
    #[cfg(target_os = "macos")]
    window.set_title_bar_style(tauri::TitleBarStyle::Transparent)?;
    window.add_child(
        WebviewBuilder::new(toolbar::TOOLBAR, WebviewUrl::App("index.html".into()))
            .on_navigation(toolbar::local_url_allowed),
        LogicalPosition::new(0.0, 0.0),
        LogicalSize::new(1180.0, toolbar::EXPANDED_HEIGHT),
    )?;
    let content = WebviewBuilder::new(toolbar::CONTENT, WebviewUrl::External(parsed_entry))
        .initialization_script(&script)
        .on_new_window({
            let handle = app.clone();
            move |url, _features| {
                // 桌面端只有一扇窗口。Tauri 没接这个 handler 时会**丢掉所有**
                // 新窗口请求，粉笔搜题的 `window.open(..., "_blank")` 就是这么
                // 变成"点了没反应"的。站内的改成在当前窗口打开，站外的丢弃、
                // 页面停在原地（没有地址栏，被带走就回不来了）。
                if login_state::new_window_allowed(url.scheme(), url.host_str()) {
                    if launch::debug_enabled() {
                        println!(
                            "[fenbi-wrapper] new window -> open in place: {}",
                            url.path()
                        );
                    }
                    if let Some(win) = handle.get_webview(toolbar::CONTENT) {
                        let _ = win.navigate(url);
                    }
                } else if launch::debug_enabled() {
                    // 只记 scheme/host：路径与 query 可能带用户信息
                    println!(
                        "[fenbi-wrapper] new window denied: scheme={} host={:?}",
                        url.scheme(),
                        url.host_str()
                    );
                }
                tauri::webview::NewWindowResponse::Deny
            }
        })
        .on_page_load({
            let login = login.clone();
            move |w, payload| {
                // initialization_script 里是启动时的设置；之后改过的话，新文档要拿到当前值。
                // Started 在三个平台上都是新文档已经提交的时候（macOS didCommitNavigation、
                // Windows ContentLoading、Linux Committed），这时就推，不等 Finished：页面上挂着一张
                // 迟迟加载不完的图片时 Finished 一直不来，划词会一直不能用。Finished 再补推一次。
                // 划词脚本收到推送之前不处理输入（runtime.js 的 ready），整页重载后不会用旧设置。
                // 站外文档（主 WebView 的同窗导航可以离开粉笔域）不推。
                if settings::push_allowed(payload.url()) {
                    let current = w.state::<settings::SettingsState>().current();
                    let _ = w.eval(settings::apply_script(&current));
                }
                if let Err(error) = toolbar::refresh_practice_page(&w) {
                    eprintln!("[fenbi-wrapper] refresh toolbar: {error}");
                }
                // 页面加载事件（Started/Finished）交给登录观察（login_watch.rs）。
                login.page_loaded(&w, payload.event());
                if launch::debug_enabled() {
                    // 只记路径：完整 URL 的 query 可能带用户信息，不进日志
                    println!(
                        "[fenbi-wrapper] on_page_load: {:?} {}",
                        payload.event(),
                        payload.url().path()
                    );
                }
            }
        });
    let win = window.add_child(
        content,
        LogicalPosition::new(0.0, toolbar::EXPANDED_HEIGHT),
        LogicalSize::new(1180.0, 880.0 - toolbar::EXPANDED_HEIGHT),
    )?;
    toolbar::layout(&window)?;

    if launch::debug_enabled() {
        println!("[fenbi-wrapper] window built ok");
    }

    // 窗口缩放、换到缩放比不同的显示器后，重排两个 WebView。
    {
        let handle = app.clone();
        window.on_window_event(move |event| {
            if matches!(
                event,
                tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
            ) && let Some(window) = handle.get_window(WINDOW_LABEL)
                && let Err(e) = toolbar::layout(&window)
            {
                eprintln!("[fenbi-wrapper] layout: {e}");
            }
        });
    }

    // 登录观察：首次观察 + 常驻心跳，窗口销毁时停（login_watch.rs）。
    login.start(&window, win.clone(), parsed_target.clone());

    window.show()?;
    let _ = win.set_focus();
    Ok(())
}

/// 第二次启动应用时，把已有窗口叫到前台（#7）。新进程由单实例插件负责退出。
#[cfg_attr(debug_assertions, allow(dead_code))]
fn focus_existing_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_window(WINDOW_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // 地址来自环境变量：先校验，不合法就干净退出。
    // 拖到 setup 里才发现的话，用户看到的是一屏 backtrace 而不是原因。
    let (target, parsed_target, parsed_entry) = match launch::resolve_urls() {
        Ok(urls) => urls,
        Err(e) => {
            eprintln!("[fenbi-wrapper] 启动失败：{e}");
            std::process::exit(2);
        }
    };

    // 单实例必须最先注册。只在 release 启用：debug 与 release 共用 identifier，
    // 全平台启用的话，装着正式版时 `pnpm dev` 会被正式版吞掉。
    let builder = tauri::Builder::default();
    #[cfg(not(debug_assertions))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
        focus_existing_window(app)
    }));
    builder
        .plugin(window_fit::state_plugin(WINDOW_LABEL))
        .invoke_handler(tauri::generate_handler![
            login_watch::current_login_decision,
            toolbar::toolbar_action,
            toolbar::toolbar_state,
            toolbar::toggle_toolbar,
            toolbar::toggle_settings,
            toolbar::page_hint,
            toolbar::practice_page_changed,
            update::settings_info,
            settings::feature_settings,
            settings::save_feature_settings,
            marks::read_practice_marks,
            marks::write_practice_marks,
            marks::clear_practice_marks,
            marks::marks_summary,
            update::check_update,
            update::mark_update_seen,
            update::open_release_page,
            update::open_repo_page,
            update::open_feedback_page,
            #[cfg(debug_assertions)]
            login_watch::debug_request_logout,
        ])
        .setup(move |app| {
            // 登录观察的共享状态先于窗口注册：注入脚本随时可能 invoke 重读判定。
            let login = LoginWatch::manage(app.handle());
            app.manage(update::UpdateState::load(update::seen_path(app.handle())));
            let feature_settings = settings::SettingsState::load(app.handle());
            let highlight = feature_settings.current().highlight;
            app.manage(feature_settings);
            // 「记住标记」关着启动时不读标记文件，打开时才读（marks.rs）。
            app.manage(marks::MarksState::load(
                app.handle(),
                marks::Policy {
                    remember: highlight.enabled && highlight.remember,
                    review: highlight.review,
                },
            ));
            build_window(app.handle(), &target, &parsed_target, parsed_entry, login)?;
            update::spawn_startup_check(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("启动粉笔 wrapper 失败");
}
