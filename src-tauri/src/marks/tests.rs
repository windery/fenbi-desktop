use super::*;

const NOW: u64 = 1_800_000_000_000;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;
const ON: Policy = Policy {
    remember: true,
    review: true,
};
const OFF: Policy = Policy {
    remember: false,
    review: true,
};

fn temp_path(name: &str) -> PathBuf {
    store::temp_dir(&format!("marks-{name}")).join("practice-marks.json")
}

fn read(state: &MarksState, practice: &str) -> Vec<Mark> {
    state.read(practice, ON, NOW).1
}

fn generation(state: &MarksState) -> u64 {
    state.read("exercise:any", ON, NOW).0
}

fn url(text: &str) -> tauri::Url {
    tauri::Url::parse(text).unwrap()
}

#[test]
fn practice_comes_from_the_page_address_by_the_same_rule_as_highlight_js() {
    // highlight.test.mjs 用同一份表核对页面侧的 PRACTICE_PATH。
    let cases: Vec<(String, Option<String>)> =
        serde_json::from_str(include_str!("../../../tests/fixtures/practice-urls.json")).unwrap();
    assert!(cases.len() > 10);
    for (address, expected) in cases {
        assert_eq!(
            practice_of(&url(&address)).map(|(practice, _)| practice),
            expected,
            "{address}"
        );
    }
}

#[test]
fn only_the_page_on_a_practice_address_can_read_and_write() {
    let page = "https://spa.fenbi.com/ti/exam/exercise/a";
    assert_eq!(
        caller_practice(CONTENT, Some(url(page)), "exercise:a", true).unwrap(),
        "exercise:a"
    );
    assert!(caller_practice(TOOLBAR, Some(url(page)), "exercise:a", true).is_err());
    for other in [
        "https://spa.fenbi.com/ti/exam/solution/b",
        "https://www.fenbi.com/spa/tiku/guide/catalog",
        "https://x.fenbi.com/ti/exam/exercise/a",
        "https://spa.fenbi.com/ti/memorize/a",
    ] {
        assert_eq!(
            caller_practice(CONTENT, Some(url(other)), "exercise:a", true),
            Err(MOVED.to_string()),
            "{other}"
        );
    }
    assert!(caller_practice(CONTENT, None, "exercise:a", true).is_err());
    // 声明的练习键本身不合法：不当成「换了练习」，直接拒
    for bad in ["", "exercise:", "exercise:a/b", "other:a", "a"] {
        let result = caller_practice(CONTENT, Some(url(page)), bad, true);
        assert!(result.is_err() && result != Err(MOVED.to_string()), "{bad}");
    }
}

#[test]
fn the_solution_page_reads_and_writes_the_same_practice_only_while_review_is_on() {
    // 解析页 /ti/exam/solution/<id> 和练习页 /ti/exam/exercise/<id> 是同一个 id、同一份标记。
    let solution = "https://spa.fenbi.com/ti/exam/solution/A";
    assert_eq!(
        caller_practice(CONTENT, Some(url(solution)), "exercise:A", true).unwrap(),
        "exercise:A"
    );
    assert_eq!(
        caller_practice(CONTENT, Some(url(solution)), "exercise:A", false),
        Err(MOVED.to_string()),
        "「解析页显示标记」关着时解析页碰不到标记"
    );
    assert!(
        caller_practice(
            CONTENT,
            Some(url("https://spa.fenbi.com/ti/exam/exercise/A")),
            "exercise:A",
            false
        )
        .is_ok(),
        "练习页不受这个开关影响"
    );

    let path = temp_path("review");
    let state = MarksState::open(Some(path.clone()), ON);
    let g = generation(&state);
    state
        .write("exercise:A", g, vec![[2, 0, 5, 1]], NOW)
        .unwrap();
    let off = Policy {
        review: false,
        ..ON
    };
    assert_eq!(
        read_for_caller(&state, CONTENT, Some(url(solution)), "exercise:A", ON, NOW),
        Ok((g, "exercise:A".to_string(), vec![[2, 0, 5, 1]])),
        "解析页读回做题时的标记"
    );
    assert_eq!(
        read_for_caller(&state, CONTENT, Some(url(solution)), "exercise:A", off, NOW),
        Err(MOVED.to_string())
    );
    write_for_caller(
        &state,
        CONTENT,
        Some(url(solution)),
        "exercise:A",
        g,
        vec![[2, 0, 5, 1], [3, 1, 4, 0]],
        ON,
        NOW,
        |_| {},
    )
    .unwrap();
    assert_eq!(
        read(&state, "exercise:A"),
        vec![[2, 0, 5, 1], [3, 1, 4, 0]],
        "解析页上接着标的存回同一份练习"
    );
    assert!(
        write_for_caller(
            &state,
            CONTENT,
            Some(url(solution)),
            "exercise:A",
            g,
            vec![],
            off,
            NOW,
            |_| {},
        )
        .is_err()
    );
    assert_eq!(read(&state, "exercise:A").len(), 2);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn reads_and_writes_land_only_on_the_practice_of_the_current_address() {
    let path = temp_path("bound");
    let state = MarksState::open(Some(path.clone()), ON);
    let generation = generation(&state);
    let at_a = caller_practice(
        CONTENT,
        Some(url("https://spa.fenbi.com/ti/exam/exercise/A")),
        "exercise:A",
        true,
    )
    .unwrap();
    state
        .write(&at_a, generation, vec![[0, 1, 2, 0]], NOW)
        .unwrap();
    assert_eq!(read(&state, "exercise:A"), vec![[0, 1, 2, 0]]);
    assert_eq!(read(&state, "exercise:B"), Vec::<Mark>::new());
    assert_eq!(read(&state, "memorize:A"), Vec::<Mark>::new());
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn a_request_sent_from_one_practice_and_delivered_after_an_spa_switch_touches_neither() {
    // 页面在 A 改完标记，站点立刻 SPA 换到 B，A 的读写这时才到 Rust：地址已经是 B。
    let path = temp_path("moved");
    let state = MarksState::open(Some(path.clone()), ON);
    let g = generation(&state);
    state
        .write("exercise:A", g, vec![[0, 1, 2, 0]], NOW)
        .unwrap();
    state
        .write("exercise:B", g, vec![[1, 3, 4, 1]], NOW)
        .unwrap();
    let before = std::fs::read(&path).unwrap();
    let at_a = Some(url("https://spa.fenbi.com/ti/exam/exercise/A"));
    let at_b = Some(url("https://spa.fenbi.com/ti/exam/exercise/B?x=1"));
    let deliver = |at: Option<tauri::Url>, marks: Vec<Mark>| {
        let mut notices = Vec::new();
        let result = write_for_caller(
            &state,
            CONTENT,
            at,
            "exercise:A",
            g,
            marks,
            ON,
            NOW,
            |text| notices.push(text.to_string()),
        );
        (result, notices)
    };

    // 整份替换、空列表（删光）都一样：拒绝、回 moved、不提示用户，两份磁盘快照都不动。
    for marks in [vec![[0, 1, 2, 0], [0, 5, 9, 2]], vec![]] {
        let (result, notices) = deliver(at_b.clone(), marks.clone());
        assert_eq!(result, Err(MOVED.to_string()), "{marks:?}");
        assert!(notices.is_empty());
        assert_eq!(std::fs::read(&path).unwrap(), before, "{marks:?}");
    }
    assert_eq!(read(&state, "exercise:A"), vec![[0, 1, 2, 0]]);
    assert_eq!(read(&state, "exercise:B"), vec![[1, 3, 4, 1]]);

    // 跨练习交付的读：同样拒绝，不会把 B 的存档当成 A 的交给页面。
    assert_eq!(
        read_for_caller(&state, CONTENT, at_b.clone(), "exercise:A", ON, NOW),
        Err(MOVED.to_string())
    );
    // 读回值带上实际读的练习键。
    assert_eq!(
        read_for_caller(&state, CONTENT, at_b, "exercise:B", ON, NOW),
        Ok((g, "exercise:B".to_string(), vec![[1, 3, 4, 1]]))
    );

    // 地址回到 A 后再写（页面回来之后的新改动）：只落在 A。
    let (retry, _) = deliver(at_a, vec![[0, 1, 2, 0], [0, 5, 9, 2]]);
    assert!(retry.is_ok());
    let reopened = MarksState::open(Some(path.clone()), ON);
    assert_eq!(
        read(&reopened, "exercise:A"),
        vec![[0, 1, 2, 0], [0, 5, 9, 2]]
    );
    assert_eq!(read(&reopened, "exercise:B"), vec![[1, 3, 4, 1]]);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn the_marks_capability_is_its_own_file_and_only_for_spa_fenbi_com() {
    use tauri::utils::acl::RemoteUrlPattern;
    let marks: serde_json::Value =
        serde_json::from_str(include_str!("../../capabilities/practice-marks.json")).unwrap();
    assert_eq!(marks["webviews"], serde_json::json!(["main"]));
    assert_eq!(marks["local"], serde_json::json!(false));
    assert_eq!(
        marks["permissions"],
        serde_json::json!(["allow-practice-marks", "allow-practice-page-changed"])
    );
    assert_eq!(
        marks["remote"]["urls"],
        serde_json::json!(["https://spa.fenbi.com"])
    );
    // 用 Tauri 自己的匹配规则核对：做题页能调，其他子域、别的协议调不到。
    let pattern: RemoteUrlPattern = "https://spa.fenbi.com".parse().unwrap();
    assert!(pattern.test(&url("https://spa.fenbi.com/ti/exam/exercise/a?x=1")));
    for other in [
        "https://www.fenbi.com/ti/exam/exercise/a",
        "https://fenbi.com/ti/exam/exercise/a",
        "https://x.spa.fenbi.com/ti/exam/exercise/a",
        "http://spa.fenbi.com/ti/exam/exercise/a",
    ] {
        assert!(!pattern.test(&url(other)), "{other}");
    }
    for (name, text) in [
        (
            "default.json",
            include_str!("../../capabilities/default.json"),
        ),
        (
            "toolbar.json",
            include_str!("../../capabilities/toolbar.json"),
        ),
        (
            "dev/loopback.json",
            include_str!("../../capabilities/dev/loopback.json"),
        ),
    ] {
        assert!(!text.contains("allow-practice-marks"), "{name}");
    }
    let toolbar = include_str!("../../capabilities/toolbar.json");
    assert!(toolbar.contains("allow-clear-practice-marks"));
    assert!(!include_str!("../../capabilities/practice-marks.json").contains("allow-clear"));
    let permissions = include_str!("../../permissions/wrapper-commands.toml");
    assert!(
        permissions.contains(r#"commands.allow = ["read_practice_marks", "write_practice_marks"]"#),
        "粉笔页面只拿到读、写当前练习两条命令"
    );
}

#[test]
fn writes_survive_a_restart_and_practices_stay_apart() {
    let path = temp_path("restart");
    let state = MarksState::open(Some(path.clone()), ON);
    let g = generation(&state);
    state
        .write("exercise:a", g, vec![[0, 2, 7, 1]], NOW)
        .unwrap();
    state
        .write("memorize:a", g, vec![[3, 0, 4, 2]], NOW)
        .unwrap();
    let reopened = MarksState::open(Some(path.clone()), ON);
    assert_eq!(read(&reopened, "exercise:a"), vec![[0, 2, 7, 1]]);
    assert_eq!(
        read(&reopened, "memorize:a"),
        vec![[3, 0, 4, 2]],
        "练习和背题分开存"
    );
    assert_eq!(read(&reopened, "exercise:b"), Vec::<Mark>::new());

    let g = generation(&reopened);
    reopened.write("exercise:a", g, vec![], NOW).unwrap();
    let again = MarksState::open(Some(path.clone()), ON);
    assert_eq!(
        read(&again, "exercise:a"),
        Vec::<Mark>::new(),
        "空列表就删掉这一条"
    );
    assert_eq!(read(&again, "memorize:a"), vec![[3, 0, 4, 2]]);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn bad_writes_are_rejected_and_leave_the_file_alone() {
    let path = temp_path("reject");
    let state = MarksState::open(Some(path.clone()), ON);
    let g = generation(&state);
    state
        .write("exercise:a", g, vec![[0, 1, 2, 0]], NOW)
        .unwrap();
    let before = std::fs::read(&path).unwrap();
    let too_many = vec![[0, 1, 2, 0]; MAX_MARKS_PER_PRACTICE + 1];
    for (marks, error) in [
        (vec![[0, 5, 5, 0]], WriteError::Invalid),
        (vec![[0, 6, 5, 0]], WriteError::Invalid),
        (vec![[0, 1, 2, 3]], WriteError::Invalid),
        (vec![[MAX_QUESTION + 1, 1, 2, 0]], WriteError::Invalid),
        (vec![[0, 1, MAX_OFFSET + 1, 0]], WriteError::Invalid),
        (too_many, WriteError::TooMany),
    ] {
        assert_eq!(
            state.write("exercise:a", g, marks.clone(), NOW),
            Err(error),
            "{:?}",
            marks.first()
        );
    }
    assert_eq!(std::fs::read(&path).unwrap(), before);
    assert_eq!(read(&state, "exercise:a"), vec![[0, 1, 2, 0]]);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

/// 跑一次写入，收集要在工具栏上显示的提示。
fn write_noting(
    state: &MarksState,
    generation: u64,
    marks: Vec<Mark>,
) -> (Result<(), String>, Vec<String>) {
    let mut notices = Vec::new();
    let result = write_reporting(state, "exercise:a", generation, marks, NOW, |text| {
        notices.push(text.to_string())
    });
    (result, notices)
}

#[test]
fn failed_saves_tell_the_user_keep_the_old_file_and_a_retry_lands() {
    // 超限：工具栏提示「太多了」，旧档不动。
    let path = temp_path("fail");
    let state = MarksState::open(Some(path.clone()), ON);
    let g = generation(&state);
    let (ok, notices) = write_noting(&state, g, vec![[0, 1, 2, 0]]);
    assert!(ok.is_ok() && notices.is_empty(), "成功不提示");
    let before = std::fs::read(&path).unwrap();
    let (too_many, notices) =
        write_noting(&state, g, vec![[0, 1, 2, 0]; MAX_MARKS_PER_PRACTICE + 1]);
    assert!(too_many.is_err());
    assert_eq!(notices.len(), 1);
    assert!(
        notices[0].contains("标记没保存上") && notices[0].contains("太多"),
        "{notices:?}"
    );
    assert_eq!(std::fs::read(&path).unwrap(), before);

    // 磁盘写不进去（目标被一个非空目录占住）：提示「写入失败」，内存里还是旧档；挪开后重试成功、落盘一致。
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir_all(path.join("blocker")).unwrap();
    let (io, notices) = write_noting(&state, g, vec![[0, 1, 2, 0], [0, 3, 4, 1]]);
    assert!(io.is_err());
    assert_eq!(notices, vec!["标记没保存上：写入本机文件失败".to_string()]);
    assert_eq!(read(&state, "exercise:a"), vec![[0, 1, 2, 0]]);
    std::fs::remove_dir_all(&path).unwrap();
    let (retry, notices) = write_noting(&state, g, vec![[0, 1, 2, 0], [0, 3, 4, 1]]);
    assert!(retry.is_ok() && notices.is_empty());

    // 代次过时：页面拿到 STALE，不打扰用户。
    let (stale, notices) = write_noting(&state, g + 1, vec![[0, 1, 2, 0]]);
    assert_eq!(stale, Err(STALE.to_string()));
    assert!(notices.is_empty());
    let reopened = MarksState::open(Some(path.clone()), ON);
    assert_eq!(
        read(&reopened, "exercise:a"),
        vec![[0, 1, 2, 0], [0, 3, 4, 1]]
    );

    // 代次过时、页面脚本的错：不打扰用户。
    assert_eq!(WriteError::Stale.notice(), None);
    assert_eq!(WriteError::Invalid.notice(), None);
    assert_eq!(WriteError::Stale.message(), STALE);
    assert!(WriteError::Full.notice().unwrap().contains("清除"));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn a_full_file_rejects_new_practices() {
    let path = temp_path("full");
    let state = MarksState::open(Some(path.clone()), ON);
    let g = generation(&state);
    let big = vec![[999, 999_000, 999_999, 2]; MAX_MARKS_PER_PRACTICE];
    let mut written = 0;
    let rejected =
        (0..1000).find_map(
            |i| match state.write(&format!("exercise:p{i}"), g, big.clone(), NOW) {
                Ok(()) => {
                    written += 1;
                    None
                }
                Err(e) => Some(e),
            },
        );
    assert_eq!(rejected, Some(WriteError::Full), "写满之后要拒绝");
    assert!(written > 0);
    assert!(std::fs::metadata(&path).unwrap().len() as usize <= MAX_FILE_BYTES);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn old_practices_are_kept_at_startup() {
    // 2026-12-02 起标记不自动过期：多久没改过的练习，重启后都还在，文件一个字节不改。
    let path = temp_path("kept");
    let state = MarksState::open(Some(path.clone()), ON);
    let g = generation(&state);
    state
        .write("exercise:old", g, vec![[0, 1, 2, 0]], NOW - 400 * DAY_MS)
        .unwrap();
    state
        .write("exercise:new", g, vec![[0, 1, 2, 0]], NOW)
        .unwrap();
    let before = std::fs::read(&path).unwrap();

    let restarted = MarksState::open(Some(path.clone()), ON);
    assert_eq!(read(&restarted, "exercise:old").len(), 1);
    assert_eq!(read(&restarted, "exercise:new").len(), 1);
    assert_eq!(std::fs::read(&path).unwrap(), before);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn with_remember_off_a_restart_does_not_read_the_file_until_it_is_turned_on() {
    let path = temp_path("remember-off");
    let seed = MarksState::open(Some(path.clone()), ON);
    let g = generation(&seed);
    seed.write("exercise:old", g, vec![[0, 1, 2, 0]], NOW - 90 * DAY_MS)
        .unwrap();
    seed.write("exercise:new", g, vec![[0, 1, 2, 0]], NOW)
        .unwrap();
    let before = std::fs::read(&path).unwrap();

    let state = MarksState::open(Some(path.clone()), OFF);
    assert_eq!(
        std::fs::read(&path).unwrap(),
        before,
        "关着记忆启动：文件不动"
    );
    assert!(
        state.inner.lock().unwrap().book.is_none(),
        "关着记忆启动：不读文件"
    );
    assert_eq!(state.read("exercise:new", OFF, NOW).1, Vec::<Mark>::new());
    assert!(state.inner.lock().unwrap().book.is_none());
    assert_eq!(std::fs::read(&path).unwrap(), before);

    // 运行中重新打开：这时才读，什么都不删。
    state.activate();
    assert_eq!(std::fs::read(&path).unwrap(), before);
    assert_eq!(read(&state, "exercise:old").len(), 1);
    assert_eq!(read(&state, "exercise:new").len(), 1);

    // 关着记忆时「清除全部」照常可用。
    let off_again = MarksState::open(Some(path.clone()), OFF);
    off_again.clear().unwrap();
    assert!(!path.exists());
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn summary_counts_without_touching_the_file() {
    let path = temp_path("summary");
    let state = MarksState::open(Some(path.clone()), ON);
    let current = generation(&state);
    state
        .write("exercise:a", current, vec![[0, 1, 2, 0], [1, 3, 4, 1]], NOW)
        .unwrap();
    state
        .write("exercise:b", current, vec![[0, 1, 2, 0]], NOW)
        .unwrap();
    assert_eq!(state.summary(), (2, 3));

    // 「记住标记」关着启动（没读过文件）：照样数得出来，文件一个字节不改。
    let before = std::fs::read(&path).unwrap();
    let off = MarksState::open(Some(path.clone()), OFF);
    assert_eq!(off.summary(), (2, 3));
    assert_eq!(std::fs::read(&path).unwrap(), before);

    state.clear().unwrap();
    assert_eq!(state.summary(), (0, 0));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn clear_removes_everything_and_rejects_late_writes_from_before() {
    let path = temp_path("clear");
    let state = MarksState::open(Some(path.clone()), ON);
    let old = generation(&state);
    state
        .write("exercise:a", old, vec![[0, 1, 2, 0]], NOW)
        .unwrap();
    let new = state.clear().unwrap();
    assert!(new > old);
    assert!(!path.exists());
    assert!(read(&state, "exercise:a").is_empty());

    // 清除之前发出、清除之后才到的写入：拒绝，磁盘保持清空。
    assert_eq!(
        state.write("exercise:a", old, vec![[0, 1, 2, 0], [0, 5, 6, 1]], NOW),
        Err(WriteError::Stale)
    );
    assert!(!path.exists());
    // 清除之后带新代次的写入：只含新标记。
    state
        .write("exercise:a", new, vec![[0, 7, 9, 2]], NOW)
        .unwrap();
    let reopened = MarksState::open(Some(path.clone()), ON);
    assert_eq!(read(&reopened, "exercise:a"), vec![[0, 7, 9, 2]]);
    state.clear().unwrap();
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn a_corrupt_or_oversized_file_reads_as_empty_and_bad_entries_are_dropped() {
    assert!(parse("not json").is_empty());
    let book = parse(
        r#"{"exercise:a":{"updated":1,"marks":[[0,1,2,0]]},"exercise:b":{"updated":1,"marks":[[0,2,1,0]]},"x":{"updated":1,"marks":[]}}"#,
    );
    assert_eq!(book.keys().collect::<Vec<_>>(), ["exercise:a"]);

    let path = temp_path("oversized");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut text = String::from(r#"{"exercise:a":{"updated":1800000000000,"marks":[[0,1,2,0]]}"#);
    text.push_str(&" ".repeat(MAX_FILE_BYTES));
    text.push('}');
    std::fs::write(&path, &text).unwrap();
    let state = MarksState::open(Some(path.clone()), ON);
    assert!(state.read("exercise:a", ON, NOW).1.is_empty());
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}
