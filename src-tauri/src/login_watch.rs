//! 登录观察：在页面加载后和心跳时读本地凭证信号，写进共享快照，再提醒粉笔页面重读。
//!
//! 判定的纯逻辑（凭证三态、观察调度、快照）在 `login_state.rs`；这里只把外部世界接上去：
//! 页面加载事件、窗口销毁、在锁外读 cookie、往粉笔页面 `eval` 一声提醒。
//!
//! 对外只有三步，加两个命令：
//! - setup 里、建窗之前 [`LoginWatch::manage`]：建共享状态交给 Tauri 管，命令读的就是它。
//! - 粉笔页面每次页面加载 [`LoginWatch::page_loaded`]（`lib.rs` 的 `on_page_load` 里调）。
//! - 窗口和粉笔页面建好后 [`LoginWatch::start`]：开始观察，窗口销毁时自己停。
//! - 命令 [`current_login_decision`]，debug 构建另有 [`debug_request_logout`]。
//!
//! ## 它确实会读 cookie —— 但只看名字和域
//!
//! 为了判断"还要不要弹登录框"，这里读 WebView 的 cookie 存储（`Webview::cookies()`）
//! 得到本地凭证信号：只看会发给跳转目标主机的 cookie 叫什么，不用它的值。
//! 为什么不用 `cookies_for_url()` 见 `read_credentials`。
//! 读到凭证**不等于**登录有效：那只是一个本地观测，服务端可能早就拒绝了它。
//! 所以代码和文案里都不写"已验证登录"，只写"观测到凭证"。
//! 判定的分层见 `login_state.rs` 的模块文档。
//!
//! 教训：早期版本为了「登录后自动跳转」而轮询 cookie 并强制 location.reload()，
//! 结果在用户刚扫码成功、站点正在建立会话的瞬间把页面刷掉，亲手打断了站点的登录。
//! 站点自己的登录流程本来是好的 —— 不要碰它。

use crate::js_calls;
use crate::launch::debug_enabled;
use crate::login_state::{self, Credentials, WatchPoll, WatchShared};
use std::sync::Arc;
use tauri::webview::PageLoadEvent;
use tauri::{Manager, Webview};

/// 登录观察的句柄。setup 里由 [`LoginWatch::manage`] 建好，交给页面加载回调和 [`LoginWatch::start`]。
#[derive(Clone)]
pub struct LoginWatch(Arc<WatchShared>);

impl LoginWatch {
    /// 建共享状态并交给 Tauri 管理（[`current_login_decision`] 读它）。
    ///
    /// 必须先于建窗：注入脚本随时可能 invoke 重读判定。
    pub fn manage(app: &tauri::AppHandle) -> Self {
        let shared = Arc::new(WatchShared::new(heartbeat_interval_ms()));
        app.manage(Arc::clone(&shared));
        Self(shared)
    }

    /// 粉笔页面的一次页面加载事件。由 `lib.rs` 的 `on_page_load` 转过来，`page` 是发事件的那个 WebView。
    pub fn page_loaded(&self, page: &Webview, event: PageLoadEvent) {
        // Started 后立刻在锁外喊一次，让还在旧文档里的轮询重读 pending。
        handle_page_event(&self.0, event, self.0.now_ms(), || {
            refresh_page_decision(page)
        });
    }

    /// 开始观察：首次观察 + 常驻心跳，窗口销毁时停。`page` 是粉笔页面，`site` 是跳转目标。
    ///
    /// debug 构建另看 `FENBI_DEBUG_DROP_AFTER`，到时驱动站点自己的退出登录。
    pub fn start(self, window: &tauri::Window, page: Webview, site: tauri::Url) {
        // 窗口销毁后让 watcher 退出，不留下永远等 Condvar 的线程。
        {
            let shared = Arc::clone(&self.0);
            window.on_window_event(move |event| {
                if window_destroyed(event) {
                    shared.stop();
                }
            });
        }

        // 首次观察 + 常驻心跳
        spawn_login_watch(page.clone(), site, self.0);

        // 诊断：FENBI_DEBUG_DROP_AFTER=6000 会在 6 秒后驱动站点自己的退出登录，
        // 用来自动验证「退出登录 -> 弹登录框」这条路径。仅 debug 构建。
        #[cfg(debug_assertions)]
        if let Ok(ms) = std::env::var("FENBI_DEBUG_DROP_AFTER")
            && let Ok(ms) = ms.parse::<u64>()
        {
            let w = page.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(ms));
                println!("[fenbi-wrapper] DEBUG: dropping session after {ms}ms");
                let _ = w.eval(js_calls::debug_request_logout());
            });
        }
    }
}

/// 心跳间隔。`FENBI_DEBUG_HEARTBEAT_MS` 仅用于测试时收缩间隔。
fn heartbeat_interval_ms() -> u64 {
    std::env::var("FENBI_DEBUG_HEARTBEAT_MS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(5 * 60 * 1000)
}

/// 读一次本地凭证信号。
///
/// 读 cookie 存储里的**全部** cookie（`Webview::cookies()`），交给
/// [`login_state::credentials_from`] 按跳转目标 `site` 的主机挑出会发给它的那些。
///
/// 不用 `Webview::cookies_for_url()`：wry 0.55.1 在 macOS 上的实现先取全部 cookie，
/// 再要求 cookie 的域与 URL 的主机**全等**，而 `Cookie::domain()` 会去掉开头的点。
/// 粉笔的登录 cookie 都种在 `.fenbi.com`，读出来是 `fenbi.com`，永远不等于
/// `www.fenbi.com`，于是全被滤掉，macOS 上的凭证信号永远是 `Absent`。
/// Windows / Linux 的 `cookies_for_url()` 由系统做域名匹配，没有这个问题；
/// 自己匹配让三个平台走同一条路。
///
/// 读取失败映射成 [`Credentials::Unknown`]，**不是** `Absent`：一次读取故障
/// 不等于用户登出，把它当登出会弹出本不该弹的登录框。
fn read_credentials(win: &Webview, site: &tauri::Url) -> Credentials {
    // 跳转目标过了 entry_url_policy，一定带主机。万一没有也只能算「读不出」，不能当登出。
    let Some(host) = site.host_str() else {
        return Credentials::Unknown;
    };
    let cookies = win
        .cookies()
        .map(|cookies| {
            cookies
                .iter()
                .map(|c| (c.name().to_string(), c.domain().map(str::to_string)))
                .collect::<Vec<_>>()
        })
        .map_err(|_| ());
    login_state::credentials_from(cookies, host)
}

/// 注入脚本重读当前判定。返回 `[seq, "pending" | "logged-in" | "logged-out"]`。
///
/// 只读共享快照，**不读 cookie**：判定由观察线程在锁内线性化地写好，页面拿到的是
/// 当下这一刻的结论，而不是命令执行时重新探测出来的结论。
#[tauri::command]
pub fn current_login_decision(state: tauri::State<'_, Arc<WatchShared>>) -> (u64, String) {
    let (seq, decision) = state.snapshot();
    (seq, decision.as_str().to_string())
}

/// 提醒页面重读当前判定快照。
///
/// eval 只喊一声，**绝不携带序号或判定**：读到什么永远取决于页面重读的那一刻。
/// 旧文档里发出的 eval 晚到新文档时，只会让新页面重读它自己的 pending，不会把
/// 旧页面的过期判定写进去——所以这里不需要 document token。
fn refresh_page_decision(win: &Webview) {
    let _ = win.eval(js_calls::refresh_login_decision());
}

/// 一次页面加载事件对共享状态的更新。生产回调与测试共用这一份。
///
/// `Started` 先把快照清成 pending，再由调用方在锁外提醒页面重读：导航开始时
/// 旧文档可能还活着，它那套「等按钮」轮询要靠这次 wake 才知道判定已作废。
/// `Finished` 只安排观察窗口。两者都不读 cookie、不写缓存。
fn handle_page_event<F>(shared: &WatchShared, event: PageLoadEvent, now_ms: u64, notify_page: F)
where
    F: FnOnce(),
{
    match event {
        PageLoadEvent::Started => {
            shared.on_started();
            notify_page();
        }
        PageLoadEvent::Finished => shared.on_finished(now_ms),
    }
}

/// 这个窗口事件是否该让 watcher 退出。
///
/// 用 `Destroyed` 而不是 `CloseRequested`：后者只是"请求关闭"，用户或页面
/// 还可能把它取消。窗口真正销毁后再停线程。
fn window_destroyed(event: &tauri::WindowEvent) -> bool {
    matches!(event, tauri::WindowEvent::Destroyed)
}

/// 登录观察线程：本地凭证观测 + 常驻心跳。
///
/// ## 首次观察
///
/// 页面 `Finished` 后等一个观察窗口再读一次本地凭证。这个窗口只是给站点恢复
/// 会话留时间，读到什么仍只是本地观测，**不是**网站真实会话的判定。
///
/// ## 心跳
///
/// 之后每 `heartbeat_ms` 复查一次，用于捕捉运行中的登出（比如你在页面里点了
/// 「退出登录」）。等待**不是盲睡**：页面加载事件会提前唤醒它。
///
/// 线程只做三件事：问共享状态下一步、在锁外读一次 cookie、把结果交回去。
/// 判定由 [`WatchShared`] 在锁内线性化；页面的 eval 永远在锁外。
/// 观察结果只活在内存里，不落盘（原因见 CONTRIBUTING.md「为什么没有登录记录文件」）。
fn spawn_login_watch(win: Webview, site: tauri::Url, shared: Arc<WatchShared>) {
    std::thread::spawn(move || {
        if debug_enabled() {
            println!("[fenbi-wrapper] watch start");
        }

        loop {
            match shared.next_step(shared.now_ms()) {
                WatchPoll::Stop => {
                    if debug_enabled() {
                        println!("[fenbi-wrapper] watch stop");
                    }
                    break;
                }
                WatchPoll::Wait {
                    version,
                    timeout_ms,
                } => shared.wait(version, timeout_ms),
                WatchPoll::Read { token } => {
                    // cookie 读取在锁外：可能很慢，期间页面还可能换一代。
                    let creds = read_credentials(&win, &site);
                    if debug_enabled() {
                        println!("[fenbi-wrapper] read token={token} creds={creds:?}");
                    }
                    let notify = shared.finish_read(token, creds, shared.now_ms());
                    // eval 在锁外；只提醒页面重读 snapshot，不带序号也不带判定。
                    if notify {
                        refresh_page_decision(&win);
                    }
                }
            }
        }
    });
}

/// **仅诊断用**：驱动站点自己的「退出登录」，用来验证退出检测链路。
/// release 构建下不注册该命令。
#[cfg(debug_assertions)]
#[tauri::command]
pub fn debug_request_logout(window: tauri::Webview) -> Result<(), String> {
    // 直接驱动站点自己的退出登录，这样验证的是完整链路。
    window
        .eval(
            r#"
            (function () {
              var el = document.querySelector(".show-logout, .content-logon-success .show-logout");
              if (el) { el.click(); return; }
              // 退而求其次：找文案是"退出登录"的可点元素
              var all = document.querySelectorAll("div,span,button,a,li");
              for (var i = 0; i < all.length; i++) {
                if ((all[i].textContent || "").trim() === "\u9000\u51fa\u767b\u5f55") {
                  all[i].click();
                  return;
                }
              }
              console.log("[fenbi-wrapper] debug: logout control not found");
            })();
            "#,
        )
        .map_err(|e| e.to_string())?;
    println!("[fenbi-wrapper] debug: asked site to log out");
    Ok(())
}

#[cfg(test)]
mod tests;
