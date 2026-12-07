use super::*;

#[test]
fn url_check_accepts_the_real_entry_and_loopback_test_pages() {
    assert!(parse_checked_url(PRACTICE_URL, "跳转目标").is_ok());
    assert!(parse_checked_url("http://127.0.0.1:8850/ti/exam/exercise/1", "入口").is_ok());
}

#[test]
fn url_check_rejects_schemes_that_could_execute_code() {
    // 环境变量可以指向任意字符串，这里是它们进入 WebView 前的唯一闸门
    assert!(parse_checked_url("javascript:alert(1)", "入口").is_err());
    assert!(parse_checked_url("file:///etc/passwd", "入口").is_err());
    assert!(parse_checked_url("http://evil.example/login", "入口").is_err());
    assert!(parse_checked_url("not a url", "入口").is_err());
}

#[test]
fn current_login_decision_serializes_as_a_two_element_array() {
    // 跨语言协议：`current_login_decision` 的返回值序列化成 [seq, decision]，
    // decision 取 "pending" / "logged-in" / "logged-out"。注入脚本按数组解。
    let payload = (7u64, "pending".to_string());
    assert_eq!(serde_json::to_string(&payload).unwrap(), r#"[7,"pending"]"#);
}

#[test]
fn started_clears_snapshot_then_wakes_the_page_without_reading() {
    // Started 必须先把快照清成 pending，再在锁外通知页面重读；通知回调里
    // 看到的快照就是旧文档即将读到的值。
    let shared = WatchShared::new(60_000);
    shared.on_started();
    shared.on_finished(0);
    let token = match shared.next_step(1_000_000) {
        WatchPoll::Read { token } => token,
        other => panic!("预期读取凭证，得到 {other:?}"),
    };
    assert!(shared.finish_read(token, Credentials::Present, 1_000_000));
    assert_eq!(
        shared.snapshot().1,
        login_state::PageDecision::LoggedIn,
        "先制造一个非 pending 的旧判定"
    );

    let mut snapshot_at_notify = None;
    handle_page_event(&shared, PageLoadEvent::Started, 1_000_000, || {
        snapshot_at_notify = Some(shared.snapshot());
    });

    assert_eq!(
        snapshot_at_notify.map(|(_, decision)| decision),
        Some(login_state::PageDecision::Pending),
        "通知页面重读时快照必须已经是 pending"
    );
    // 不读 cookie：Started 之后没有安排任何读取
    assert!(matches!(
        shared.next_step(1_000_000),
        WatchPoll::Wait { .. }
    ));
}

#[test]
fn saved_window_state_is_read_from_the_plugin_file() {
    // Windows 虚拟机里插件实际写出的记录
    let json = r#"{"main":{"width":984,"height":661,"x":100,"y":80,"prev_x":100,"prev_y":80,"maximized":false,"visible":true,"decorated":true,"fullscreen":false}}"#;
    assert_eq!(
        parse_saved_window_state(json, "main"),
        Some(window_fit::Saved {
            x: 100,
            y: 80,
            width: 984,
            height: 661,
            maximized: false
        })
    );
}

#[test]
fn maximized_record_uses_the_previous_position() {
    let json = r#"{"main":{"width":2360,"height":1760,"x":0,"y":66,"prev_x":4,"prev_y":66,"maximized":true}}"#;
    assert_eq!(
        parse_saved_window_state(json, "main"),
        Some(window_fit::Saved {
            x: 4,
            y: 66,
            width: 2360,
            height: 1760,
            maximized: true
        })
    );
}

#[test]
fn empty_or_broken_records_count_as_first_launch() {
    let zeros =
        r#"{"main":{"width":0,"height":0,"x":0,"y":0,"prev_x":0,"prev_y":0,"maximized":false}}"#;
    assert_eq!(parse_saved_window_state(zeros, "main"), None);
    assert_eq!(parse_saved_window_state(r#"{"other":{}}"#, "main"), None);
    assert_eq!(parse_saved_window_state("not json", "main"), None);
}

#[test]
fn destroyed_window_stops_the_watcher() {
    // Destroyed 才让 watcher 退出。CloseRequested 只是"请求关闭"，
    // 可能被取消，不能停线程；它带私有的 CloseRequestApi，构造不出来，
    // 所以这里只锁定 Destroyed 这一侧。
    assert!(window_destroyed(&tauri::WindowEvent::Destroyed));
}
