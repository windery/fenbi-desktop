//! 划词标记按练习落盘（2026-11-28 用户授权放开，仅限划词标记；登录态照旧不落盘）。
//!
//! - 存在数据目录（store.rs，debug 构建在 `dev/` 下）的 `practice-marks.json`：
//!   `{ 练习: { updated: 毫秒时间戳, marks: [[题号, 起, 止, 颜色], …] } }`。
//!   只存「第几道题 + 题内文字偏移 + 颜色 + 最后修改时间」，不存选中的文字。先写临时文件再改名。
//! - 粉笔页面只拿到两条窄命令：读、写**当前这份练习**（`allow-practice-marks`，单独一份 capability
//!   `capabilities/practice-marks.json`，只给 `https://spa.fenbi.com` 上的 main WebView）。
//!   练习由 Rust 从调用方 WebView 的当前地址认定（[`practice_of`]，和 page-settings.js 的
//!   PRACTICE_PATH 是同一条规则，`tests/fixtures/practice-urls.json` 锁住两边一致；解析页 `/ti/exam/solution/<id>`
//!   和练习页同一个 id，算同一份练习，只在设置里开着「解析页显示标记」时能读写）。命令带上页面发起时的
//!   练习键只作声明：和按地址认出来的不一致（请求在路上时站点 SPA 换了练习、或地址已不是做题页）就拒绝，
//!   回 [`MOVED`]，绝不读写地址所指的另一份。读回值带上实际读的练习键，页面核对后才用。
//!   写入时校验每条标记的结构、单个练习和整个文件的大小，超限直接拒绝。没有列举、删别的练习的能力。
//! - 存储代次：读回 `[代次, 标记]`，写要带上读到的代次。「清除全部」把代次加一，清除之前发出的迟到写入一律拒绝。
//! - 「记住标记」关着时两条命令都不碰文件，启动时也不读；打开时才读文件。标记不自动过期，只有「清除全部标记」会删。
//! - 写盘失败（超限 / 磁盘）时让工具栏显示一条提示，不往粉笔页面插任何东西。
//! - 「清除全部标记」只有本地工具栏能调。
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{Manager, Webview};

use super::settings::SettingsState;
use super::store;
use super::toolbar::{CONTENT, TOOLBAR, require_toolbar};

/// [第几道题, 题内起点偏移, 题内终点偏移, 颜色下标]
pub type Mark = [u32; 4];

/// 一个练习最多存多少处标记。一页 15 题，一题标十几处已经很多。
pub const MAX_MARKS_PER_PRACTICE: usize = 500;
/// 整个文件最多多大（字节）。按每处标记约 30 字节，够存几百份练习。启动读文件也按它封顶。
pub const MAX_FILE_BYTES: usize = 2 * 1024 * 1024;
const MAX_QUESTION: u32 = 1000;
const MAX_OFFSET: u32 = 1_000_000;
const COLORS: u32 = 3;
/// 做题页所在的站点；`capabilities/practice-marks.json` 的 remote.urls 也只给它。
const PRACTICE_HOST: &str = "spa.fenbi.com";
/// 写入时带的代次已经过时（中间点过「清除全部」）。页面认这个串，不当成保存失败。
pub const STALE: &str = "stale";
/// 页面发起时的练习和地址现在所指的不是同一份。页面认这个串：读作废，写的那份改动留着、回到那份练习时重试。
pub const MOVED: &str = "moved";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Entry {
    updated: u64,
    marks: Vec<Mark>,
}

type Book = BTreeMap<String, Entry>;

fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// 练习键：`exercise:<id>` 或 `memorize:<id>`（文件里的键，读文件时用来丢掉手改坏的条目）。
fn valid_practice(practice: &str) -> bool {
    match practice.split_once(':') {
        Some((kind, id)) => matches!(kind, "exercise" | "memorize") && valid_id(id),
        None => false,
    }
}

/// 页面地址 → 练习键；不是做题页（含它的解析页）就是 None。权威判断在这里，page-settings.js 的 PRACTICE_PATH
/// 只是同一条规则的页面侧副本。
///   https://spa.fenbi.com/ti/exam/exercise/<id>   练习
///   https://spa.fenbi.com/ti/exam/solution/<id>   这份练习的解析页：同一个 id、同一份标记（复盘时显示做题时的标记）
///   https://spa.fenbi.com/ti/memorize/<id>        背题
/// 解析页和练习页是同一个 id：站点交卷后 `router.navigate(["exam/solution", this.key])`，key 就是练习页地址里的那个
/// （2026-11-29 读站点当日脚本核实，见 CONTRIBUTING「已验证的站点事实」）。
/// id 是字母、数字、`_`、`-`，最长 64；允许结尾一个 `/`，查询串和 # 不看。
/// 回 (练习键, 是不是解析页)。
pub fn practice_of(url: &tauri::Url) -> Option<(String, bool)> {
    if url.scheme() != "https" || url.host_str() != Some(PRACTICE_HOST) || url.port().is_some() {
        return None;
    }
    let path = url.path();
    let (kind, review, rest) = if let Some(rest) = path.strip_prefix("/ti/exam/exercise/") {
        ("exercise", false, rest)
    } else if let Some(rest) = path.strip_prefix("/ti/exam/solution/") {
        ("exercise", true, rest)
    } else {
        ("memorize", false, path.strip_prefix("/ti/memorize/")?)
    };
    let id = rest.strip_suffix('/').unwrap_or(rest);
    valid_id(id).then(|| (format!("{kind}:{id}"), review))
}

/// 写入失败的原因。
#[derive(Debug, PartialEq)]
pub enum WriteError {
    /// 代次过时：清除全部之前发出的迟到写入。
    Stale,
    /// 标记的格式不对（页面脚本出了错）。
    Invalid,
    /// 这份练习的标记超过上限。
    TooMany,
    /// 整个文件超过上限。
    Full,
    /// 写盘失败。
    Io(String),
}

impl WriteError {
    /// 要在工具栏上告诉用户的话；不用告诉的（代次过时、页面脚本的错）是 None。
    pub fn notice(&self) -> Option<String> {
        match self {
            WriteError::Stale | WriteError::Invalid => None,
            WriteError::TooMany => Some(format!(
                "标记没保存上：这份练习的标记太多了（最多 {MAX_MARKS_PER_PRACTICE} 处）"
            )),
            WriteError::Full => Some("标记没保存上：本机存的标记太多了，可在设置里清除".into()),
            WriteError::Io(_) => Some("标记没保存上：写入本机文件失败".into()),
        }
    }

    fn message(&self) -> String {
        match self {
            WriteError::Stale => STALE.into(),
            WriteError::Invalid => "标记的格式不对".into(),
            WriteError::Io(e) => format!("标记没保存上：{e}"),
            other => other.notice().unwrap_or_default(),
        }
    }
}

fn validate(marks: &[Mark]) -> Result<(), WriteError> {
    if marks.len() > MAX_MARKS_PER_PRACTICE {
        return Err(WriteError::TooMany);
    }
    for &[question, start, end, color] in marks {
        if question > MAX_QUESTION || start >= end || end > MAX_OFFSET || color >= COLORS {
            return Err(WriteError::Invalid);
        }
    }
    Ok(())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn parse(text: &str) -> Book {
    let Ok(book) = serde_json::from_str::<Book>(text) else {
        return Book::new();
    };
    // 被手改坏的条目单独丢掉，别的练习照常读。
    book.into_iter()
        .filter(|(practice, entry)| valid_practice(practice) && validate(&entry.marks).is_ok())
        .collect()
}

struct Store {
    /// None：「记住标记」关着启动，还没读过文件。
    book: Option<Book>,
    generation: u64,
}

pub struct MarksState {
    inner: Mutex<Store>,
    path: Option<PathBuf>,
}

/// 读写时要用的几项设置。
#[derive(Clone, Copy)]
pub struct Policy {
    pub remember: bool,
    /// 「解析页显示标记」：关着时解析页读写不了标记。
    pub review: bool,
}

impl MarksState {
    /// 「记住标记」开着才读文件；关着就一个字节都不碰，等打开时再读（[`MarksState::activate`]）。
    pub fn load(app: &tauri::AppHandle, policy: Policy) -> Self {
        let path = store::data_dir(app).map(|dir| dir.join("practice-marks.json"));
        Self::open(path, policy)
    }

    fn open(path: Option<PathBuf>, policy: Policy) -> Self {
        let state = Self {
            inner: Mutex::new(Store {
                book: None,
                generation: 1,
            }),
            path,
        };
        if policy.remember
            && let Ok(mut inner) = state.inner.lock()
        {
            state.ensure_loaded(&mut inner);
        }
        state
    }

    /// 运行中打开「记住标记」：还没读过文件就读一次。
    pub fn activate(&self) {
        let Ok(mut inner) = self.inner.lock() else {
            return;
        };
        self.ensure_loaded(&mut inner);
    }

    fn ensure_loaded<'a>(&self, inner: &'a mut Store) -> &'a mut Book {
        if inner.book.is_none() {
            let book = self
                .path
                .as_deref()
                .and_then(|p| store::read_capped(p, MAX_FILE_BYTES))
                .map(|text| parse(&text))
                .unwrap_or_default();
            inner.book = Some(book);
        }
        inner.book.get_or_insert_with(Book::new)
    }

    fn persist(&self, book: &Book) -> Result<(), WriteError> {
        let path = self
            .path
            .as_deref()
            .ok_or_else(|| WriteError::Io("找不到应用数据目录".into()))?;
        let bytes = serde_json::to_vec(book).map_err(|e| WriteError::Io(e.to_string()))?;
        if bytes.len() > MAX_FILE_BYTES {
            return Err(WriteError::Full);
        }
        store::write_atomically(path, &bytes).map_err(|e| WriteError::Io(e.to_string()))
    }

    /// 读一份练习：(当前代次, 标记)。
    fn read(&self, practice: &str, policy: Policy, _now: u64) -> (u64, Vec<Mark>) {
        let Ok(mut inner) = self.inner.lock() else {
            return (0, Vec::new());
        };
        let generation = inner.generation;
        if !policy.remember {
            return (generation, Vec::new());
        }
        let book = self.ensure_loaded(&mut inner);
        let marks = book
            .get(practice)
            .map(|entry| entry.marks.clone())
            .unwrap_or_default();
        (generation, marks)
    }

    /// 整份替换一份练习的标记；空列表就删掉这一条。先写盘，写成了才改内存。代次不对直接拒绝。
    fn write(
        &self,
        practice: &str,
        generation: u64,
        marks: Vec<Mark>,
        now: u64,
    ) -> Result<(), WriteError> {
        validate(&marks)?;
        let mut inner = self
            .inner
            .lock()
            .map_err(|e| WriteError::Io(e.to_string()))?;
        if generation != inner.generation {
            return Err(WriteError::Stale);
        }
        let book = self.ensure_loaded(&mut inner);
        let mut next = book.clone();
        if marks.is_empty() {
            if next.remove(practice).is_none() {
                return Ok(());
            }
        } else {
            next.insert(
                practice.to_string(),
                Entry {
                    updated: now,
                    marks,
                },
            );
        }
        self.persist(&next)?;
        inner.book = Some(next);
        Ok(())
    }

    /// 删掉文件、清空内存，代次加一；返回新代次（推给页面，页面之后的写入带它）。
    /// 本机存了多少：(练习份数, 标记总处数)。
    /// 只数条数，不碰内容。读过文件就数内存里的；没读过（「记住标记」关着启动）就只读不存：
    /// 这是给设置页面看的，不能顺手改文件。
    fn summary(&self) -> (u32, u32) {
        let Ok(inner) = self.inner.lock() else {
            return (0, 0);
        };
        let read;
        let book = match inner.book.as_ref() {
            Some(book) => book,
            None => {
                read = self
                    .path
                    .as_deref()
                    .and_then(|p| store::read_capped(p, MAX_FILE_BYTES))
                    .map(|text| parse(&text))
                    .unwrap_or_default();
                &read
            }
        };
        let count = |n: usize| u32::try_from(n).unwrap_or(u32::MAX);
        (
            count(book.len()),
            count(book.values().map(|e| e.marks.len()).sum()),
        )
    }

    fn clear(&self) -> Result<u64, String> {
        let mut inner = self.inner.lock().map_err(|e| e.to_string())?;
        if let Some(path) = self.path.as_deref() {
            match std::fs::remove_file(path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        inner.book = Some(Book::new());
        inner.generation += 1;
        Ok(inner.generation)
    }
}

fn require_content(label: &str) -> Result<(), String> {
    if label == CONTENT {
        Ok(())
    } else {
        Err("仅粉笔页面可调用此命令".into())
    }
}

/// 调用方是 main WebView、当前地址是做题页（或设置里开着「解析页显示标记」时的解析页），且就是页面声明的那份练习：
/// 返回这份练习的键。声明的和地址所指的不一致（含地址已经不是做题页）回 [`MOVED`]。
fn caller_practice(
    label: &str,
    url: Option<tauri::Url>,
    declared: &str,
    review: bool,
) -> Result<String, String> {
    require_content(label)?;
    if !valid_practice(declared) {
        return Err("练习键的格式不对".into());
    }
    match url.as_ref().and_then(practice_of) {
        Some((actual, on_review)) if actual == declared && (review || !on_review) => Ok(actual),
        _ => Err(MOVED.into()),
    }
}

/// 读命令的全部逻辑（不含取 WebView 地址）：回 `(代次, 实际读的练习, 标记)`。
fn read_for_caller(
    state: &MarksState,
    label: &str,
    url: Option<tauri::Url>,
    declared: &str,
    policy: Policy,
    now: u64,
) -> Result<(u64, String, Vec<Mark>), String> {
    let practice = caller_practice(label, url, declared, policy.review)?;
    let (generation, marks) = state.read(&practice, policy, now);
    Ok((generation, practice, marks))
}

/// 写命令的全部逻辑（不含取 WebView 地址）：先认练习、再看「记住标记」，最后写；失败时该告诉用户的交给 `notify`。
///
/// 解析页「只有选择题能画、能标」的题型限制**不在这里**：Rust 看不到页面结构，只校验记录是数字、容量不超。
/// 限制由页面侧 `highlight.js` 的 `usable()`（画、标、删都过它）执行，非选择题的记录留在待恢复里原样随整份写回，
/// 不会被解析页的偏移改写（`tests/js/highlight.test.mjs` 的「混合题型的解析页」锁住）。
#[allow(clippy::too_many_arguments)]
fn write_for_caller(
    state: &MarksState,
    label: &str,
    url: Option<tauri::Url>,
    declared: &str,
    generation: u64,
    marks: Vec<Mark>,
    policy: Policy,
    now: u64,
    notify: impl FnOnce(&str),
) -> Result<(), String> {
    let practice = caller_practice(label, url, declared, policy.review)?;
    if !policy.remember {
        return Err("「记住标记」已关闭".into());
    }
    write_reporting(state, &practice, generation, marks, now, notify)
}

fn policy(app: &tauri::AppHandle) -> Policy {
    let h = app.state::<SettingsState>().current().highlight;
    Policy {
        remember: h.enabled && h.remember,
        review: h.review,
    }
}

/// 在工具栏的提示位上显示一句话（`toolbar.js` 的 `__fenbiShowError`）。
fn notify_toolbar(app: &tauri::AppHandle, text: &str) {
    let Some(toolbar) = app.get_webview(TOOLBAR) else {
        return;
    };
    let literal = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".into());
    let _ = toolbar.eval(format!(
        "window.__fenbiShowError && window.__fenbiShowError({literal});"
    ));
}

/// 粉笔页面：读当前这份练习的标记，回 `[代次, 实际读的练习, 标记]`。`practice` 是页面发起时的练习，
/// 和地址所指的不一致回 [`MOVED`]。「记住标记」关着时不读文件，回空。
#[tauri::command]
pub fn read_practice_marks(
    webview: Webview,
    app: tauri::AppHandle,
    practice: String,
) -> Result<(u64, String, Vec<Mark>), String> {
    read_for_caller(
        &app.state::<MarksState>(),
        webview.label(),
        webview.url().ok(),
        &practice,
        policy(&app),
        now_ms(),
    )
}

/// 粉笔页面：整份替换当前这份练习的标记。`practice` 是页面发起时的练习，和地址所指的不一致回 [`MOVED`]、不碰文件。
/// 「记住标记」关着时拒绝、不碰文件；写盘失败时工具栏上提示一句。
#[tauri::command]
pub fn write_practice_marks(
    webview: Webview,
    app: tauri::AppHandle,
    practice: String,
    generation: u64,
    marks: Vec<Mark>,
) -> Result<(), String> {
    write_for_caller(
        &app.state::<MarksState>(),
        webview.label(),
        webview.url().ok(),
        &practice,
        generation,
        marks,
        policy(&app),
        now_ms(),
        |text: &str| notify_toolbar(&app, text),
    )
}

/// 写一份练习；失败时该告诉用户的（超限、磁盘）交给 `notify`，页面拿到的是原因串（代次过时是 [`STALE`]）。
fn write_reporting(
    state: &MarksState,
    practice: &str,
    generation: u64,
    marks: Vec<Mark>,
    now: u64,
    notify: impl FnOnce(&str),
) -> Result<(), String> {
    state.write(practice, generation, marks, now).map_err(|e| {
        if let Some(text) = e.notice() {
            notify(&text);
        }
        e.message()
    })
}

/// 设置刚存下：「记住标记」开着而文件还没读过（启动时关着）就读一次，见 [`MarksState::activate`]。
pub fn on_settings_saved(app: &tauri::AppHandle) {
    let policy = policy(app);
    if policy.remember {
        app.state::<MarksState>().activate();
    }
}

/// 本地工具栏：清除全部标记，并让当前粉笔页面清掉已经显示的、换上新代次。
#[tauri::command]
pub fn clear_practice_marks(webview: Webview, app: tauri::AppHandle) -> Result<(), String> {
    require_toolbar(webview.label())?;
    let generation = app.state::<MarksState>().clear()?;
    if let Some(content) = app.get_webview(CONTENT)
        && content
            .url()
            .is_ok_and(|url| super::settings::push_allowed(&url))
    {
        let _ = content.eval(format!(
            "window.__fenbiClearMarks && window.__fenbiClearMarks({generation});"
        ));
    }
    Ok(())
}

/// 本地工具栏：本机存的标记有多少，见 [`MarksState::summary`]。
#[tauri::command]
pub fn marks_summary(webview: Webview, app: tauri::AppHandle) -> Result<(u32, u32), String> {
    require_toolbar(webview.label())?;
    Ok(app.state::<MarksState>().summary())
}

#[cfg(test)]
mod tests;
