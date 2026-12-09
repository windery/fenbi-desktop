use std::path::{Path, PathBuf};

fn main() {
    page_scripts();

    // ── 授权按构建模式分开 ─────────────────────────────────────────────
    //
    // `capabilities/*.json` 是 release 也带的授权；`capabilities/dev/` 里的回环地址
    // （对着本地假站点验证用）和诊断命令只在 debug 构建编进去。tauri-build 默认
    // 递归读整个 capabilities/ 目录，所以 release 要显式收窄到顶层。
    println!("cargo:rerun-if-changed=capabilities");
    let profile = std::env::var("PROFILE").unwrap_or_default();
    let capabilities = if profile == "release" {
        "./capabilities/*"
    } else {
        "./capabilities/**/*"
    };

    tauri_build::try_build(
        tauri_build::Attributes::new()
            .capabilities_path_pattern(capabilities)
            .app_manifest(tauri_build::AppManifest::new().commands(&[
                "current_login_decision",
                "debug_request_logout",
                "toolbar_action",
                "toolbar_state",
                "toggle_toolbar",
                "toggle_settings",
                "page_hint",
                "practice_page_changed",
                "settings_info",
                "feature_settings",
                "save_feature_settings",
                "read_practice_marks",
                "write_practice_marks",
                "clear_practice_marks",
                "marks_summary",
                "check_update",
                "mark_update_seen",
                "open_release_page",
                "open_repo_page",
                "open_feedback_page",
            ])),
    )
    .expect("生成 Tauri 权限失败")
}

/// ── 页面脚本包 ─────────────────────────────────────────────────────
///
/// 注入粉笔页面的脚本只有一份清单：仓库顶层的 `page/manifest.json`（顺序、仅 debug 构建的脚本、占位符）。
/// 这里读它，生成 `OUT_DIR/page_scripts.rs`，由 `src/page_bundle.rs` 用 `include!` 拿进去：
/// 每个脚本一项，带源文件的绝对路径（debug 构建运行时从这里读，改脚本重开应用就生效）
/// 和 `include_str!` 编进二进制的内容（release 用它，产物自包含）。
/// 测试用的 `scripts/page-bundle.mjs` 读的是同一份清单。
fn page_scripts() {
    let src_tauri =
        PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR 未设置"));
    let page_dir = src_tauri.join("..").join("page");
    let manifest_path = page_dir.join("manifest.json");
    println!("cargo:rerun-if-changed={}", manifest_path.display());
    let text = std::fs::read_to_string(&manifest_path)
        .unwrap_or_else(|e| panic!("读不到 {}：{e}", manifest_path.display()));
    let manifest: serde_json::Value = serde_json::from_str(&text)
        .unwrap_or_else(|e| panic!("page/manifest.json 不是合法 JSON：{e}"));

    let mut scripts = String::new();
    for entry in manifest["scripts"]
        .as_array()
        .expect("page/manifest.json 缺 scripts 数组")
    {
        let file = entry["file"]
            .as_str()
            .expect("page/manifest.json 的每一项都要有 file");
        let debug_build_only = entry["debugBuildOnly"].as_bool().unwrap_or(false);
        let path = page_dir.join(file);
        assert!(
            path.is_file(),
            "page/manifest.json 列的 {file} 不存在：{}",
            path.display()
        );
        println!("cargo:rerun-if-changed={}", path.display());
        let name = Path::new(file)
            .file_name()
            .and_then(|n| n.to_str())
            .expect("文件名不是 UTF-8");
        let literal = format!("{:?}", path.display().to_string());
        scripts.push_str(&format!(
            "    PageScript {{ name: {name:?}, path: {literal}, embedded: include_str!({literal}), debug_build_only: {debug_build_only} }},\n"
        ));
    }
    let placeholders = manifest["placeholders"]
        .as_object()
        .expect("page/manifest.json 缺 placeholders 对象")
        .keys()
        .map(|key| format!("{key:?}"))
        .collect::<Vec<_>>()
        .join(", ");

    let generated = format!(
        "// 由 build.rs 按 page/manifest.json 生成，不要手改。\n\
         pub(crate) const SCRIPTS: &[PageScript] = &[\n{scripts}];\n\
         #[cfg(test)]\n\
         pub(crate) const PLACEHOLDERS: &[&str] = &[{placeholders}];\n"
    );
    let out =
        PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR 未设置")).join("page_scripts.rs");
    std::fs::write(&out, generated).unwrap_or_else(|e| panic!("写不了 {}：{e}", out.display()));
}
