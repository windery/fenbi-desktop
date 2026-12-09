//! 检查更新：问 GitHub「本仓库最新发布是哪一版」，比本机新就记下来，工具栏据此画红点。
//!
//! 只读一个版本号。不下载、不安装。查到的结果只活在内存里；存盘的只有「已看过的版本号」（数据目录里的 `seen-version`，见 store.rs）。
//! 请求的是发布页网址本身：GitHub 用一次跳转回答，跳转地址末尾就是最新发布的 tag。
//! 草稿和预发布不会成为这个跳转的目标。走不走代理由 proxy.rs 定。
use super::store;
use super::toolbar::require_toolbar;
use semver::Version;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::Manager;

/// 发布页。检查更新请求它，下载新版也只打开它。
pub const RELEASES_URL: &str = "https://github.com/windery/fenbi-desktop/releases/latest";

/// 项目地址：本仓库在 GitHub 上的首页。「关于」页上的「项目地址」点了只打开它。
pub const REPO_URL: &str = "https://github.com/windery/fenbi-desktop";

/// 反馈页：本仓库在 GitHub 上新建议题、先挑模板的那一页。「关于」页上的「反馈问题」点了只打开它。
pub const FEEDBACK_URL: &str = "https://github.com/windery/fenbi-desktop/issues/new/choose";

const TIMEOUT: Duration = Duration::from_secs(8);

/// 已看过的版本号的文件名（数据目录里，见 store.rs）。内容是一行版本号，不带换行。
const SEEN_FILE: &str = "seen-version";
/// 这个文件不会比这更大；更大的不是包装层写的，当作什么都没看过。
const MAX_SEEN_BYTES: usize = 256;

/// 检查更新记下的两个版本号。
#[derive(Default)]
struct Versions {
    /// 比本机新的那个版本；没有或还没查到就是空。只活在内存里。
    newer: Option<Version>,
    /// 已看过的版本号：用户最近一次在设置页面里看到的新版。存盘，重启后还在。
    seen: Option<Version>,
}

#[derive(Default)]
pub struct UpdateState {
    versions: Mutex<Versions>,
    /// 已看过的版本号存在哪个文件；空表示不存盘。
    seen_path: Option<PathBuf>,
}

/// 已看过的版本号的存盘位置：数据目录里的 `seen-version`（正式版就在应用数据目录里，debug 构建在 `dev/` 下）。
pub fn seen_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    store::path(app, SEEN_FILE)
}

impl UpdateState {
    /// 启动时读回已看过的版本号。文件没有或读不懂，就当作什么都没看过。
    pub fn load(seen_path: Option<PathBuf>) -> Self {
        let seen = seen_path
            .as_deref()
            .and_then(|path| store::read_capped(path, MAX_SEEN_BYTES))
            .and_then(|text| Version::parse(text.trim()).ok());
        Self {
            versions: Mutex::new(Versions { newer: None, seen }),
            seen_path,
        }
    }

    /// 要不要画红点：有新版，而且它比已看过的版本号高。
    pub fn has_unseen_update(&self) -> bool {
        self.versions
            .lock()
            .is_ok_and(|v| match (&v.newer, &v.seen) {
                (Some(newer), Some(seen)) => newer > seen,
                (newer, _) => newer.is_some(),
            })
    }

    /// 已知的新版本号（不带 `v`）；没有就是空。
    pub fn newer_version(&self) -> Option<String> {
        let versions = self.versions.lock().ok()?;
        versions.newer.as_ref().map(Version::to_string)
    }

    /// 记下一次检查的结果，返回这次是否查到了新版。
    fn record(&self, current: &Version, latest: Version) -> bool {
        if latest <= *current {
            return false;
        }
        if let Ok(mut versions) = self.versions.lock() {
            versions.newer = Some(latest);
        }
        true
    }

    /// 用户在设置页面里看到了新版：把它记成已看过的版本号并存盘，红点随之消失。
    /// 已看过的版本号只升不降。存盘失败只打日志，这次运行里红点照样消失。
    pub fn mark_seen(&self) {
        let Ok(mut versions) = self.versions.lock() else {
            return;
        };
        let Some(newer) = versions.newer.clone() else {
            return;
        };
        if versions.seen.as_ref().is_some_and(|seen| *seen >= newer) {
            return;
        }
        if let Some(path) = &self.seen_path
            && let Err(e) = store::write_atomically(path, newer.to_string().as_bytes())
        {
            eprintln!("[fenbi-wrapper] 已看过的版本号没存上：{e}");
        }
        versions.seen = Some(newer);
    }
}

/// 从跳转地址（`…/releases/tag/v0.1.4`）读出版本号。读不出来就当作没有新版。
fn version_from_location(location: &str) -> Option<Version> {
    let (_, tag) = location.rsplit_once("/releases/tag/")?;
    Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()
}

/// `proxy` 为空就直连。不交给 ureq 默认的「读环境变量」，走不走代理只由调用方决定。
/// 代理的测试（proxy/tests.rs）也拿它真发一次请求，看建出来的代理把请求带到了哪。
pub(crate) fn fetch_latest(
    url: &str,
    user_agent: &str,
    proxy: Option<ureq::Proxy>,
    timeout: Duration,
) -> Result<Version, String> {
    let agent = ureq::Agent::new_with_config(
        ureq::Agent::config_builder()
            .max_redirects(0)
            .max_redirects_will_error(false)
            .http_status_as_error(false)
            .timeout_global(Some(timeout))
            .user_agent(user_agent)
            .proxy(proxy)
            .build(),
    );
    let response = agent.get(url).call().map_err(|e| e.to_string())?;
    if !response.status().is_redirection() {
        return Err(format!("发布页没有跳转（{}）", response.status()));
    }
    response
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .and_then(version_from_location)
        .ok_or_else(|| "跳转地址里读不出版本号".to_string())
}

fn check_url() -> String {
    // 自测用：开发版可以把检查指向本机的假发布页。正式版只认写死的地址。
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("FENBI_UPDATE_URL") {
        return url;
    }
    RELEASES_URL.into()
}

/// 用户点「检查更新」时查一次：查到比本机新的就记下并返回它的版本号，没有新版返回空。
fn check_now(
    state: &UpdateState,
    current: &Version,
    url: &str,
    proxy: Option<ureq::Proxy>,
    timeout: Duration,
) -> Result<Option<String>, String> {
    let latest = fetch_latest(url, &format!("fenbi-desktop/{current}"), proxy, timeout)?;
    let version = latest.to_string();
    Ok(state.record(current, latest).then_some(version))
}

/// 设置页面要显示的两个版本号：本机的，和已知的新版（没有就是空）。
#[tauri::command]
pub fn settings_info(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    updates: tauri::State<'_, UpdateState>,
) -> Result<(String, Option<String>), String> {
    require_toolbar(webview.label())?;
    Ok((
        app.package_info().version.to_string(),
        updates.newer_version(),
    ))
}

/// 「检查更新」按钮。联网放在后台线程，查到新版就让工具栏重读状态。
#[tauri::command]
pub async fn check_update(
    webview: tauri::Webview,
    app: tauri::AppHandle,
) -> Result<Option<String>, String> {
    require_toolbar(webview.label())?;
    let handle = app.clone();
    let found = tauri::async_runtime::spawn_blocking(move || {
        let current = handle.package_info().version.clone();
        let url = check_url();
        check_now(
            &handle.state::<UpdateState>(),
            &current,
            &url,
            super::proxy::for_url(&url),
            TIMEOUT,
        )
    })
    .await
    .map_err(|e| e.to_string())?
    .inspect_err(|e| eprintln!("[fenbi-wrapper] 检查更新失败：{e}"))?;
    if found.is_some() {
        // 「检查更新」按钮只在设置页面里，查到的新版用户当场就看到了。
        app.state::<UpdateState>().mark_seen();
        super::toolbar::refresh(&app);
    }
    Ok(found)
}

/// 本地工具栏：用户在设置页面「关于」页上看着新版时自己关掉设置页面，或点了「下载」（`toolbar.js` 的 toggleSettings / download），
/// 算用户看过了这个新版，红点消失。只给工具栏：粉笔页面不能替用户把新版标成已读（WP-96 深审 #1）。
#[tauri::command]
pub fn mark_update_seen(
    webview: tauri::Webview,
    updates: tauri::State<'_, UpdateState>,
) -> Result<(), String> {
    require_toolbar(webview.label())?;
    updates.mark_seen();
    Ok(())
}

/// 「下载新版」按钮：让系统浏览器打开发布页。网址写死，界面传不进别的。
#[tauri::command]
pub fn open_release_page(webview: tauri::Webview) -> Result<(), String> {
    require_toolbar(webview.label())?;
    open::that_detached(RELEASES_URL).map_err(|e| e.to_string())
}

/// 「关于」页上的「项目地址」：让系统浏览器打开本仓库首页。网址写死，界面传不进别的。
#[tauri::command]
pub fn open_repo_page(webview: tauri::Webview) -> Result<(), String> {
    require_toolbar(webview.label())?;
    open::that_detached(REPO_URL).map_err(|e| e.to_string())
}

/// 「关于」页上的「反馈问题」：让系统浏览器打开反馈页。网址写死，界面传不进别的。
#[tauri::command]
pub fn open_feedback_page(webview: tauri::Webview) -> Result<(), String> {
    require_toolbar(webview.label())?;
    open::that_detached(FEEDBACK_URL).map_err(|e| e.to_string())
}

/// 启动时查一次。在后台线程里跑，失败不出提示。
pub fn spawn_startup_check(app: &tauri::AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let current = app.package_info().version.clone();
        let user_agent = format!("fenbi-desktop/{current}");
        let url = check_url();
        match fetch_latest(&url, &user_agent, super::proxy::for_url(&url), TIMEOUT) {
            Ok(latest) => {
                let updates = app.state::<UpdateState>();
                // 查完时设置页面已经开着：工具栏重读后把新版画出来，显示一会儿后自己调 mark_update_seen。
                if updates.record(&current, latest) {
                    super::toolbar::refresh(&app);
                }
            }
            Err(e) => eprintln!("[fenbi-wrapper] 检查更新失败：{e}"),
        }
    });
}

// 本机假发布页、假代理和 `v()` 也给代理的测试用（proxy/tests.rs）。
#[cfg(test)]
pub(crate) mod tests;
