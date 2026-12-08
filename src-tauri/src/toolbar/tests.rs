use super::*;
#[test]
fn local_toolbar_accepts_normalized_index_but_rejects_other_pages() {
    for url in [
        "tauri://localhost",
        "tauri://localhost/",
        "tauri://localhost/index.html",
        "http://tauri.localhost/",
    ] {
        assert!(local_url_allowed(&url.parse().unwrap()), "{url}");
    }
    for url in [
        "https://www.fenbi.com/",
        "tauri://localhost/other.html",
        "https://evil.example/index.html",
    ] {
        assert!(!local_url_allowed(&url.parse().unwrap()), "{url}");
    }
}

#[test]
fn content_and_toolbar_fill_the_window_without_overlap() {
    for total in [0.0, 15.0, 640.0, 880.5] {
        for collapsed in [false, true] {
            let (bar, content) = heights(total, collapsed);
            assert!(bar >= 0.0 && content >= 0.0);
            assert_eq!(bar + content, total);
        }
    }
    assert_eq!(heights(880.0, false), (36.0, 844.0));
    assert_eq!(heights(880.0, true), (24.0, 856.0));
}
#[test]
fn website_cannot_use_toolbar_navigation_commands() {
    assert!(require_toolbar(CONTENT).is_err());
    assert!(require_toolbar("other").is_err());
    assert!(require_toolbar(TOOLBAR).is_ok());
    assert!(action_script("eval", "https://www.fenbi.com").is_err());
}
fn view(collapsed: bool, settings_open: bool) -> View {
    View {
        revision: 0,
        collapsed,
        settings_open,
        practice_page: false,
    }
}
#[test]
fn only_entering_and_leaving_exercise_or_memorize_changes_the_toolbar_revision() {
    let mut view = view(false, false);
    for (url, practice, revision) in [
        ("https://spa.fenbi.com/tiku", false, 0),
        ("https://spa.fenbi.com/ti/exam/exercise/123", true, 1),
        ("https://spa.fenbi.com/ti/memorize/123", true, 1),
        ("https://spa.fenbi.com/ti/exam/solution/123", false, 2),
        ("https://spa.fenbi.com/ti/exam/report/123", false, 2),
        ("https://other.example/ti/exam/exercise/123", false, 2),
    ] {
        let changed = revision != view.revision;
        assert_eq!(
            view.update_practice_page(&url.parse().unwrap()),
            changed,
            "{url}"
        );
        assert_eq!(
            (view.practice_page, view.revision),
            (practice, revision),
            "{url}"
        );
    }
}

#[test]
fn settings_page_gives_the_whole_window_to_the_toolbar_webview() {
    // 关着：和原来一样，上下相接。
    assert_eq!(
        frames(880.0, view(false, false)),
        ((0.0, 36.0), (36.0, 844.0))
    );
    assert_eq!(
        frames(880.0, view(true, false)),
        ((0.0, 24.0), (24.0, 856.0))
    );
    // 开着：工具栏 WebView 占满窗口；粉笔页面在窗口下边缘之外，大小不变。
    let (toolbar, content) = frames(880.0, view(false, true));
    assert_eq!(toolbar, (0.0, 880.0));
    assert!(content.0 >= 880.0, "粉笔页面必须整个在窗口之外");
    assert_eq!(content.1, 844.0, "大小不变，页面才不会重新排版");
}
#[test]
fn toolbar_actions_and_collapse_do_nothing_while_settings_page_is_open() {
    let mut open = view(false, true);
    assert!(!open.actions_enabled());
    assert!(!open.toggle_collapsed());
    assert_eq!(open, view(false, true), "收起被拒绝时状态和序号都不变");
    assert!(view(false, false).actions_enabled());
}
#[test]
fn settings_page_opens_and_closes_and_bumps_the_revision() {
    let mut state = view(false, false);
    assert!(state.toggle_settings());
    assert!(state.settings_open);
    assert_eq!(state.revision, 1);
    assert!(state.toggle_settings());
    assert!(!state.settings_open);
    assert_eq!(state.revision, 2);
    // 收起时也能用快捷键打开；关掉后还是收起的。
    let mut collapsed = view(true, false);
    assert!(collapsed.toggle_settings());
    assert!(collapsed.settings_open && collapsed.collapsed);
    assert!(collapsed.toggle_settings());
    assert!(!collapsed.settings_open && collapsed.collapsed);
    // 收起时开着设置页面，工具栏 WebView 照样撑满窗口。
    assert_eq!(frames(880.0, view(true, true)).0, (0.0, 880.0));
}

#[test]
fn page_hints_only_accept_known_kinds_and_small_numbers() {
    assert!(hint_script("<img onerror=alert(1)>", 0).is_err());
    assert!(hint_script("", 0).is_err());
    let script = hint_script("questionCleared", 5).unwrap();
    assert_eq!(
        script,
        "window.__fenbiShowHint && window.__fenbiShowHint(\"questionCleared\", 5);"
    );
    assert!(
        hint_script("penColor", u32::MAX)
            .unwrap()
            .contains(", 999);")
    );
}

#[test]
fn page_hint_kinds_match_toolbar_texts() {
    let toolbar = include_str!("../../../toolbar/toolbar.js");
    let start = toolbar
        .find("var HINTS = {")
        .expect("toolbar.js 里要有 HINTS 表");
    let end = start
        + toolbar[start..]
            .find("\n  };")
            .expect("HINTS 表要以 `  };` 收尾");
    let block = &toolbar[start..end];
    let kinds: Vec<&str> = block
        .lines()
        .filter_map(|line| line.trim().split_once(':').map(|(k, _)| k.trim()))
        .filter(|k| !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric()))
        .collect();
    assert_eq!(
        kinds, PAGE_HINTS,
        "toolbar.js 的 HINTS 和 PAGE_HINTS 要一一对应、顺序一致"
    );
}
#[test]
fn toolbar_navigation_protects_drafts_and_passes_the_catalog_url_as_data() {
    let target = "https://www.fenbi.com/?q=\"引号\\#目录";
    let scripts: serde_json::Map<_, _> = ["back", "forward", "reload", "catalog"]
        .map(|action| {
            (
                action.to_owned(),
                action_script(action, target).unwrap().into(),
            )
        })
        .into_iter()
        .collect();
    // 执行真正交给 WebView 的脚本，观察导航次数、目标和提示。编辑器只暴露长度。
    let test = r#"
          import assert from 'node:assert/strict';
          import vm from 'node:vm';
          import { bootBlurredNote } from '../tests/support/boot.mjs';
          const [scripts, target] = JSON.parse(process.argv[1]);
          const events = [];
          let now = 0;
          const field = { tagName: 'TEXTAREA', textLength: 1 };
          const rich = { isContentEditable: true, lengths: [0, 5], querySelector: () => null };
          const document = {
            activeElement: field,
            querySelector: () => null,
            createTreeWalker(el) {
              const nodes = el.lengths.map(length => ({ length }));
              return { nextNode() { return this.currentNode = nodes.shift(); } };
            },
          };
          const page = {
            document, NodeFilter: { SHOW_TEXT: 4 }, performance: { now: () => now },
            window: { __TAURI_INTERNALS__: { async invoke(command, args) {
              events.push([command, args.kind, args.value]);
            } } },
            history: { back: () => events.push('back'), forward: () => events.push('forward') },
            location: { href: 'about:blank', reload: () => events.push('reload'), assign: url => events.push(url) },
          };
          const confirm = ['page_hint', 'leaveConfirm', 0];
          function click(action, expected) {
            vm.runInNewContext(scripts[action], page);
            assert.deepEqual(events.splice(0), [expected], action);
          }
          for (const [action, destination] of Object.entries({ back: 'back', forward: 'forward', reload: 'reload', catalog: target })) {
            for (const editor of [field, rich]) {
              document.activeElement = editor;
              click(action, confirm);
              now += 2999;
              click(action, destination);
            }
          }
          click('back', confirm);
          click('reload', confirm);
          click('back', confirm);
          now += 3001;
          click('back', confirm);
          click('back', 'back');
          for (const empty of [{ tagName: 'TEXTAREA', textLength: 0 }, { ...rich, lengths: [] },
                               { tagName: 'INPUT', value: 'single line' }, null]) {
            document.activeElement = empty;
            click('reload', 'reload');
          }
          page.location.href = target;
          vm.runInNewContext(scripts.catalog, page);
          assert.deepEqual(events, []);

          const { env, save } = await bootBlurredNote();
          assert.equal(env.document.activeElement, env.document.body);
          env.evalScript(scripts.reload);
          assert.equal(env.reloads.length, 0, 'Esc 失焦后的第一次刷新只提示');
          assert.deepEqual(env.calls.at(-1), { command: 'page_hint', args: { kind: 'leaveConfirm', value: 0 } });
          env.evalScript(scripts.reload);
          assert.equal(env.reloads.length, 1, '再点同一按钮才离开');
          save.click();
          env.evalScript(scripts.reload);
          assert.equal(env.reloads.length, 2, '站点保存后一次刷新即可离开');
        "#;
    let output = std::process::Command::new("node")
        .arg("--input-type=module")
        .arg("-e")
        .arg(test)
        .arg(serde_json::json!([scripts, target]).to_string())
        .output()
        .expect("运行工具栏脚本测试需要 Node.js");
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
}

/// 已经装了正式版的用户升级后，收起状态还在原来的文件里、还是原来的写法；开发版的写在 `dev/` 下，不碰正式版那份。
#[test]
fn the_collapsed_state_keeps_its_release_file_and_format() {
    let base = crate::store::temp_dir("toolbar-state");
    let release = base.join("toolbar-state");
    let read = |path: &std::path::Path| std::fs::read_to_string(path).unwrap();
    let target = "https://www.fenbi.com/spa/tiku/guide/catalog";
    // 旧版本直接写进应用数据目录的那份
    std::fs::create_dir_all(&base).unwrap();
    std::fs::write(&release, "collapsed").unwrap();

    let state = ToolbarState::open(
        Some(crate::store::path_in(base.clone(), false, STATE_FILE)),
        target,
    );
    assert!(
        state.view.lock().unwrap().collapsed,
        "旧版本存的收起状态照样读回来"
    );
    assert!(state.toggle_collapsed());
    assert_eq!(read(&release), "expanded");
    assert!(state.toggle_collapsed());
    assert_eq!(read(&release), "collapsed");

    state.view.lock().unwrap().settings_open = true;
    assert!(!state.toggle_collapsed(), "设置页面开着时不切");
    assert_eq!(read(&release), "collapsed", "也不写盘");

    let dev = ToolbarState::open(
        Some(crate::store::path_in(base.clone(), true, STATE_FILE)),
        target,
    );
    assert!(!dev.view.lock().unwrap().collapsed, "开发版读不到正式版的");
    assert!(dev.toggle_collapsed());
    assert_eq!(read(&base.join("dev").join("toolbar-state")), "collapsed");
    assert!(dev.toggle_collapsed());
    assert_eq!(read(&base.join("dev").join("toolbar-state")), "expanded");
    assert_eq!(read(&release), "collapsed", "正式版那份没被碰");

    let mut left: Vec<_> = std::fs::read_dir(&base)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    left.sort();
    assert_eq!(left, ["dev", "toolbar-state"], "没有留下临时文件");
    let _ = std::fs::remove_dir_all(base);
}
