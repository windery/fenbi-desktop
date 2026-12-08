use super::*;
use std::path::Path;

/// 目录下（含子目录）全部 `.js` 文件的内容。读的是源码目录，文件以后在目录里挪来挪去也照样找得到。
fn scripts_under(dir: &Path) -> String {
    let mut all = String::new();
    for entry in std::fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            all += &scripts_under(&path);
        } else if path.extension().is_some_and(|ext| ext == "js") {
            all += &std::fs::read_to_string(&path).unwrap();
        }
    }
    all
}

/// 脚本里真的调用了的 `window.__fenbi*` 函数（名字后面紧跟 `(`）。
fn called(script: &str) -> Vec<&str> {
    script
        .match_indices("window.__fenbi")
        .filter_map(|(at, _)| {
            let rest = &script[at + "window.".len()..];
            let end = rest
                .find(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .unwrap_or(rest.len());
            rest[end..].starts_with('(').then(|| &rest[..end])
        })
        .collect()
}

#[test]
fn every_page_function_rust_calls_is_defined_by_that_page() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let toolbar = scripts_under(&root.join("toolbar"));
    let page = scripts_under(&root.join("page"));
    #[allow(unused_mut)]
    let mut cases = vec![
        ("toolbar/", &toolbar, refresh_toolbar()),
        ("toolbar/", &toolbar, apply_toolbar_state("[]")),
        ("toolbar/", &toolbar, show_hint("marksShown", 0)),
        ("toolbar/", &toolbar, show_error("")),
        ("page/", &page, refresh_login_decision()),
        ("page/", &page, clear_marks(1)),
        ("page/", &page, apply_settings("{}")),
    ];
    #[cfg(debug_assertions)]
    cases.push(("page/", &page, debug_request_logout()));
    for (side, scripts, script) in cases {
        let names = called(&script);
        assert!(!names.is_empty(), "{script}");
        for name in names {
            assert!(
                scripts.contains(&format!("window.{name} = ")),
                "{side} 里没有挂 window.{name}（Rust 会 eval：{script}）"
            );
        }
    }
}

#[test]
fn text_cannot_break_out_of_its_string_literal() {
    assert_eq!(
        show_error("\");alert(1);//"),
        r#"window.__fenbiShowError && window.__fenbiShowError("\");alert(1);//");"#
    );
}
