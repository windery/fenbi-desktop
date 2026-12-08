//! 快捷键表：仓库顶层的 `shared/shortcuts.json`，每个动作的 id、分组、名称和两个平台的默认键位，
//! 外加还能录哪些特殊键、不能占哪些系统常用键。
//!
//! 这是快捷键唯一的定义：Rust 拿它生成默认设置、认得哪些动作、校验存盘的键位；同一份原文 [`RAW`]
//! 由页面脚本包填进粉笔页面的 `shortcuts.js`，工具栏页面那份由 `scripts/build-ui.mjs` 填，
//! 所以粉笔页面拿到的表和这里校验用的永远是同一份。各字段的约定写在 `shared/shortcuts.js` 的注释里。
use serde::Deserialize;
use std::sync::LazyLock;

/// 快捷键表的原文，编译时读进来。
pub(crate) const RAW: &str = include_str!("../../shared/shortcuts.json");

/// 快捷键里修饰键的固定顺序；录入框按这个顺序拼字符串，这里按它校验。
const MODIFIERS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Meta"];
const GROUPS: [&str; 3] = ["toolbar", "highlight", "question"];

/// 解析好的快捷键表。表格式不对时第一次用到就 panic：表是编译进来的，坏了是构建本身坏了，
/// 测试 `the_table_in_shortcuts_json_parses_completely` 把它拦在合并前；不悄悄回落成空表。
pub(crate) static TABLE: LazyLock<Table> =
    LazyLock::new(|| parse(RAW).unwrap_or_else(|e| panic!("shared/shortcuts.json 不合格：{e}")));

/// 快捷键表的一行：一个动作。
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Entry {
    pub id: String,
    group: String,
    pub name: String,
    pub mac: String,
    pub win: String,
}

impl Entry {
    pub fn default_on(&self, mac: bool) -> &str {
        if mac { &self.mac } else { &self.win }
    }
}

pub(crate) struct Table {
    pub entries: Vec<Entry>,
    named: Vec<String>,
    system: SystemShortcuts,
}

impl Table {
    /// 这个平台不能占的系统 / 编辑常用键。
    pub fn system(&self, mac: bool) -> &[String] {
        if mac {
            &self.system.mac
        } else {
            &self.system.win
        }
    }

    /// 动作的名称；表里没有就原样返回 id。
    pub fn name<'a>(&'a self, id: &'a str) -> &'a str {
        self.entries
            .iter()
            .find(|e| e.id == id)
            .map_or(id, |e| e.name.as_str())
    }
}

/// `shared/shortcuts.json` 的样子。
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct File {
    shortcuts: Vec<Entry>,
    named_keys: Vec<String>,
    system_shortcuts: SystemShortcuts,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SystemShortcuts {
    mac: Vec<String>,
    win: Vec<String>,
}

/// `Ctrl+Alt+Shift+Meta+<code>` 的子集，修饰键按固定顺序、不重复；可以不带修饰键。
/// 键用 KeyboardEvent.code：字母 `KeyA`–`KeyZ`、数字 `Digit0`–`Digit9`、`F1`–`F12`，
/// 以及快捷键表 `namedKeys` 里列的那些。
pub(crate) fn valid_shortcut(shortcut: &str) -> bool {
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

/// 解析快捷键表。不是 JSON、多了不认识的字段或平台、动作重名、分组不认识、名称空着、
/// 默认键位或系统键写法不对，都返回原因。
fn parse(source: &str) -> Result<Table, String> {
    let file: File =
        serde_json::from_str(source).map_err(|e| format!("不是合格的快捷键表 JSON：{e}"))?;
    let (entries, named, system) = (file.shortcuts, file.named_keys, file.system_shortcuts);
    if entries.is_empty() {
        return Err("快捷键表是空的".into());
    }
    if let Some(bad) = named
        .iter()
        .find(|n| n.is_empty() || !n.chars().all(|c| c.is_ascii_alphanumeric()))
    {
        return Err(format!(
            "namedKeys 里的 {bad:?} 不是 KeyboardEvent.code 写法"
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
    for (platform, listed) in [("mac", &system.mac), ("win", &system.win)] {
        if let Some(bad) = listed.iter().find(|k| !valid_shortcut_with(k, &named)) {
            return Err(format!("systemShortcuts {platform} 里的 {bad} 写法不对"));
        }
    }
    Ok(Table {
        entries,
        named,
        system,
    })
}

#[cfg(test)]
mod tests;
