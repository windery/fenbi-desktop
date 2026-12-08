//! 功能设置：划词标记、解析页左右分栏、答案展开方式、快捷键（工具栏、划词、题目快捷键）的开关和参数。
//!
//! - 存在数据目录（store.rs，debug 构建在 `dev/` 下）的 `feature-settings.json`，先写临时文件再改名，写一半断电也不会留下半个文件。
//! - 文件读不出、不是 JSON、任何一个字段非法（含快捷键重复或占了系统的键）：整份回落默认值（不逐字段拼凑）。
//!   缺的字段按默认值补上，以后加设置项时老文件照样能读；快捷键缺的动作按快捷键表补默认。
//!   第二版（WP-68）文件里自定义的划词三个键沿用，和它撞上的新动作置为「未设置」（见 [`Settings::adopt_v2_keys`]）。
//! - 去掉的设置项（旧文件里的 `retentionDays`、`shortcuts.escape` 等）读时不认，下次写盘时消失。
//! - 每项能取哪些值、范围多大（取值规则）只写在这里：校验用它，`feature_settings` 也把它发给设置页面（见 [`rules`]），
//!   设置页面按它画选项、做限制，不另写一份。
//! - 键位是空串表示「未设置」：不响应任何按键、不占键位，设置页面显示「未设置」，点开可以录。
//! - 快捷键只有一处定义：`shared/shortcuts.json` 的快捷键表（见 shortcuts.rs），默认值、认得的动作、校验都从它来。
//! - 读写命令只授权给本地工具栏 WebView（`capabilities/toolbar.json`），粉笔页面拿不到。
//! - 粉笔页面拿设置只有两条路，都是 Rust 主动推：启动时拼进 initialization_script
//!   （`page-settings.js` 的 `__FENBI_SETTINGS__`），之后保存时、每个文档提交时（Started）和加载完成时 `eval` 推一次新值。
//!   页面在收到这个文档的第一次推送之前不处理划词输入（见 page-settings.js），免得整页重载后用旧设置。
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Manager, Webview};

use super::shortcuts::{Entry, TABLE, valid_shortcut};
use super::store;
use super::toolbar::{CONTENT, require_toolbar};

/// 设置文件不会超过这么大；更大的不是包装层写的，当没有。
const MAX_FILE_BYTES: usize = 64 * 1024;

const SETTINGS_VERSION: u32 = 1;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    #[serde(default)] // 缺版本号是旧文件；新设置由 Settings::default() 带上当前版本。
    version: u32,
    pub highlight: Highlight,
    pub split: Split,
    pub solution: Solution,
    pub shortcuts: Shortcuts,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Highlight {
    pub enabled: bool,
    /// `release`：拖选松手即标记；`key`：选中后按标记键（快捷键表的 `markKey`）标记。
    pub mode: String,
    pub colors: Vec<String>,
    /// 按练习记住标记（存在 app_data_dir，见 marks.rs），开着就是永久保存，不自动过期。
    pub remember: bool,
    /// 查看答案和解析时（`/ti/exam/solution/<id>`）显示做题时的标记，也能接着标、删，存回同一份练习。
    pub review: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Split {
    pub enabled: bool,
    /// 左栏占内容宽度的百分比。分栏门槛固定 1280 像素，写在 init.js，不给设置。
    pub left_percent: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Solution {
    /// 进入解析页、出现新题时解析默认展开还是折叠：`site` 跟随粉笔（不动）、`expand` 全部展开、`collapse` 全部折叠。
    pub expand: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Shortcuts {
    /// 题目快捷键（收藏、草稿、笔记…，替用户点粉笔页面上已有的按钮，见 docs/adr/0005）总开关。
    pub question: bool,
    /// 题目定位（docs/adr/0010）：单题动作（收藏、草稿、标记、解析、笔记）作用在哪道。
    /// `mouse` 鼠标指着的那道，页面上不画东西（默认，旧文件没有这个键也是它）；`current` 当前题，页面上画焦点环。
    pub locate: String,
    /// 练习、背题时收起提示中的快捷键，保留操作结果。
    pub hide_practice_key_hints: bool,
    /// 每个动作的键位，mac 和 Windows / Linux 各一份；空串是「未设置」。缺的按快捷键表补默认，不认识的动作丢掉。
    pub keys: BTreeMap<String, Keys>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Keys {
    pub mac: String,
    pub win: String,
}

// 取值规则：校验（validate）和发给设置页面的那份（rules，`feature_settings` 返回）都从这几个常量来，设置页面不另写一份。
/// 标记配色的默认值，它的长度就是标记配色有几种。
pub const DEFAULT_COLORS: [&str; 3] = ["#ffd8a8", "#c3f0c8", "#ffc9de"];
/// 一种颜色的写法：前缀加几位规定的字符，即小写的 `#rrggbb`。粉笔页面的 highlight.js 收到的颜色都过了这条。
const COLOR_PREFIX: &str = "#";
const COLOR_DIGITS: &str = "0123456789abcdef";
const COLOR_DIGIT_COUNT: usize = 6;
/// 左栏宽度的上下限（含两端），单位 %。
pub const LEFT_PERCENT: (u32, u32) = (30, 70);
/// 标记方式、解析展开方式、题目定位各自能取的值，设置页面按这个顺序摆选项。
const MODES: [&str; 2] = ["release", "key"];
const EXPANDS: [&str; 3] = ["site", "expand", "collapse"];
const LOCATES: [&str; 2] = ["mouse", "current"];

/// 发给设置页面的取值规则，字段的路径和设置里的同名字段一样（`highlight.mode` 是 `settings.highlight.mode` 能取的值）。
/// JS 测试从 `tests/fixtures/settings-rules.json` 读同一份，Rust 测试锁住两边一致。
pub fn rules() -> serde_json::Value {
    serde_json::json!({
        "highlight": {
            "mode": MODES,
            "colors": {
                "count": DEFAULT_COLORS.len(),
                "prefix": COLOR_PREFIX,
                "digits": COLOR_DIGITS,
                "digitCount": COLOR_DIGIT_COUNT,
            },
        },
        "split": { "leftPercent": { "min": LEFT_PERCENT.0, "max": LEFT_PERCENT.1 } },
        "solution": { "expand": EXPANDS },
        "shortcuts": { "locate": LOCATES },
    })
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            highlight: Highlight::default(),
            split: Split::default(),
            solution: Solution::default(),
            shortcuts: Shortcuts::default(),
        }
    }
}

impl Default for Highlight {
    fn default() -> Self {
        Self {
            enabled: true,
            mode: "release".into(),
            colors: DEFAULT_COLORS.iter().map(|c| c.to_string()).collect(),
            remember: true,
            review: true,
        }
    }
}

impl Default for Split {
    fn default() -> Self {
        Self {
            // WP-84：默认关闭、左栏 64%。
            enabled: false,
            left_percent: 64,
        }
    }
}

impl Default for Solution {
    fn default() -> Self {
        Self {
            expand: "site".into(),
        }
    }
}

impl Default for Shortcuts {
    fn default() -> Self {
        Self {
            question: true,
            locate: "mouse".into(),
            hide_practice_key_hints: true,
            keys: TABLE
                .entries
                .iter()
                .map(|e| {
                    (
                        e.id.clone(),
                        Keys {
                            mac: e.mac.clone(),
                            win: e.win.clone(),
                        },
                    )
                })
                .collect(),
        }
    }
}

/// 键位的键是不是 Esc（带不带修饰键都算）。
fn uses_escape(shortcut: &str) -> bool {
    shortcut.rsplit('+').next() == Some("Escape")
}

fn valid_color(color: &str) -> bool {
    color.strip_prefix(COLOR_PREFIX).is_some_and(|digits| {
        digits.chars().count() == COLOR_DIGIT_COUNT
            && digits.chars().all(|c| COLOR_DIGITS.contains(c))
    })
}

impl Settings {
    /// 返回第一条不合法的原因。原文会显示在设置页面上，设置项和选项的叫法照设置页面上写的字
    /// （例如「松手就标」「解析展开方式」「左栏宽度」），快捷键的叫法照录键时的提示。
    pub fn validate(&self) -> Result<(), String> {
        let h = &self.highlight;
        if !MODES.contains(&h.mode.as_str()) {
            return Err("「标记方式」只能选「松手就标」或「按键标」".into());
        }
        if h.colors.len() != DEFAULT_COLORS.len() || !h.colors.iter().all(|c| valid_color(c)) {
            return Err(format!(
                "「标记配色」要有 {} 种颜色，每种写成小写的 #rrggbb",
                DEFAULT_COLORS.len()
            ));
        }
        let s = &self.split;
        if !(LEFT_PERCENT.0..=LEFT_PERCENT.1).contains(&s.left_percent) {
            return Err(format!(
                "「左栏宽度」要在 {}%–{}% 之间",
                LEFT_PERCENT.0, LEFT_PERCENT.1
            ));
        }
        if !EXPANDS.contains(&self.solution.expand.as_str()) {
            return Err("「解析展开方式」只能选「跟随粉笔」「全部展开」或「全部折叠」".into());
        }
        if !LOCATES.contains(&self.shortcuts.locate.as_str()) {
            return Err("「快捷键作用于」只能选「鼠标指着的题」或「当前题」".into());
        }
        self.validate_keys()
    }

    /// 两个平台各自查：键位写法、和系统常用键撞没撞、动作之间有没有重复。快捷键表里每个动作都要有。
    fn validate_keys(&self) -> Result<(), String> {
        let keys = &self.shortcuts.keys;
        if TABLE.entries.is_empty() || keys.len() != TABLE.entries.len() {
            return Err("快捷键不完整".into());
        }
        for mac in [true, false] {
            let mut taken: Vec<(&str, &str)> = Vec::new();
            for entry in &TABLE.entries {
                let Some(pair) = keys.get(&entry.id) else {
                    return Err(format!("缺「{}」的快捷键", entry.name));
                };
                let key = if mac { &pair.mac } else { &pair.win };
                if key.is_empty() {
                    continue;
                }
                if !valid_shortcut(key) {
                    return Err(format!("「{}」的快捷键不能用这个键，请换一个", entry.name));
                }
                // 动作自己的默认键是系统常用键时放行（「撤销上一步划词标记」默认 ⌘Z / Ctrl+Z），shortcuts.js 的 isSystem 同一条。
                if TABLE.system(mac).contains(key) && key != entry.default_on(mac) {
                    return Err(format!("「{}」不能用系统快捷键，请换一个", entry.name));
                }
                if let Some((_, other)) = taken.iter().find(|(k, _)| k == key) {
                    return Err(format!(
                        "「{}」和「{}」的快捷键重复了",
                        TABLE.name(other),
                        entry.name
                    ));
                }
                taken.push((key, &entry.id));
            }
        }
        Ok(())
    }

    /// 快捷键表里有、设置里没有的动作补上默认键位；表里没有的动作丢掉（以后删了动作，老文件照样能读）。
    /// 带 Esc 的键当作没存过：Esc 固定是「退出当前这一层」以后（2026-12-02），旧文件里给了别的动作的 Esc 回到那个动作的默认键。
    /// 补上的默认键已经被文件里存着的别的动作占了（例如用户早把 ⌘, 绑给了别的动作，新版又加了「打开 / 关闭设置」），
    /// 在那个平台置为未设置（空串）：不然整份校验不过、回落默认，用户改过的键全没了（WP-96）。
    pub fn normalized(mut self) -> Self {
        let keys = std::mem::take(&mut self.shortcuts.keys);
        let saved = |id: &str, mac: bool| {
            keys.get(id)
                .map(|pair| if mac { &pair.mac } else { &pair.win })
                .filter(|key| !uses_escape(key))
        };
        let taken = |mac: bool, key: &str| {
            TABLE
                .entries
                .iter()
                .any(|e| saved(&e.id, mac).is_some_and(|k| k == key))
        };
        let pick = |e: &Entry, mac: bool| match saved(&e.id, mac) {
            Some(key) => key.clone(),
            None if taken(mac, e.default_on(mac)) => String::new(),
            None => e.default_on(mac).into(),
        };
        self.shortcuts.keys = TABLE
            .entries
            .iter()
            .map(|e| {
                let pair = Keys {
                    mac: pick(e, true),
                    win: pick(e, false),
                };
                (e.id.clone(), pair)
            })
            .collect();
        self
    }

    /// 第二版文件里自定义过的划词键沿用（WP-86 #1，组长定「旧键优先」）：用户按了几个月的键，升级后不能悄悄换成别的，
    /// 更不能让第三版新加的动作占了它——旧 `S` 一升级就变成收藏，指着题按习惯的 `S` 会收藏 / 取消收藏。
    /// - 旧键写进对应动作的两个平台；第三版新加进系统常用键表的（例如 mac 上的 ⇧⌘Z）在那个平台用默认值。
    /// - 别的动作（默认键或沿用不了旧键时的默认键）和沿用的旧键撞上：那个动作置为未设置（空串），设置页面显示「未设置」。
    /// - 文件里已经有第三版 `shortcuts.keys` 的那个动作：以第三版为准（存过一次就不再有旧字段）。
    /// - 旧键是 Esc：当作没存过，用默认键（Esc 固定是「退出当前这一层」，见 [`Settings::normalized`]）。
    /// - 旧键写法不对：`None`，整份回落默认（第二版读到它也是整份回落）。
    fn adopt_v2_keys(mut self, file: &V2File) -> Option<Self> {
        let (old, saved) = (&file.highlight, &file.shortcuts.keys);
        let mut kept: Vec<(&str, bool, &str)> = Vec::new();
        for (id, key) in old.pairs() {
            let Some(key) = key else { continue };
            if saved.contains_key(id) || uses_escape(key) {
                continue;
            }
            if !valid_shortcut(key) {
                return None;
            }
            let Some(pair) = self.shortcuts.keys.get_mut(id) else {
                continue;
            };
            for mac in [true, false] {
                if TABLE.system(mac).iter().any(|k| k == key) {
                    continue;
                }
                if mac {
                    pair.mac = key.to_string();
                } else {
                    pair.win = key.to_string();
                }
                kept.push((id, mac, key));
            }
        }
        for (id, pair) in self.shortcuts.keys.iter_mut() {
            for mac in [true, false] {
                if kept.iter().any(|(o, m, _)| o == id && *m == mac) {
                    continue;
                }
                let slot = if mac { &mut pair.mac } else { &mut pair.win };
                if kept.iter().any(|(_, m, k)| *m == mac && slot == k) {
                    slot.clear();
                }
            }
        }
        Some(self)
    }

    /// 文件内容 → 设置。读不懂或有任何非法字段就整份用默认值。第二版的划词键见 [`Settings::adopt_v2_keys`]。
    fn parse(text: &str) -> Self {
        // serde 也能按字段顺序从数组构造 struct；设置文件的顶层必须是对象。
        if !text.trim_start().starts_with('{') {
            return Self::default();
        }
        let read = || {
            let raw = serde_json::from_str::<Settings>(text).ok()?;
            let file = serde_json::from_str::<V2File>(text).ok()?;
            raw.normalized().adopt_v2_keys(&file)
        };
        match read() {
            Some(settings) if settings.validate().is_ok() => settings,
            _ => Settings::default(),
        }
    }

    fn load(path: &Path) -> Self {
        let Some(text) = store::read_capped(path, MAX_FILE_BYTES) else {
            return Self::default();
        };
        Self::parse(&text)
    }

    /// 拼进 JS 的字面量。字段都过了校验（只有布尔、数字和受限字符），JSON 本身就是合法的 JS 表达式。
    pub fn to_js(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| "{}".into())
    }
}

/// 第二版（WP-68）设置文件里的划词三个键：存在 `highlight` 里，两个平台共用一份。第三版挪进 `shortcuts.keys`。
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct V2File {
    highlight: V2Keys,
    /// 文件里真写着的第三版键位（只看有哪些动作；`Settings` 那边缺了会补默认，看不出写没写）。
    shortcuts: SavedKeys,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct SavedKeys {
    keys: BTreeMap<String, serde::de::IgnoredAny>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct V2Keys {
    toggle_key: Option<String>,
    color_key: Option<String>,
    mark_key: Option<String>,
}

impl V2Keys {
    /// (第三版的动作, 第二版存的键)。
    fn pairs(&self) -> [(&'static str, Option<&str>); 3] {
        [
            ("toggleMarks", self.toggle_key.as_deref()),
            ("nextColor", self.color_key.as_deref()),
            ("markKey", self.mark_key.as_deref()),
        ]
    }
}

fn write_atomically(path: &Path, settings: &Settings) -> std::io::Result<()> {
    let text = serde_json::to_vec_pretty(settings).map_err(std::io::Error::other)?;
    store::write_atomically(path, &text)
}

pub struct SettingsState {
    current: Mutex<Settings>,
    path: Option<PathBuf>,
}

impl SettingsState {
    pub fn load(app: &tauri::AppHandle) -> Self {
        let path = store::data_dir(app).map(|dir| dir.join("feature-settings.json"));
        Self {
            current: Mutex::new(path.as_deref().map(Settings::load).unwrap_or_default()),
            path,
        }
    }

    pub fn current(&self) -> Settings {
        self.current.lock().map(|s| s.clone()).unwrap_or_default()
    }

    fn save(&self, next: Settings) -> Result<Settings, String> {
        let mut next = next.normalized();
        next.version = SETTINGS_VERSION;
        next.validate()?;
        let path = self.path.as_deref().ok_or("找不到应用数据目录")?;
        let mut current = self.current.lock().map_err(|e| e.to_string())?;
        write_atomically(path, &next).map_err(|e| format!("设置保存失败：{e}"))?;
        *current = next.clone();
        Ok(next)
    }
}

/// 这个文档要不要推设置（以及「清除全部标记」的通知）：只推给粉笔来源的文档（`https://fenbi.com`、
/// `https://*.fenbi.com`）。主 WebView 的同窗导航可以离开粉笔域，站外文档用不到也不该拿到这份偏好。
/// debug 构建另外放行回环地址上的 http 假站点（同 `capabilities/dev/`，release 不带）。
pub fn push_allowed(url: &tauri::Url) -> bool {
    let host = url.host_str();
    match url.scheme() {
        "https" => host.is_some_and(super::login_state::is_fenbi_host),
        "http" => cfg!(debug_assertions) && host.is_some_and(super::login_state::is_loopback_host),
        _ => false,
    }
}

/// 把当前设置推给粉笔页面（`page-settings.js` 的入口）。调用方先过 `push_allowed`。
/// 文档刚提交时这段 eval 可能先于 initialization_script 执行：那时入口还没有，就把值放在
/// `window.__fenbiLatestSettings`，page-settings.js 一开始接过去。
pub fn apply_script(settings: &Settings) -> String {
    APPLY_TEMPLATE.replace("__SETTINGS__", &settings.to_js())
}

/// `tests/js/highlight.test.mjs` 读这一行，在替身里执行同一段脚本。
const APPLY_TEMPLATE: &str = "if (window.__fenbiApplySettings) window.__fenbiApplySettings(__SETTINGS__); else window.__fenbiLatestSettings = __SETTINGS__;";

/// 工具栏启动时读：(当前设置, 默认设置, 取值规则)。默认设置给「恢复默认」用；取值规则（[`rules`]）给设置页面画选项、做限制。
#[tauri::command]
pub fn feature_settings(
    webview: Webview,
    state: tauri::State<'_, SettingsState>,
) -> Result<(Settings, Settings, serde_json::Value), String> {
    require_toolbar(webview.label())?;
    Ok((state.current(), Settings::default(), rules()))
}

/// 保存一份完整设置并立刻推给粉笔页面；返回存下的那份。不合法就原样拒绝、文件不动。
#[tauri::command]
pub fn save_feature_settings(
    webview: Webview,
    app: tauri::AppHandle,
    settings: Settings,
) -> Result<Settings, String> {
    require_toolbar(webview.label())?;
    let saved = app.state::<SettingsState>().save(settings)?;
    super::marks::on_settings_saved(&app);
    if let Some(content) = app.get_webview(CONTENT)
        && content.url().is_ok_and(|url| push_allowed(&url))
    {
        let _ = content.eval(apply_script(&saved));
    }
    Ok(saved)
}

#[cfg(test)]
mod tests;
