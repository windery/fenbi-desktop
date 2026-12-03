//! 功能设置：划词标记、解析页左右分栏、答案展开方式、快捷键（工具栏、划词、题目快捷键）的开关和参数。
//!
//! - 存在数据目录（store.rs，debug 构建在 `dev/` 下）的 `feature-settings.json`，先写临时文件再改名，写一半断电也不会留下半个文件。
//! - 文件读不出、不是 JSON、任何一个字段非法（含快捷键重复或占了系统的键）：整份回落默认值（不逐字段拼凑）。
//!   缺的字段按默认值补上，以后加设置项时老文件照样能读；快捷键缺的动作按 shortcuts.js 的快捷键表补默认。
//!   第二版（WP-68）文件里自定义的划词三个键沿用，和它撞上的新动作置为「未设置」（见 [`Settings::adopt_v2_keys`]）。
//! - 无版本号的旧文件按版本 0 读取。校验通过后将旧的 30 天保留期改为永久，并在启动清理标记前写回版本 1。
//!   之后用户在设置页面选的 30 天照常保留。
//! - 键位是空串表示「未设置」：不响应任何按键、不占键位，设置页面显示「未设置」，点开可以录。
//! - 快捷键只有一处定义：`toolbar/shortcuts.js` 的快捷键表（这里 include_str! 解析），默认值、认得的动作、校验都从它来。
//! - 读写命令只授权给本地工具栏 WebView（`capabilities/toolbar.json`），粉笔页面拿不到。
//! - 粉笔页面拿设置只有两条路，都是 Rust 主动推：启动时拼进 initialization_script
//!   （`page-settings.js` 的 `__FENBI_SETTINGS__`），之后保存时、每个文档提交时（Started）和加载完成时 `eval` 推一次新值。
//!   页面在收到这个文档的第一次推送之前不处理划词输入（见 page-settings.js），免得整页重载后用旧设置。
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use tauri::{Manager, Webview};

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
    /// 按练习记住标记（存在 app_data_dir，见 marks.rs）。
    pub remember: bool,
    /// 标记保留多少天（按练习最后一次修改算），启动时按此期限清理过期标记；0 表示永久。
    pub retention_days: u32,
    /// 查看答案和解析时（`/ti/exam/solution/<id>`）显示做题时的标记，也能接着标、删，存回同一份练习。
    pub review: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Split {
    pub enabled: bool,
    /// 左栏占内容宽度的百分比。
    pub left_percent: u32,
    /// 窗口内容区至少多宽（CSS 像素）才分栏。
    pub min_width: u32,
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
    /// 每个动作的键位，mac 和 Windows / Linux 各一份；空串是「未设置」。缺的按 shortcuts.js 快捷键表补默认，不认识的动作丢掉。
    pub keys: BTreeMap<String, Keys>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Keys {
    pub mac: String,
    pub win: String,
}

pub const DEFAULT_COLORS: [&str; 3] = ["#ffd8a8", "#c3f0c8", "#ffc9de"];
pub const LEFT_PERCENT: (u32, u32) = (30, 70);
pub const MIN_WIDTH: (u32, u32) = (960, 2560);
const MODES: [&str; 2] = ["release", "key"];
const EXPANDS: [&str; 3] = ["site", "expand", "collapse"];
const LOCATES: [&str; 2] = ["mouse", "current"];
pub const RETENTION_DAYS: [u32; 4] = [7, 30, 90, 0];
/// 快捷键里修饰键的固定顺序；录入框按这个顺序拼字符串，这里按它校验。
const MODIFIERS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Meta"];
const PLATFORMS: [&str; 2] = ["mac", "win"];
const GROUPS: [&str; 3] = ["toolbar", "highlight", "question"];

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
            // 用户要的是「标记长期保留，不删除」（WP-84）：默认永久，想自动清的自己在设置里选天数。
            retention_days: 0,
            review: true,
        }
    }
}

impl Default for Split {
    fn default() -> Self {
        Self {
            // WP-84：默认关闭、左栏 64%；WP-96：所需宽度 1400 → 1280（1080p 150% 缩放的笔记本正好 1280，
            // 实测视口 1280 时内容区 1140 宽，比 1400 时的 1100 还宽）。已经存过设置的照存的走，不迁移。
            enabled: false,
            left_percent: 64,
            min_width: 1280,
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

/// `Ctrl+Alt+Shift+Meta+<code>` 的子集，修饰键按固定顺序、不重复；可以不带修饰键。
/// 键用 KeyboardEvent.code：字母 `KeyA`–`KeyZ`、数字 `Digit0`–`Digit9`、`F1`–`F12`，
/// 以及 shortcuts.js「可用的特殊键」里列的那些。
pub fn valid_shortcut(shortcut: &str) -> bool {
    valid_shortcut_with(shortcut, &TABLE.named)
}

fn valid_shortcut_with(shortcut: &str, named: &[String]) -> bool {
    let mut parts: Vec<&str> = shortcut.split('+').collect();
    let Some(code) = parts.pop() else {
        return false;
    };
    let mut last = None;
    for part in parts {
        let Some(at) = MODIFIERS.iter().position(|m| *m == part) else {
            return false;
        };
        if last.is_some_and(|prev| at <= prev) {
            return false;
        }
        last = Some(at);
    }
    let single = |prefix: &str, range: std::ops::RangeInclusive<char>| {
        code.strip_prefix(prefix).is_some_and(|rest| {
            let mut chars = rest.chars();
            chars.next().is_some_and(|c| range.contains(&c)) && chars.next().is_none()
        })
    };
    single("Key", 'A'..='Z')
        || single("Digit", '0'..='9')
        || code
            .strip_prefix('F')
            .and_then(|n| n.parse::<u32>().ok())
            .is_some_and(|n| (1..=12).contains(&n) && code == format!("F{n}"))
        || named.iter().any(|n| n == code)
}

/// shortcuts.js 里夹在「/* <name> JSON 开始 */」「/* <name> JSON 结束 */」之间的那段 JSON。
fn json_block<'a>(source: &'a str, name: &str) -> Option<&'a str> {
    let start = format!("/* {name} JSON 开始 */");
    let end = format!("/* {name} JSON 结束 */");
    let from = source.find(&start)? + start.len();
    let to = from + source[from..].find(&end)?;
    Some(&source[from..to])
}

fn block<T: serde::de::DeserializeOwned>(source: &str, name: &str) -> Result<T, String> {
    let text = json_block(source, name)
        .ok_or_else(|| format!("shortcuts.js 里切不出「{name} JSON」那一段"))?;
    serde_json::from_str(text).map_err(|e| format!("{name}不是纯 JSON：{e}"))
}

/// 快捷键表的一行。
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    id: String,
    group: String,
    name: String,
    mac: String,
    win: String,
}

impl Entry {
    fn default_on(&self, mac: bool) -> &str {
        if mac { &self.mac } else { &self.win }
    }
}

/// shortcuts.js 的三段 JSON：快捷键表、可用的特殊键、系统快捷键 (mac, Windows / Linux)。
struct Table {
    entries: Vec<Entry>,
    named: Vec<String>,
    system: (Vec<String>, Vec<String>),
}

impl Table {
    fn system(&self, mac: bool) -> &[String] {
        if mac { &self.system.0 } else { &self.system.1 }
    }

    fn name<'a>(&'a self, id: &'a str) -> &'a str {
        self.entries
            .iter()
            .find(|e| e.id == id)
            .map_or(id, |e| e.name.as_str())
    }
}

/// 解析 shortcuts.js。任何一段切不出来、不是 JSON、多了不认识的字段或平台、动作重名、分组不认识、
/// 默认键位写法不对，都返回原因。测试 `the_tables_in_shortcuts_js_parse_completely` 锁住当前文件一条不漏。
fn parse_table(source: &str) -> Result<Table, String> {
    let entries: Vec<Entry> = block(source, "快捷键表")?;
    let named: Vec<String> = block(source, "可用的特殊键")?;
    let system: BTreeMap<String, Vec<String>> = block(source, "系统快捷键")?;
    if entries.is_empty() {
        return Err("快捷键表是空的".into());
    }
    if let Some(bad) = named
        .iter()
        .find(|n| n.is_empty() || !n.chars().all(|c| c.is_ascii_alphanumeric()))
    {
        return Err(format!(
            "可用的特殊键里的 {bad:?} 不是 KeyboardEvent.code 写法"
        ));
    }
    for (i, e) in entries.iter().enumerate() {
        if e.id.is_empty() || !e.id.chars().all(|c| c.is_ascii_alphanumeric()) {
            return Err(format!("快捷键表里的动作名 {:?} 只能是字母和数字", e.id));
        }
        if entries[..i].iter().any(|other| other.id == e.id) {
            return Err(format!("快捷键表里的动作「{}」重复了", e.id));
        }
        if !GROUPS.contains(&e.group.as_str()) {
            return Err(format!("快捷键表「{}」的分组 {} 不认识", e.id, e.group));
        }
        if e.name.is_empty() {
            return Err(format!("快捷键表「{}」没写名称", e.id));
        }
        for platform in [&e.mac, &e.win] {
            if !valid_shortcut_with(platform, &named) {
                return Err(format!("快捷键表「{}」的默认键 {platform} 写法不对", e.id));
            }
        }
    }
    if let Some(extra) = system.keys().find(|p| !PLATFORMS.contains(&p.as_str())) {
        return Err(format!("系统快捷键表里有不认识的平台 {extra}"));
    }
    let mut lists = Vec::new();
    for platform in PLATFORMS {
        let listed = system
            .get(platform)
            .ok_or_else(|| format!("系统快捷键表缺 {platform}"))?;
        if let Some(bad) = listed.iter().find(|k| !valid_shortcut_with(k, &named)) {
            return Err(format!("系统快捷键表 {platform} 里的 {bad} 写法不对"));
        }
        lists.push(listed.clone());
    }
    let win = lists.pop().unwrap_or_default();
    let mac = lists.pop().unwrap_or_default();
    Ok(Table {
        entries,
        named,
        system: (mac, win),
    })
}

/// 设置页面录入框、粉笔页面匹配用的是同一份 shortcuts.js（工具栏和页面都加载它），这里 include_str! 进来解析，
/// 默认键位、认得的动作、落盘校验都从它来。解析失败由测试拦在合并前（见 [`parse_table`]）。
static TABLE: LazyLock<Table> = LazyLock::new(|| {
    parse_table(include_str!("../toolbar/shortcuts.js")).unwrap_or(Table {
        entries: Vec::new(),
        named: Vec::new(),
        system: (Vec::new(), Vec::new()),
    })
});

/// 键位的键是不是 Esc（带不带修饰键都算）。
fn uses_escape(shortcut: &str) -> bool {
    shortcut.rsplit('+').next() == Some("Escape")
}

fn valid_color(color: &str) -> bool {
    color.len() == 7
        && color.starts_with('#')
        && color[1..]
            .chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
}

impl Settings {
    /// 返回第一条不合法的原因（给设置页面看的人话）。
    pub fn validate(&self) -> Result<(), String> {
        let h = &self.highlight;
        if !MODES.contains(&h.mode.as_str()) {
            return Err("标记方式只能是「松手即标记」或「选中后按键标记」".into());
        }
        if h.colors.len() != DEFAULT_COLORS.len() || !h.colors.iter().all(|c| valid_color(c)) {
            return Err("颜色要写成 #rrggbb，共 3 种".into());
        }
        if !RETENTION_DAYS.contains(&h.retention_days) {
            return Err("保存标记只能选 7、30、90 天或一直保存".into());
        }
        let s = &self.split;
        if !(LEFT_PERCENT.0..=LEFT_PERCENT.1).contains(&s.left_percent) {
            return Err(format!(
                "左栏占比要在 {}%–{}% 之间",
                LEFT_PERCENT.0, LEFT_PERCENT.1
            ));
        }
        if !(MIN_WIDTH.0..=MIN_WIDTH.1).contains(&s.min_width) {
            return Err(format!(
                "分栏所需窗口宽度请输入 {}–{} 之间的整数",
                MIN_WIDTH.0, MIN_WIDTH.1
            ));
        }
        if !EXPANDS.contains(&self.solution.expand.as_str()) {
            return Err("答案展开方式只能是跟随粉笔、全部展开或全部折叠".into());
        }
        if !LOCATES.contains(&self.shortcuts.locate.as_str()) {
            return Err("题目定位只能是鼠标或当前题".into());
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
                    return Err(format!(
                        "「{}」的快捷键请用字母、数字、F1–F12 或常用符号键（可搭配修饰键）",
                        entry.name
                    ));
                }
                // 动作自己的默认键是系统常用键时放行（「撤销上一步划词标记」默认 ⌘Z / Ctrl+Z），shortcuts.js 的 isSystem 同一条。
                if TABLE.system(mac).contains(key) && key != entry.default_on(mac) {
                    return Err(format!(
                        "「{}」的 {key} 是系统常用快捷键，请换一个",
                        entry.name
                    ));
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
        let mut settings = Self::parse(&text);
        if settings.version == 0 {
            if settings.highlight.retention_days == 30 {
                settings.highlight.retention_days = 0;
            }
            settings.version = SETTINGS_VERSION;
            if let Err(error) = write_atomically(path, &settings) {
                // 即使写回失败，本次启动也按迁移后的天数清理；原文件仍可在下次启动时重试。
                eprintln!("功能设置迁移写回失败：{error}");
            }
        }
        settings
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

/// 设置页面打开时读：(当前设置, 默认设置)。默认设置给「恢复默认」用。
#[tauri::command]
pub fn feature_settings(
    webview: Webview,
    state: tauri::State<'_, SettingsState>,
) -> Result<(Settings, Settings), String> {
    require_toolbar(webview.label())?;
    Ok((state.current(), Settings::default()))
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
mod tests {
    use super::*;

    fn set_key(settings: &mut Settings, id: &str, mac: &str, win: &str) {
        settings.shortcuts.keys.insert(
            id.into(),
            Keys {
                mac: mac.into(),
                win: win.into(),
            },
        );
    }

    #[test]
    fn settings_are_pushed_only_to_fenbi_documents() {
        let allowed = |url: &str| push_allowed(&tauri::Url::parse(url).unwrap());
        for url in [
            "https://spa.fenbi.com/ti/exam/exercise/1",
            "https://www.fenbi.com/spa/tiku/guide/catalog/xingce",
            "https://fenbi.com/",
            "https://SPA.FENBI.COM./x",
        ] {
            assert!(allowed(url), "{url}");
        }
        for url in [
            "https://example.com/",
            "https://fenbi.com.example.com/",
            "https://notfenbi.com/",
            "http://spa.fenbi.com/ti/exam/exercise/1",
            "about:blank",
            "data:text/html,x",
            "file:///tmp/x.html",
        ] {
            assert!(!allowed(url), "{url}");
        }
        // 本地假站点只在 debug 构建放行（cargo test 是 debug）
        assert_eq!(
            allowed("http://127.0.0.1:8850/ti/exam/exercise/1"),
            cfg!(debug_assertions)
        );
        assert!(!allowed("http://example.com/"));
    }

    #[test]
    fn defaults_match_the_fixture_the_js_tests_use() {
        // JS 测试用 tests/fixtures/default-settings.json 当作「Rust 注入的默认设置」。两边必须一致。
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/default-settings.json"))
                .unwrap();
        assert_eq!(serde_json::to_value(Settings::default()).unwrap(), fixture);
        assert!(Settings::default().validate().is_ok());
    }

    #[test]
    fn the_wp84_defaults_are_split_off_at_64_percent_and_marks_kept_forever() {
        let d = Settings::default();
        assert!(!d.split.enabled, "分栏默认关闭");
        assert_eq!(d.split.left_percent, 64);
        assert_eq!(d.highlight.retention_days, 0, "0 = 永久保留");
        assert!(RETENTION_DAYS.contains(&0));
        assert!(d.highlight.review, "解析页显示标记默认开");
        assert_eq!(d.solution.expand, "site", "答案展开默认跟随粉笔");
        assert!(d.shortcuts.question);
        assert_eq!(d.shortcuts.locate, "mouse", "题目定位默认鼠标（ADR 0010）");
    }

    #[test]
    fn old_settings_without_locate_fall_back_to_mouse_and_keep_the_rest() {
        // 0.3.1 及更早的设置文件没有 locate：升级用户落到「鼠标」，别的设置原样保留（ADR 0010）。
        let dir = store::temp_dir("settings-locate");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        let mut expected = Settings::default();
        expected.shortcuts.question = false;
        expected.solution.expand = "expand".into();
        let mut old = serde_json::to_value(&expected).unwrap();
        old["shortcuts"].as_object_mut().unwrap().remove("locate");
        std::fs::write(&path, old.to_string()).unwrap();
        assert_eq!(Settings::load(&path), expected);
        expected.shortcuts.locate = "current".into();
        write_atomically(&path, &expected).unwrap();
        assert_eq!(
            Settings::load(&path).shortcuts.locate,
            "current",
            "选了当前题，重启后还是当前题"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_retired_current_box_and_color_are_ignored_and_dropped_on_the_next_write() {
        // 0.3.1 的「标出当前题」开关和 4 种颜色去掉了，当前题一律画粉笔标准蓝的焦点环（docs/adr/0009）。
        // 存过它们（关着、换过色）的文件照样读，其余设置不受影响；旧字段不认，下次写盘时消失。
        let dir = store::temp_dir("settings-current-box");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        let mut old = serde_json::to_value(Settings::default()).unwrap();
        old["shortcuts"]["currentBox"] = false.into();
        old["shortcuts"]["currentColor"] = "#7048e8".into();
        old["shortcuts"]["followReading"] = false.into(); // 没发布过的 0.3.1 草稿字段，读时不认
        old["shortcuts"]["question"] = false.into();
        std::fs::write(&path, old.to_string()).unwrap();
        let loaded = Settings::load(&path);
        assert!(!loaded.shortcuts.question, "别的设置照旧，没有整份回落默认");
        write_atomically(&path, &loaded).unwrap();
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        for retired in ["currentBox", "currentColor", "followReading"] {
            assert!(
                disk["shortcuts"].get(retired).is_none(),
                "{retired} 写盘后消失"
            );
        }
        assert_eq!(Settings::load(&path), loaded);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn esc_is_fixed_and_old_esc_settings_return_to_defaults_without_resetting_the_rest() {
        // 2026-12-02 起「关闭弹窗」固定是 Esc：开关和改绑都去掉，带 Esc 的键也不能给别的动作。
        // 关过开关、改过绑、把带 Esc 的键给了别的动作的旧文件：受影响的项回到默认，别的设置照旧。
        let dir = store::temp_dir("settings-esc");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        let mut old = serde_json::to_value(Settings::default()).unwrap();
        old["shortcuts"]["escape"] = false.into();
        old["shortcuts"]["question"] = false.into();
        let keys = &mut old["shortcuts"]["keys"];
        keys["closeLayer"] = serde_json::json!({ "mac": "F7", "win": "F7" });
        keys["collect"] = serde_json::json!({ "mac": "Shift+KeyS", "win": "Alt+KeyS" });
        keys["next"] = serde_json::json!({ "mac": "Shift+Escape", "win": "Ctrl+Escape" });
        keys["prev"] = serde_json::json!({ "mac": "KeyJ", "win": "KeyK" });
        std::fs::write(&path, old.to_string()).unwrap();

        let loaded = Settings::load(&path);
        let keys = &loaded.shortcuts.keys;
        assert!(!loaded.shortcuts.question, "别的设置照旧，没有整份回落默认");
        assert_eq!(
            (keys["collect"].mac.as_str(), keys["collect"].win.as_str()),
            ("Shift+KeyS", "Alt+KeyS")
        );
        assert_eq!(keys["next"].win, "KeyJ", "带 Esc 的键回到默认键");
        assert_eq!(keys["next"].mac, "", "默认键 J 已被上一题占着：未设置");
        assert_eq!(keys["prev"].mac, "KeyJ");
        assert!(
            !keys.contains_key("closeLayer"),
            "关闭弹窗不再是能改的快捷键"
        );
        assert!(loaded.validate().is_ok());

        write_atomically(&path, &loaded).unwrap();
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert!(disk["shortcuts"].get("escape").is_none(), "开关写盘后消失");
        assert!(disk["shortcuts"]["keys"].get("closeLayer").is_none());
        assert_eq!(Settings::load(&path), loaded);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_v2_highlight_key_on_esc_falls_back_to_its_default() {
        // 第二版文件里划词键存成 Esc：当作没存过，用默认键，别的旧键照样沿用。
        let s = Settings::parse(r#"{"highlight":{"toggleKey":"Escape","colorKey":"KeyY"}}"#);
        let keys = &s.shortcuts.keys;
        assert_eq!(
            keys["toggleMarks"],
            Settings::default().shortcuts.keys["toggleMarks"]
        );
        assert_eq!(
            (
                keys["nextColor"].mac.as_str(),
                keys["nextColor"].win.as_str()
            ),
            ("KeyY", "KeyY")
        );
    }

    #[test]
    fn old_settings_default_to_quiet_practice_hints_and_preserve_customizations() {
        let dir = store::temp_dir("settings-practice-hints");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        let mut expected = Settings::default();
        assert!(expected.shortcuts.hide_practice_key_hints);
        expected.shortcuts.question = false;
        set_key(&mut expected, "collect", "Shift+KeyS", "Alt+KeyS");
        let mut old = serde_json::to_value(&expected).unwrap();
        old["shortcuts"]
            .as_object_mut()
            .unwrap()
            .remove("hidePracticeKeyHints");
        std::fs::write(&path, old.to_string()).unwrap();
        assert_eq!(Settings::load(&path), expected);
        expected.shortcuts.hide_practice_key_hints = false;
        write_atomically(&path, &expected).unwrap();
        assert_eq!(Settings::load(&path), expected);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn legacy_retention_is_migrated_on_disk_and_explicit_thirty_days_survive_restart() {
        let dir = store::temp_dir("retention");
        let path = dir.join("feature-settings.json");
        std::fs::create_dir_all(&dir).unwrap();
        for (days, expected) in [(7, 7), (90, 90), (0, 0), (30, 0)] {
            let legacy = serde_json::json!({
                "highlight": { "retentionDays": days, "review": false },
                "split": { "enabled": true, "leftPercent": 50 }
            });
            std::fs::write(&path, legacy.to_string()).unwrap();
            let loaded = Settings::load(&path);
            assert_eq!(loaded.highlight.retention_days, expected);
            assert!(!loaded.highlight.review);
            assert!(loaded.split.enabled);
            assert_eq!(loaded.split.left_percent, 50);
            assert_eq!(loaded.version, SETTINGS_VERSION);
            let disk: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            assert_eq!(disk, serde_json::to_value(&loaded).unwrap());
        }

        let state = SettingsState {
            current: Mutex::new(Settings::load(&path)),
            path: Some(path.clone()),
        };
        // 即使旧设置页面传回的对象缺版本号，保存时也应尊重用户刚选的 30 天。
        let mut request = serde_json::to_value(state.current()).unwrap();
        request.as_object_mut().unwrap().remove("version");
        request["highlight"]["retentionDays"] = 30.into();
        let saved = state
            .save(serde_json::from_value(request).unwrap())
            .unwrap();
        assert_eq!(saved.version, SETTINGS_VERSION);
        assert_eq!(saved.highlight.retention_days, 30);
        assert_eq!(Settings::load(&path), saved);
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// WP-86 #1：第二版真实格式的文件（`to_vec_pretty` 写出来的，划词三个键在 highlight 里）。
    const V2_CUSTOM: &str = include_str!("../../tests/fixtures/v2-settings-custom-keys.json");

    #[test]
    fn wp86_v2_custom_highlight_keys_survive_the_upgrade_and_the_clashing_new_action_is_unset() {
        let dir = store::temp_dir("v2-settings");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        std::fs::write(&path, V2_CUSTOM).unwrap();
        let settings = Settings::load(&path);
        let keys = &settings.shortcuts.keys;
        for (id, key) in [
            ("toggleMarks", "KeyS"),
            ("nextColor", "KeyY"),
            ("markKey", "KeyP"),
        ] {
            assert_eq!(
                (keys[id].mac.as_str(), keys[id].win.as_str()),
                (key, key),
                "{id}"
            );
        }
        assert_eq!(
            (keys["collect"].mac.as_str(), keys["collect"].win.as_str()),
            ("", ""),
            "旧 S 优先：收藏置为未设置"
        );
        let d = Settings::default();
        for id in ["back", "clearQuestion", "draft", "flag"] {
            assert_eq!(keys[id], d.shortcuts.keys[id], "{id}：没撞上的照默认");
        }
        // 其余设置一条不丢
        assert_eq!(settings.highlight.mode, "key");
        assert_eq!(settings.highlight.retention_days, 90);
        assert!(settings.split.enabled);
        assert_eq!(settings.split.left_percent, 55);
        assert!(settings.validate().is_ok());
        // JS 测试（question-actions / highlight）拿这份迁移结果当 Rust 推来的设置，断言按 S 不收藏、是显示 / 隐藏
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../tests/fixtures/v2-settings-migrated.json"
        ))
        .unwrap();
        assert_eq!(serde_json::to_value(&settings).unwrap(), fixture);
        // 存一次就是第三版格式，读回来一样，旧字段不再出现
        let saved = std::fs::read_to_string(&path).unwrap();
        assert!(!saved.contains("toggleKey"));
        assert_eq!(Settings::parse(&saved), settings);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn wp86_v2_keys_edge_cases() {
        // 旧键在第三版新列进系统常用键的平台上用默认；撞上它的别的动作照样置为未设置
        let s = Settings::parse(
            r#"{"highlight":{"toggleKey":"Ctrl+KeyY","colorKey":"KeyV","markKey":"KeyH"}}"#,
        );
        let keys = &s.shortcuts.keys;
        assert_eq!(
            keys["toggleMarks"].mac, "Ctrl+KeyY",
            "mac 上 Ctrl+Y 不是系统键，沿用"
        );
        assert_eq!(
            keys["toggleMarks"].win, "",
            "Windows 上 Ctrl+Y 是重做：用默认 V，又和沿用的 colorKey=V 撞上，置为未设置"
        );
        assert_eq!(keys["nextColor"].win, "KeyV");
        assert!(s.validate().is_ok());
        // 第二版默认值（V / C / H）：和第三版默认一样，什么都不动
        let plain = Settings::parse(
            r#"{"highlight":{"toggleKey":"KeyV","colorKey":"KeyC","markKey":"KeyH"}}"#,
        );
        assert_eq!(plain.shortcuts, Settings::default().shortcuts);
        // 文件里已经有第三版 keys 的那个动作：以第三版为准
        let newer = Settings::parse(
            r#"{"highlight":{"toggleKey":"KeyS"},"shortcuts":{"keys":{"toggleMarks":{"mac":"KeyZ","win":"KeyZ"}}}}"#,
        );
        assert_eq!(newer.shortcuts.keys["toggleMarks"].mac, "KeyZ");
        assert_eq!(newer.shortcuts.keys["collect"].mac, "KeyS");
        // 旧键写法不对：整份回落默认（第二版也是）
        for bad in [
            r#"{"split":{"leftPercent":40},"highlight":{"toggleKey":"S"}}"#,
            r#"{"split":{"leftPercent":40},"highlight":{"toggleKey":3}}"#,
        ] {
            assert_eq!(Settings::parse(bad), Settings::default(), "{bad}");
        }
    }

    #[test]
    fn an_unset_key_is_allowed_and_takes_no_slot() {
        let mut s = Settings::default();
        set_key(&mut s, "collect", "", "");
        set_key(&mut s, "draft", "", "");
        assert!(s.validate().is_ok(), "两个未设置不算重复");
        set_key(&mut s, "toggleMarks", "KeyS", "KeyS");
        assert!(s.validate().is_ok(), "收藏未设置后 S 可以给别的动作");
    }

    #[test]
    fn wp86_redo_keys_are_reserved_on_both_platforms() {
        for (mac, win) in [
            ("Shift+Meta+KeyZ", "KeyR"),
            ("KeyR", "Ctrl+KeyY"),
            ("KeyR", "Ctrl+Shift+KeyZ"),
        ] {
            let mut s = Settings::default();
            set_key(&mut s, "reload", mac, win);
            let reason = s.validate().unwrap_err();
            assert!(reason.contains("系统"), "{mac} / {win}：{reason}");
        }
    }

    #[test]
    fn wp87_shortcut_serialization_boundaries() {
        // 引号、</script>、超长、带特殊字符的未知动作名：要么整份回落默认，要么剔掉，应用脚本只带规范化后的设置
        let long = "Key".to_string() + &"A".repeat(5000);
        for text in [
            r#"{"shortcuts":{"keys":{"collect":{"mac":"Key\"S","win":"KeyS"}}}}"#.to_string(),
            r#"{"shortcuts":{"keys":{"collect":{"mac":"';alert(1)//","win":"KeyS"}}}}"#.to_string(),
            r#"{"shortcuts":{"keys":{"collect":{"mac":"Shift+</script><script>x","win":"KeyS"}}}}"#
                .to_string(),
            format!(r#"{{"shortcuts":{{"keys":{{"collect":{{"mac":"{long}","win":"KeyS"}}}}}}}}"#),
        ] {
            assert!(
                serde_json::from_str::<serde_json::Value>(&text).is_ok(),
                "用例本身得是合法 JSON，才测得到键位校验"
            );
            assert_eq!(
                Settings::parse(&text),
                Settings::default(),
                "{}",
                &text[..text.len().min(80)]
            );
        }
        let odd_text = r#"{"version":1,"shortcuts":{"keys":{"</script>\"'x":{"mac":"KeyZ","win":"KeyZ"},"a b":{"mac":"KeyZ","win":"KeyZ"}}}}"#;
        assert!(serde_json::from_str::<serde_json::Value>(odd_text).is_ok());
        let odd = Settings::parse(odd_text);
        assert_eq!(odd, Settings::default(), "未知动作名在规范化时剔掉");
        let script = apply_script(&odd);
        for needle in ["</script>", "a b", "\"'x"] {
            assert!(!script.contains(needle), "{needle}");
        }
        assert_eq!(script, apply_script(&Settings::default()));
    }

    #[test]
    fn a_saved_file_reads_back_the_same() {
        let dir = store::temp_dir("settings");
        let path = dir.join("feature-settings.json");
        let mut settings = Settings::default();
        settings.highlight.mode = "key".into();
        settings.highlight.colors[1] = "#123abc".into();
        settings.highlight.review = false;
        settings.split.left_percent = 41;
        settings.solution.expand = "collapse".into();
        settings.shortcuts.question = false;
        set_key(&mut settings, "collect", "Shift+KeyS", "Alt+KeyS");
        write_atomically(&path, &settings).unwrap();
        assert_eq!(Settings::load(&path), settings);
        assert_eq!(
            std::fs::read_dir(&dir).unwrap().count(),
            1,
            "临时文件要改名掉"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_retired_browser_keys_switch_is_ignored_and_dropped_on_the_next_write() {
        // 0.3.0 去掉了「屏蔽浏览器自带按键」开关，屏蔽一直开（docs/adr/0007）。存过开关的文件照样读，
        // 其余设置不受影响；文件里的旧字段不认，下次写盘时消失。
        let dir = store::temp_dir("settings-browser-keys");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        let mut old = serde_json::to_value(Settings::default()).unwrap();
        old["highlight"]["retentionDays"] = 30.into();
        old["shortcuts"]["question"] = false.into();
        old["shortcuts"]["blockBrowserKeys"] = false.into();
        std::fs::write(&path, old.to_string()).unwrap();
        let loaded = Settings::load(&path);
        assert_eq!(
            loaded.highlight.retention_days, 30,
            "有版本号的 30 天是用户自选"
        );
        assert!(!loaded.shortcuts.question);
        write_atomically(&path, &loaded).unwrap();
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert!(disk["shortcuts"].get("blockBrowserKeys").is_none());
        assert_eq!(Settings::load(&path), loaded);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_legacy_retention_migration_drops_the_retired_browser_keys_switch() {
        // 无版本旧文件 30 → 0 的迁移写回时，旧的「屏蔽浏览器自带按键」字段一并消失。
        let dir = store::temp_dir("settings-browser-keys-legacy");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        let legacy = serde_json::json!({
            "highlight": { "retentionDays": 30 },
            "shortcuts": { "blockBrowserKeys": false }
        });
        std::fs::write(&path, legacy.to_string()).unwrap();
        let loaded = Settings::load(&path);
        assert_eq!(loaded.highlight.retention_days, 0);
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert_eq!(disk["version"], SETTINGS_VERSION);
        assert_eq!(disk["highlight"]["retentionDays"], 0);
        assert!(disk["shortcuts"].get("blockBrowserKeys").is_none());
        assert_eq!(Settings::load(&path), loaded, "写回后再读不变");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn missing_or_broken_files_fall_back_to_defaults() {
        assert_eq!(
            Settings::load(Path::new("/definitely/not/here.json")),
            Settings::default()
        );
        for text in [
            "",
            "not json",
            "[]",
            "{\"split\": 3}",
            "{\"highlight\": {\"enabled\": \"yes\"}}",
            "{\"shortcuts\": {\"keys\": {\"back\": \"Meta+KeyB\"}}}",
            "{\"shortcuts\": {\"keys\": {\"back\": {\"mac\": \"Meta+KeyB\"}}}}",
            "{\"shortcuts\": {\"keys\": {\"back\": {\"mac\": \"Meta+KeyB\", \"win\": \"Ctrl+KeyB\", \"linux\": \"x\"}}}}",
        ] {
            assert_eq!(Settings::parse(text), Settings::default(), "{text}");
        }
    }

    #[test]
    fn any_invalid_field_resets_the_whole_file() {
        // 合法字段（左栏 40%）也不保留：整份回落默认值。
        let invalid = [
            r##"{"version":"1","split":{"leftPercent":40},"highlight":{"retentionDays":30}}"##,
            r##"{"split":{"leftPercent":40,"minWidth":100}}"##,
            r##"{"split":{"leftPercent":80}}"##,
            r##"{"split":{"leftPercent":40},"highlight":{"mode":"hover"}}"##,
            r##"{"split":{"leftPercent":40},"highlight":{"colors":["#fff","#000000","#111111"]}}"##,
            r##"{"split":{"leftPercent":40},"highlight":{"colors":["#ffffff"]}}"##,
            r##"{"split":{"leftPercent":40},"highlight":{"colors":["#FFFFFF","#000000","#111111"]}}"##,
            r##"{"split":{"leftPercent":40},"highlight":{"retentionDays":14}}"##,
            r##"{"split":{"leftPercent":40},"solution":{"expand":"half"}}"##,
            r##"{"split":{"leftPercent":40},"shortcuts":{"locate":"hover"}}"##,
            r##"{"split":{"leftPercent":40},"shortcuts":{"keys":{"toggleMarks":{"mac":"KeyC","win":"KeyV"},"nextColor":{"mac":"KeyC","win":"KeyC"}}}}"##,
            r##"{"split":{"leftPercent":40},"shortcuts":{"keys":{"toggleMarks":{"mac":"Space","win":"KeyV"}}}}"##,
            r##"{"split":{"leftPercent":40},"shortcuts":{"keys":{"toggleMarks":{"mac":"</script>","win":"KeyV"}}}}"##,
            r##"{"split":{"leftPercent":40},"shortcuts":{"keys":{"collect":{"mac":"KeyS","win":"Ctrl+KeyC"}}}}"##,
        ];
        let dir = store::temp_dir("invalid-settings");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("feature-settings.json");
        for text in invalid {
            std::fs::write(&path, text).unwrap();
            assert_eq!(Settings::load(&path), Settings::default(), "{text}");
            assert_eq!(
                std::fs::read_to_string(&path).unwrap(),
                text,
                "非法文件不写回"
            );
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_key_taken_by_another_action_or_the_system_is_rejected_on_both_platforms() {
        // 和别的动作重复（含工具栏的键），按动作名说清楚
        let mut taken = Settings::default();
        set_key(&mut taken, "collect", "Meta+KeyR", "KeyS");
        let reason = taken.validate().unwrap_err();
        assert!(
            reason.contains("刷新") && reason.contains("收藏"),
            "{reason}"
        );
        // 系统常用键：mac 的 ⌘V、Windows 的 Alt+F4
        let mut system = Settings::default();
        set_key(&mut system, "draft", "Meta+KeyV", "KeyD");
        assert!(system.validate().unwrap_err().contains("系统"));
        let mut system = Settings::default();
        set_key(&mut system, "draft", "KeyD", "Alt+F4");
        assert!(system.validate().is_err());
        // mac 的系统键在 Windows 那份里不算占用
        let mut fine = Settings::default();
        set_key(&mut fine, "draft", "KeyD", "Meta+KeyV");
        assert!(fine.validate().is_ok());
        // 换成没人用的键、带修饰键的符号键、F 键都行
        let mut fine = Settings::default();
        set_key(&mut fine, "back", "Alt+ArrowLeft", "Alt+BracketLeft");
        set_key(&mut fine, "next", "Period", "F9");
        assert!(fine.validate().is_ok());
    }

    #[test]
    fn only_the_undo_action_may_keep_the_system_undo_key_as_its_default() {
        // 默认就是 ⌘Z / Ctrl+Z，校验通过
        assert!(Settings::default().validate().is_ok());
        assert_eq!(
            Settings::default().shortcuts.keys["undoMark"].mac,
            "Meta+KeyZ"
        );
        // 别的动作占系统撤销键：照样拒绝
        let mut taken = Settings::default();
        set_key(&mut taken, "undoMark", "KeyU", "KeyU");
        set_key(&mut taken, "reload", "Meta+KeyZ", "Ctrl+KeyR");
        assert!(taken.validate().unwrap_err().contains("系统"));
        // 撤销动作也不能拿别的系统键（⌘⇧Z 重做）
        let mut redo = Settings::default();
        set_key(&mut redo, "undoMark", "Shift+Meta+KeyZ", "Ctrl+KeyZ");
        assert!(redo.validate().unwrap_err().contains("系统"));
    }

    #[test]
    fn a_new_action_whose_default_is_already_taken_by_a_saved_key_starts_unset() {
        // 第三版的文件：用户早把 ⌘, 绑给了「回题库」，还没有「打开 / 关闭设置」这一项
        let mut v3 = serde_json::to_value(Settings::default()).unwrap();
        let keys = v3["shortcuts"]["keys"].as_object_mut().unwrap();
        keys.remove("settings");
        keys.remove("undoMark");
        keys["catalog"]["mac"] = "Meta+Comma".into();
        let settings = Settings::parse(&v3.to_string());
        assert_eq!(
            settings.shortcuts.keys["catalog"].mac, "Meta+Comma",
            "用户改过的键留着"
        );
        assert_eq!(
            settings.shortcuts.keys["settings"].mac, "",
            "撞上的新动作在这个平台未设置"
        );
        assert_eq!(
            settings.shortcuts.keys["settings"].win, "Ctrl+Comma",
            "没撞上的平台照常用默认"
        );
        assert_eq!(settings.shortcuts.keys["undoMark"].mac, "Meta+KeyZ");
        assert!(settings.validate().is_ok());
    }

    #[test]
    fn missing_actions_take_default_keys_and_unknown_actions_are_dropped() {
        let settings = Settings::parse(
            r#"{"shortcuts":{"keys":{"collect":{"mac":"Shift+KeyS","win":"Shift+KeyS"},"later":{"mac":"KeyZ","win":"KeyZ"}}}}"#,
        );
        assert_eq!(settings.shortcuts.keys["collect"].mac, "Shift+KeyS");
        assert!(!settings.shortcuts.keys.contains_key("later"));
        assert_eq!(
            settings.shortcuts.keys["back"],
            Settings::default().shortcuts.keys["back"]
        );
        assert_eq!(settings.shortcuts.keys.len(), TABLE.entries.len());
    }

    #[test]
    fn the_tables_in_shortcuts_js_parse_completely() {
        let source = include_str!("../toolbar/shortcuts.js");
        let table = parse_table(source).unwrap_or_else(|e| panic!("{e}"));
        let ids: Vec<&str> = table.entries.iter().map(|e| e.id.as_str()).collect();
        // 工具栏 5 个、划词 4 个、题目 8 个、弹层 1 个：一个都不能丢
        for id in [
            "back",
            "forward",
            "reload",
            "catalog",
            "toggle",
            "toggleMarks",
            "nextColor",
            "markKey",
            "clearQuestion",
            "undoMark",
            "settings",
            "collect",
            "note",
            "draft",
            "flag",
            "solution",
            "prev",
            "next",
            "answerCard",
        ] {
            assert!(ids.contains(&id), "{id}");
        }
        assert_eq!(ids.len(), 19, "{ids:?}");
        assert_eq!(table.system.0.len(), 12);
        assert_eq!(table.system.1.len(), 14);
        assert!(
            !table.named.iter().any(|n| n == "Escape"),
            "Esc 固定是「退出当前这一层」，不能录"
        );
        let back = &table.entries[0];
        assert_eq!(
            (back.mac.as_str(), back.win.as_str()),
            ("Meta+BracketLeft", "Alt+ArrowLeft")
        );

        // 将来改坏了也要变红，不能悄悄变成空表
        let broken = [
            (
                "切不出那一段",
                source.replace("/* 快捷键表 JSON 结束 */", ""),
            ),
            (
                "合法 JS 但不是 JSON",
                source.replace(r#"{ "id": "back","#, r#"{ id: "back","#),
            ),
            (
                "默认键写法不对",
                source.replace(r#""mac": "Meta+KeyR""#, r#""mac": "Cmd+R""#),
            ),
            (
                "不认识的字段",
                source.replace(r#""id": "reload","#, r#""id": "reload", "hint": 1,"#),
            ),
            (
                "动作重名",
                source.replace(r#""id": "forward""#, r#""id": "back""#),
            ),
            (
                "分组不认识",
                source.replace(
                    r#""id": "draft", "group": "question""#,
                    r#""id": "draft", "group": "other""#,
                ),
            ),
            ("缺一个平台", source.replace(r#", "win": "Ctrl+KeyR""#, "")),
            (
                "系统键写法不对",
                source.replace(r#""Meta+KeyA""#, r#""Cmd+A""#),
            ),
        ];
        for (what, text) in broken {
            assert_ne!(text, source, "{what}：替换没生效，测试本身要改");
            assert!(parse_table(&text).is_err(), "{what}");
        }
    }

    #[test]
    fn shortcuts_are_codes_with_ordered_modifiers() {
        for ok in [
            "KeyV",
            "Shift+KeyV",
            "Ctrl+Alt+Shift+Meta+KeyZ",
            "Alt+Digit3",
            "F1",
            "Meta+F12",
            "Delete",
            "Shift+Backspace",
            "Meta+BracketLeft",
            "Alt+ArrowLeft",
            "Period",
        ] {
            assert!(valid_shortcut(ok), "{ok}");
        }
        for bad in [
            "",
            "V",
            "KeyV+Shift",
            "Shift+Ctrl+KeyV",
            "Shift+Shift+KeyV",
            "Keyv",
            "KeyAB",
            "F0",
            "F13",
            "F01",
            "Digit10",
            "Space",
            "Tab",
            "Enter",
            "Escape",
            "Shift+Escape",
            "Cmd+KeyV",
            "Shift+",
        ] {
            assert!(!valid_shortcut(bad), "{bad}");
        }
    }

    #[test]
    fn the_page_script_carries_settings_as_data() {
        let script = apply_script(&Settings::default());
        assert!(
            script.starts_with("if (window.__fenbiApplySettings) window.__fenbiApplySettings({")
        );
        assert!(script.contains("\"leftPercent\":64"));
        assert!(script.contains("\"toggleMarks\":{\"mac\":\"KeyV\",\"win\":\"KeyV\"}"));
        assert!(
            script.contains("else window.__fenbiLatestSettings = {"),
            "早于 page-settings.js 执行时把值留给它"
        );
    }

    #[test]
    fn the_website_is_granted_none_of_the_settings_commands() {
        let website = [
            include_str!("../capabilities/default.json"),
            include_str!("../capabilities/dev/loopback.json"),
        ];
        let toolbar = include_str!("../capabilities/toolbar.json");
        for permission in ["allow-feature-settings", "allow-save-feature-settings"] {
            assert!(toolbar.contains(permission), "{permission}");
            assert!(
                website.iter().all(|c| !c.contains(permission)),
                "{permission}"
            );
        }
        assert!(require_toolbar(CONTENT).is_err());
    }
}
