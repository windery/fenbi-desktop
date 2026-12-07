use super::*;

const FILL: Fill = Fill {
    settings: r#"{"highlight":{"enabled":true}}"#,
    target: r#""https://www.fenbi.com/spa/tiku/guide/catalog""#,
    debug: false,
};

fn embedded(script: &PageScript) -> String {
    script.embedded.to_string()
}

#[test]
fn release_bundle_follows_the_manifest_order_and_leaves_out_debug_only_scripts() {
    let marker = |script: &PageScript| format!("<{}>", script.name);
    let in_order = |debug_build: bool| {
        SCRIPTS
            .iter()
            .filter(|s| debug_build || !s.debug_build_only)
            .map(marker)
            .collect::<Vec<_>>()
            .join("\n")
    };
    assert_eq!(assemble_with(&FILL, false, marker), in_order(false));
    assert_eq!(assemble_with(&FILL, true, marker), in_order(true));
    assert!(
        SCRIPTS.iter().any(|s| s.debug_build_only),
        "清单里应有只在 debug 构建拼的诊断片段"
    );
    assert!(
        !assemble_with(&FILL, false, marker).contains("<init-debug.js>"),
        "release 不拼诊断片段"
    );
}

#[test]
fn every_placeholder_in_the_manifest_is_filled() {
    let mut filled: Vec<&str> = values(&FILL).iter().map(|(key, _)| *key).collect();
    let mut listed = PLACEHOLDERS.to_vec();
    filled.sort_unstable();
    listed.sort_unstable();
    assert_eq!(
        filled, listed,
        "page/manifest.json 的占位符和 values() 要一一对应"
    );

    for debug_build in [false, true] {
        let script = assemble_with(&FILL, debug_build, embedded);
        for key in PLACEHOLDERS {
            assert!(!script.contains(key), "拼好的脚本里还留着 {key}");
        }
    }
}

#[test]
fn placeholders_take_the_values_as_bare_literals() {
    // 占位符在脚本里不带引号：跳转目标由调用方用 serde_json 序列化成带引号的字面量，
    // 设置是 JSON 对象，开关是 true / false。脚本里的写法和这里的填法要一起改。
    let script = assemble_with(&FILL, false, embedded);
    assert!(script.contains(r#"var TARGET_URL = "https://www.fenbi.com/spa/tiku/guide/catalog";"#));
    assert!(script.contains("var DEBUG = false;"));
    assert!(
        script.contains(&format!("var TABLE = {};", crate::shortcuts::RAW)),
        "粉笔页面拿到的快捷键表就是 Rust 校验用的那一份"
    );
    assert!(script.contains(r#"var current = {"highlight":{"enabled":true}};"#));
}

#[test]
fn settings_are_filled_last_so_their_text_is_not_rescanned() {
    // 设置是用户数据：里面就算出现占位符的字样，也不能被当成占位符再替换一遍。
    let fill = Fill {
        settings: r#"{"note":"__DEBUG__ __TARGET_URL__"}"#,
        ..FILL
    };
    let script = assemble_with(&fill, false, embedded);
    assert!(script.contains(r#"var current = {"note":"__DEBUG__ __TARGET_URL__"};"#));
}
