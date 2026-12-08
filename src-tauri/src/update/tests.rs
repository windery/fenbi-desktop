use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;

pub(crate) fn v(text: &str) -> Version {
    Version::parse(text).unwrap()
}

/// 本机假发布页：对第一个请求回 `response`；`None` 表示收下请求但一直不回。
pub(crate) fn fake_release_page(response: Option<&'static str>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/releases/latest", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let _ = stream.read(&mut [0u8; 2048]);
        match response {
            Some(text) => {
                let _ = stream.write_all(text.as_bytes());
            }
            None => std::thread::sleep(Duration::from_secs(5)),
        }
    });
    url
}

#[test]
fn reads_the_version_from_the_redirect_target() {
    assert_eq!(
        version_from_location("https://github.com/windery/fenbi-desktop/releases/tag/v0.1.4"),
        Some(v("0.1.4"))
    );
    assert_eq!(
        version_from_location("/windery/fenbi-desktop/releases/tag/1.2.3"),
        Some(v("1.2.3"))
    );
}

#[test]
fn an_unreadable_redirect_target_is_not_a_version() {
    for location in [
        "https://github.com/windery/fenbi-desktop/releases",
        "https://github.com/windery/fenbi-desktop/releases/tag/nightly",
        "https://github.com/login",
        "",
    ] {
        assert_eq!(version_from_location(location), None, "{location}");
    }
}

#[test]
fn only_a_version_above_the_running_one_counts_as_an_update() {
    for (latest, expected) in [
        ("0.1.4", true),
        ("0.2.0", true),
        ("0.1.3", false),
        ("0.1.2", false),
        ("0.1.3-beta.1", false),
    ] {
        let state = UpdateState::default();
        assert_eq!(state.record(&v("0.1.3"), v(latest)), expected, "{latest}");
        assert_eq!(state.has_unseen_update(), expected, "{latest}");
    }
}

#[test]
fn nothing_is_an_update_before_a_check_finishes() {
    assert!(!UpdateState::default().has_unseen_update());
}

fn temp_seen_path(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("fenbi-seen-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    dir.join("seen-version")
}

#[test]
fn the_dot_goes_once_the_new_version_is_seen_and_returns_for_a_higher_one() {
    let state = UpdateState::default();
    state.record(&v("0.1.3"), v("0.1.4"));
    assert!(state.has_unseen_update());

    state.mark_seen();
    assert!(!state.has_unseen_update(), "看过就不再亮");
    assert_eq!(
        state.newer_version(),
        Some("0.1.4".to_string()),
        "设置页面里仍然显示这个新版"
    );

    state.record(&v("0.1.3"), v("0.1.4"));
    assert!(!state.has_unseen_update(), "再查到同一版不亮");

    state.record(&v("0.1.3"), v("0.1.5"));
    assert!(state.has_unseen_update(), "出了更高的版本再亮");
}

#[test]
fn seeing_nothing_remembers_nothing() {
    let path = temp_seen_path("nothing");
    let state = UpdateState::load(Some(path.clone()));
    state.mark_seen();
    assert!(!path.exists(), "没有新版时不写文件");
}

#[test]
fn the_seen_version_survives_a_restart() {
    let path = temp_seen_path("restart");
    let first = UpdateState::load(Some(path.clone()));
    first.record(&v("0.1.3"), v("0.1.4"));
    first.mark_seen();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "0.1.4");

    let second = UpdateState::load(Some(path.clone()));
    second.record(&v("0.1.3"), v("0.1.4"));
    assert!(!second.has_unseen_update(), "重启后查到同一版不亮");
    second.record(&v("0.1.3"), v("0.1.5"));
    assert!(second.has_unseen_update(), "重启后查到更高的版本再亮");

    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn the_seen_version_never_goes_down() {
    let path = temp_seen_path("down");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, "0.2.0\n").unwrap();
    let state = UpdateState::load(Some(path.clone()));
    state.record(&v("0.1.3"), v("0.1.4"));
    assert!(!state.has_unseen_update());
    state.mark_seen();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "0.2.0\n");

    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn an_unreadable_seen_file_counts_as_nothing_seen() {
    let path = temp_seen_path("broken");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, "不是版本号").unwrap();
    let state = UpdateState::load(Some(path.clone()));
    state.record(&v("0.1.3"), v("0.1.4"));
    assert!(state.has_unseen_update());

    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn a_redirecting_release_page_yields_its_version() {
    let url = fake_release_page(Some(
        "HTTP/1.1 302 Found\r\nLocation: https://github.com/windery/fenbi-desktop/releases/tag/v9.9.9\r\nContent-Length: 0\r\n\r\n",
    ));
    assert_eq!(
        fetch_latest(&url, "fenbi-desktop/test", None, Duration::from_secs(2)),
        Ok(v("9.9.9"))
    );
}

#[test]
fn a_manual_check_reports_and_remembers_only_a_newer_version() {
    const NEWER: &str = "HTTP/1.1 302 Found\r\nLocation: /windery/fenbi-desktop/releases/tag/v0.1.4\r\nContent-Length: 0\r\n\r\n";
    const SAME: &str = "HTTP/1.1 302 Found\r\nLocation: /windery/fenbi-desktop/releases/tag/v0.1.3\r\nContent-Length: 0\r\n\r\n";
    let timeout = Duration::from_secs(2);

    let state = UpdateState::default();
    let found = check_now(
        &state,
        &v("0.1.3"),
        &fake_release_page(Some(NEWER)),
        None,
        timeout,
    );
    assert_eq!(found, Ok(Some("0.1.4".to_string())));
    assert_eq!(state.newer_version(), Some("0.1.4".to_string()));

    let state = UpdateState::default();
    let found = check_now(
        &state,
        &v("0.1.3"),
        &fake_release_page(Some(SAME)),
        None,
        timeout,
    );
    assert_eq!(found, Ok(None));
    assert_eq!(state.newer_version(), None);
}

/// 三个设置页面命令只授权给工具栏页面；粉笔页面拿到的授权里一个都没有。
#[test]
fn the_website_is_granted_none_of_the_settings_commands() {
    let website = [
        include_str!("../../capabilities/default.json"),
        include_str!("../../capabilities/dev/loopback.json"),
    ];
    let toolbar = include_str!("../../capabilities/toolbar.json");
    for permission in [
        "allow-settings-info",
        "allow-check-update",
        "allow-open-release-page",
    ] {
        assert!(toolbar.contains(permission), "{permission}");
        assert!(
            website.iter().all(|c| !c.contains(permission)),
            "{permission}"
        );
    }
    assert!(require_toolbar(crate::toolbar::CONTENT).is_err());
}

#[test]
fn a_failed_manual_check_is_an_error_and_keeps_what_was_known() {
    let state = UpdateState::default();
    state.record(&v("0.1.3"), v("0.1.4"));
    let url = fake_release_page(Some("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"));
    assert!(check_now(&state, &v("0.1.3"), &url, None, Duration::from_secs(2)).is_err());
    assert_eq!(state.newer_version(), Some("0.1.4".to_string()));
}

#[test]
fn a_page_that_does_not_redirect_is_a_failed_check() {
    let url = fake_release_page(Some("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"));
    assert!(fetch_latest(&url, "fenbi-desktop/test", None, Duration::from_secs(2)).is_err());
}

#[test]
fn a_silent_server_fails_the_check_at_the_timeout() {
    let url = fake_release_page(None);
    let started = std::time::Instant::now();
    assert!(fetch_latest(&url, "fenbi-desktop/test", None, Duration::from_millis(300)).is_err());
    assert!(started.elapsed() < Duration::from_secs(3));
}

/// 读到一个请求头结束（空行）为止。请求可能分几次写过来。
fn read_head(stream: &mut std::net::TcpStream) -> String {
    let mut head = Vec::new();
    let mut byte = [0u8; 1];
    while !head.ends_with(b"\r\n\r\n") && stream.read(&mut byte).is_ok_and(|n| n == 1) {
        head.push(byte[0]);
    }
    String::from_utf8_lossy(&head).into_owned()
}

/// 本机假代理：收下 CONNECT 请求、答应建隧道，再在隧道里回 `response`。
/// 返回监听端口，和一个能取到它收到的 CONNECT 请求行的接收端；没人连它就什么都收不到。
pub(crate) fn fake_connect_proxy(
    response: &'static str,
) -> (u16, std::sync::mpsc::Receiver<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let connect = read_head(&mut stream);
        let _ = sender.send(connect.lines().next().unwrap_or_default().to_string());
        let _ = stream.write_all(b"HTTP/1.1 200 Connection established\r\n\r\n");
        read_head(&mut stream);
        let _ = stream.write_all(response.as_bytes());
    });
    (port, receiver)
}

pub(crate) const REDIRECT_TO_9_9_9: &str = "HTTP/1.1 302 Found\r\nLocation: /windery/fenbi-desktop/releases/tag/v9.9.9\r\nContent-Length: 0\r\n\r\n";

#[test]
fn a_check_goes_through_the_proxy_it_is_given() {
    let (port, connects) = fake_connect_proxy(REDIRECT_TO_9_9_9);
    let found = fetch_latest(
        "http://releases.invalid/windery/fenbi-desktop/releases/latest",
        "fenbi-desktop/test",
        Some(ureq::Proxy::new(&format!("http://127.0.0.1:{port}")).unwrap()),
        Duration::from_secs(2),
    );
    assert_eq!(found, Ok(v("9.9.9")));
    assert_eq!(
        connects.recv_timeout(Duration::from_secs(1)).unwrap(),
        "CONNECT releases.invalid:80 HTTP/1.1"
    );
}

/// 已经装了正式版的用户升级后，已看过的版本号还在原来的文件里、还是一行版本号；开发版的写在 `dev/` 下，不碰正式版那份。
#[test]
fn the_seen_version_keeps_its_release_file_and_format() {
    let base = crate::store::temp_dir("seen-version");
    let release = base.join("seen-version");
    let read = |path: &std::path::Path| std::fs::read_to_string(path).unwrap();
    // 旧版本直接写进应用数据目录的那份
    std::fs::create_dir_all(&base).unwrap();
    std::fs::write(&release, "0.1.4").unwrap();

    let state = UpdateState::load(Some(crate::store::path_in(base.clone(), false, SEEN_FILE)));
    state.record(&v("0.1.3"), v("0.1.4"));
    assert!(
        !state.has_unseen_update(),
        "旧版本记下的已看过的版本号照样认"
    );
    state.record(&v("0.1.3"), v("0.1.5"));
    state.mark_seen();
    assert_eq!(read(&release), "0.1.5");

    let dev = UpdateState::load(Some(crate::store::path_in(base.clone(), true, SEEN_FILE)));
    dev.record(&v("0.1.3"), v("0.1.6"));
    assert!(dev.has_unseen_update(), "开发版读不到正式版的");
    dev.mark_seen();
    assert_eq!(read(&base.join("dev").join("seen-version")), "0.1.6");
    assert_eq!(read(&release), "0.1.5", "正式版那份没被碰");

    let mut left: Vec<_> = std::fs::read_dir(&base)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    left.sort();
    assert_eq!(left, ["dev", "seen-version"], "没有留下临时文件");
    let _ = std::fs::remove_dir_all(base);
}
