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
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../tests/fixtures/default-settings.json"
    ))
    .unwrap();
    assert_eq!(serde_json::to_value(Settings::default()).unwrap(), fixture);
    assert!(Settings::default().validate().is_ok());
}

#[test]
fn rules_match_the_fixture_the_js_tests_use() {
    // JS 测试用 tests/fixtures/settings-rules.json 当作 feature_settings 发来的取值规则。两边必须一致。
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../tests/fixtures/settings-rules.json")).unwrap();
    assert_eq!(rules(), fixture);
}

#[test]
fn every_value_the_rules_offer_can_be_saved_and_nothing_outside_them() {
    // 设置页面只摆取值规则里的选项、只在它给的范围里取值：这些都得存得下（读回来一样），规则外的都得被拒、文件不动。
    let rules = rules();
    let (state, dir) = saving_in("settings-rules");
    let path = dir.join("feature-settings.json");
    let accepts = |next: Settings, what: &str| {
        assert_eq!(state.save(next.clone()), Ok(next.clone()), "{what}");
        assert_eq!(Settings::load(&path), next, "{what}：写进了文件");
    };
    let rejects = |next: Settings, what: &str| {
        let before = std::fs::read(&path).unwrap();
        assert!(state.save(next).is_err(), "{what}");
        assert_eq!(
            std::fs::read(&path).unwrap(),
            before,
            "{what}：被拒的不写盘"
        );
    };

    // (规则里的路径, 把设置里同名字段改成某个值, 规则外的几个值)
    type SetChoice = fn(&mut Settings, &str);
    let choices: [(&str, SetChoice, [&str; 3]); 3] = [
        (
            "/highlight/mode",
            |s, v| s.highlight.mode = v.into(),
            ["hover", "", "Release"],
        ),
        (
            "/solution/expand",
            |s, v| s.solution.expand = v.into(),
            ["half", "", "Expand"],
        ),
        (
            "/shortcuts/locate",
            |s, v| s.shortcuts.locate = v.into(),
            ["hover", "", "Mouse"],
        ),
    ];
    for (at, set, outside) in choices {
        for value in rules.pointer(at).unwrap().as_array().unwrap() {
            let value = value.as_str().unwrap();
            accepts(changed(|s| set(s, value)), &format!("{at} = {value}"));
        }
        for value in outside {
            rejects(changed(|s| set(s, value)), &format!("{at} = {value:?}"));
        }
    }

    let range = &rules["split"]["leftPercent"];
    let (min, max) = (
        range["min"].as_u64().unwrap() as u32,
        range["max"].as_u64().unwrap() as u32,
    );
    for percent in [min, (min + max) / 2, max] {
        accepts(
            changed(|s| s.split.left_percent = percent),
            &format!("左栏 {percent}%"),
        );
    }
    for percent in [0, min - 1, max + 1, 100] {
        rejects(
            changed(|s| s.split.left_percent = percent),
            &format!("左栏 {percent}%"),
        );
    }

    let colors = &rules["highlight"]["colors"];
    let count = colors["count"].as_u64().unwrap() as usize;
    let prefix = colors["prefix"].as_str().unwrap();
    let digits = colors["digits"].as_str().unwrap();
    let digit_count = colors["digitCount"].as_u64().unwrap() as usize;
    let palette = |color: &str, n: usize| changed(|s| s.highlight.colors = vec![color.into(); n]);
    // 规定的每个字符都用上一次
    for c in digits.chars() {
        let color = format!("{prefix}{}", c.to_string().repeat(digit_count));
        accepts(palette(&color, count), &color);
    }
    rejects(palette("#ffd8a8", count - 1), "少一种颜色");
    rejects(palette("#ffd8a8", count + 1), "多一种颜色");
    for color in [
        "#FFD8A8",
        "#gggggg",
        "ffd8a8",
        "#ffd8a",
        "#ffd8a80",
        "＃ffd8a8",
    ] {
        rejects(palette(color, count), color);
    }
    let _ = std::fs::remove_dir_all(dir);
}

/// 设置页面改了一项后 Rust 做的事（`save_feature_settings` 去掉 WebView 那层）：存进临时目录里的这一份设置。
fn saving_in(name: &str) -> (SettingsState, PathBuf) {
    let dir = store::temp_dir(name);
    let state = SettingsState {
        current: Mutex::new(Settings::default()),
        path: Some(dir.join("feature-settings.json")),
    };
    (state, dir)
}

fn changed(change: impl Fn(&mut Settings)) -> Settings {
    let mut settings = Settings::default();
    change(&mut settings);
    settings
}

#[test]
fn a_rejected_save_names_things_the_way_the_settings_page_does() {
    // 拒绝的原文原样显示在设置页面上（feature-settings.js 的 rejected），设置项和选项照界面上写的字叫。
    let (state, dir) = saving_in("settings-wording");
    let cases = [
        (
            changed(|s| s.highlight.mode = "hover".into()),
            "「标记方式」只能选「松手就标」或「按键标」",
        ),
        (
            changed(|s| s.highlight.colors[0] = "#FFD8A8".into()),
            "「标记配色」要有 3 种颜色，每种写成小写的 #rrggbb",
        ),
        (
            changed(|s| s.split.left_percent = 80),
            "「左栏宽度」要在 30%–70% 之间",
        ),
        (
            changed(|s| s.solution.expand = "half".into()),
            "「解析展开方式」只能选「跟随粉笔」「全部展开」或「全部折叠」",
        ),
        (
            changed(|s| s.shortcuts.locate = "hover".into()),
            "「快捷键作用于」只能选「鼠标指着的题」或「当前题」",
        ),
        (
            changed(|s| set_key(s, "collect", "Space", "KeyS")),
            "「收藏」的快捷键不能用这个键，请换一个",
        ),
        (
            changed(|s| set_key(s, "draft", "Meta+KeyV", "KeyD")),
            "「草稿」不能用系统快捷键，请换一个",
        ),
        (
            changed(|s| set_key(s, "collect", "Meta+KeyR", "KeyS")),
            "「刷新」和「收藏」的快捷键重复了",
        ),
    ];
    for (bad, said) in cases {
        assert_eq!(state.save(bad), Err(said.to_string()));
    }
    assert!(
        !dir.join("feature-settings.json").exists(),
        "被拒的一份都没写盘"
    );
    assert_eq!(state.current(), Settings::default());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn the_wp84_defaults_are_split_off_at_64_percent_and_marks_kept_forever() {
    let d = Settings::default();
    assert!(!d.split.enabled, "分栏默认关闭");
    assert_eq!(d.split.left_percent, 64);
    assert!(d.highlight.remember, "标记默认保存（永久，不自动过期）");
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
    let disk: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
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
    let disk: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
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
fn retention_days_are_gone_and_old_files_keep_the_rest() {
    // 2026-12-02 起「保存」只有开和关：旧文件里的保存天数（7 / 30 / 90，以及以前就不合法的 14）不认，
    // 等于永久，下次写盘时消失；有没有版本号都一样，别的设置照旧，不整份回落。
    let dir = store::temp_dir("settings-retention-gone");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("feature-settings.json");
    for days in [7, 30, 90, 0, 14] {
        for version in [serde_json::Value::Null, 1.into()] {
            let mut old = serde_json::json!({
                "highlight": { "retentionDays": days, "review": false, "remember": true },
                "split": { "enabled": true, "leftPercent": 50 }
            });
            if !version.is_null() {
                old["version"] = version;
            }
            std::fs::write(&path, old.to_string()).unwrap();
            let loaded = Settings::load(&path);
            assert!(!loaded.highlight.review, "{days} 天：别的设置照旧");
            assert!(loaded.highlight.remember);
            assert_eq!(loaded.split.left_percent, 50);
            write_atomically(&path, &loaded).unwrap();
            let disk: serde_json::Value =
                serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
            assert!(
                disk["highlight"].get("retentionDays").is_none(),
                "{days} 天：写盘后消失"
            );
            assert_eq!(Settings::load(&path), loaded);
        }
    }
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn split_min_width_is_gone_and_old_files_keep_the_rest() {
    // 2026-12-02 起分栏门槛固定 1280：旧文件里的「窗口多宽时分栏」（旧默认 1400、调低的 960、以前就不合法的 100）
    // 不认，下次写盘时消失；分栏开关和左栏宽度照旧，不整份回落。
    let dir = store::temp_dir("settings-min-width-gone");
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("feature-settings.json");
    for width in [1400, 960, 100] {
        let old = serde_json::json!({
            "version": 1,
            "split": { "enabled": true, "leftPercent": 55, "minWidth": width }
        });
        std::fs::write(&path, old.to_string()).unwrap();
        let loaded = Settings::load(&path);
        assert!(loaded.split.enabled, "{width}：分栏开关照旧");
        assert_eq!(loaded.split.left_percent, 55);
        write_atomically(&path, &loaded).unwrap();
        let disk: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        assert!(
            disk["split"].get("minWidth").is_none(),
            "{width}：写盘后消失"
        );
        assert_eq!(Settings::load(&path), loaded);
    }
    let _ = std::fs::remove_dir_all(dir);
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

/// WP-86 #1：第二版真实格式的文件（`to_vec_pretty` 写出来的，划词三个键在 highlight 里）。
const V2_CUSTOM: &str = include_str!("../../../tests/fixtures/v2-settings-custom-keys.json");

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
    assert!(settings.split.enabled);
    assert_eq!(settings.split.left_percent, 55);
    assert!(settings.validate().is_ok());
    // JS 测试（question-actions / highlight）拿这份迁移结果当 Rust 推来的设置，断言按 S 不收藏、是显示 / 隐藏
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../tests/fixtures/v2-settings-migrated.json"
    ))
    .unwrap();
    assert_eq!(serde_json::to_value(&settings).unwrap(), fixture);
    // 读的时候不改文件；存一次就是第三版格式，读回来一样，旧字段不再出现
    assert_eq!(std::fs::read_to_string(&path).unwrap(), V2_CUSTOM);
    write_atomically(&path, &settings).unwrap();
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
    let plain =
        Settings::parse(r#"{"highlight":{"toggleKey":"KeyV","colorKey":"KeyC","markKey":"KeyH"}}"#);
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
    old["shortcuts"]["question"] = false.into();
    old["shortcuts"]["blockBrowserKeys"] = false.into();
    std::fs::write(&path, old.to_string()).unwrap();
    let loaded = Settings::load(&path);
    assert!(!loaded.shortcuts.question);
    write_atomically(&path, &loaded).unwrap();
    let disk: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    assert!(disk["shortcuts"].get("blockBrowserKeys").is_none());
    assert_eq!(Settings::load(&path), loaded);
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
        r##"{"version":"1","split":{"leftPercent":40}}"##,
        r##"{"split":{"leftPercent":80}}"##,
        r##"{"split":{"leftPercent":40},"highlight":{"mode":"hover"}}"##,
        r##"{"split":{"leftPercent":40},"highlight":{"colors":["#fff","#000000","#111111"]}}"##,
        r##"{"split":{"leftPercent":40},"highlight":{"colors":["#ffffff"]}}"##,
        r##"{"split":{"leftPercent":40},"highlight":{"colors":["#FFFFFF","#000000","#111111"]}}"##,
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
fn the_page_script_carries_settings_as_data() {
    let script = apply_script(&Settings::default());
    assert!(script.starts_with("if (window.__fenbiApplySettings) window.__fenbiApplySettings({"));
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
        include_str!("../../capabilities/default.json"),
        include_str!("../../capabilities/dev/loopback.json"),
    ];
    let toolbar = include_str!("../../capabilities/toolbar.json");
    for permission in ["allow-feature-settings", "allow-save-feature-settings"] {
        assert!(toolbar.contains(permission), "{permission}");
        assert!(
            website.iter().all(|c| !c.contains(permission)),
            "{permission}"
        );
    }
    assert!(require_toolbar(CONTENT).is_err());
}
