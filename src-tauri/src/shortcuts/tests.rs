use super::*;

#[test]
fn the_table_in_shortcuts_json_parses_completely() {
    let table = parse(RAW).unwrap_or_else(|e| panic!("{e}"));
    let ids: Vec<&str> = table.entries.iter().map(|e| e.id.as_str()).collect();
    // 工具栏 6 个、划词 5 个、题目 8 个：一个都不能丢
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
    assert_eq!(table.system(true).len(), 12);
    assert_eq!(table.system(false).len(), 14);
    assert!(
        !table.named.iter().any(|n| n == "Escape"),
        "Esc 固定是「退出当前这一层」，不能录"
    );
    let back = &table.entries[0];
    assert_eq!(
        (back.mac.as_str(), back.win.as_str()),
        ("Meta+BracketLeft", "Alt+ArrowLeft")
    );
}

#[test]
fn a_broken_table_is_an_error_not_an_empty_table() {
    let broken = [
        (
            "不是 JSON",
            RAW.replace(r#""id": "back","#, r#"id: "back","#),
        ),
        (
            "默认键写法不对",
            RAW.replace(r#""mac": "Meta+KeyR""#, r#""mac": "Cmd+R""#),
        ),
        (
            "不认识的字段",
            RAW.replace(r#""id": "reload","#, r#""id": "reload", "hint": 1,"#),
        ),
        (
            "动作重名",
            RAW.replace(r#""id": "forward""#, r#""id": "back""#),
        ),
        (
            "分组不认识",
            RAW.replace(
                r#""id": "draft", "group": "question""#,
                r#""id": "draft", "group": "other""#,
            ),
        ),
        ("缺一个平台", RAW.replace(r#", "win": "Ctrl+KeyR""#, "")),
        (
            "系统键写法不对",
            RAW.replace(r#""Meta+KeyA""#, r#""Cmd+A""#),
        ),
        (
            "系统键多了一个平台",
            RAW.replace(
                r#""systemShortcuts": {"#,
                r#""systemShortcuts": { "linux": [],"#,
            ),
        ),
        ("少了一段", RAW.replace(r#""namedKeys""#, r#""unusedKeys""#)),
    ];
    for (what, text) in broken {
        assert_ne!(text, RAW, "{what}：替换没生效，测试本身要改");
        assert!(parse(&text).is_err(), "{what}");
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
