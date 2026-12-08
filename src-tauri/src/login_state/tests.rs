use super::*;

/// 跳转目标（`PRACTICE_URL`）的主机。
const HOST: &str = "www.fenbi.com";

/// 粉笔登录 cookie 实际所在的域（站点事实）。
const FENBI: Option<&str> = Some(".fenbi.com");

/// 一次读 cookie 存储的结果：每条是 `(名字, 域)`。
fn store(list: &[(&str, Option<&str>)]) -> Result<Vec<(String, Option<String>)>, ()> {
    Ok(list
        .iter()
        .map(|(name, domain)| (name.to_string(), domain.map(str::to_string)))
        .collect())
}

/// 存储里只有一条叫 `name`、域是 `domain` 的 cookie 时的凭证信号。
fn only(name: &str, domain: Option<&str>) -> Credentials {
    credentials_from(store(&[(name, domain)]), HOST)
}

// ── 凭证三态 ────────────────────────────────────────────────

#[test]
fn cookie_read_failure_is_unknown_not_absent() {
    assert_eq!(credentials_from(Err(()), HOST), Credentials::Unknown);
}

#[test]
fn any_login_cookie_counts_as_present() {
    for name in LOGIN_COOKIE_NAMES {
        assert_eq!(only(name, FENBI), Credentials::Present);
        assert_eq!(
            credentials_from(
                store(&[("other", FENBI), (name, FENBI), ("another", FENBI)]),
                HOST
            ),
            Credentials::Present
        );
    }
}

#[test]
fn unrelated_cookies_are_absent() {
    assert_eq!(credentials_from(store(&[]), HOST), Credentials::Absent);
    assert_eq!(
        credentials_from(store(&[("theme", FENBI), ("lang", FENBI)]), HOST),
        Credentials::Absent
    );
}

// ── 哪些 cookie 算跳转目标主机的 ──────────────────────────
//
// 存储里是全部 cookie（`Webview::cookies()`），只有会发给跳转目标主机的才算。

#[test]
fn login_cookie_on_the_parent_domain_counts() {
    // macOS 上读不到登录 cookie 的那个 bug：粉笔的登录 cookie 都在 `.fenbi.com`。
    // 读回来的域可能带开头的点，也可能已经被 cookie crate 去掉。
    for domain in [".fenbi.com", "fenbi.com", ".FenBi.COM"] {
        assert_eq!(
            only("persistent", Some(domain)),
            Credentials::Present,
            "{domain} 的 persistent 应算 {HOST} 的"
        );
    }
}

#[test]
fn host_only_cookie_on_the_target_host_counts() {
    assert_eq!(only("sess", Some("www.fenbi.com")), Credentials::Present);
}

#[test]
fn host_only_cookie_on_another_fenbi_subdomain_does_not_count() {
    for domain in ["login.fenbi.com", "spa.fenbi.com", "tiku.fenbi.com"] {
        assert_eq!(
            only("persistent", Some(domain)),
            Credentials::Absent,
            "{domain} 的主机 cookie 不发给 {HOST}"
        );
    }
}

#[test]
fn login_cookie_on_a_third_party_domain_does_not_count() {
    // 站内第三方 iframe 种的同名 cookie 不是粉笔凭证，包括后缀碰巧相同的域
    for domain in [
        "notfenbi.com",
        ".notfenbi.com",
        "enbi.com",
        "example.com",
        "www.fenbi.com.evil.example",
    ] {
        assert_eq!(
            only("persistent", Some(domain)),
            Credentials::Absent,
            "{domain} 不是 {HOST} 的"
        );
    }
}

#[test]
fn cookie_without_a_domain_does_not_count() {
    assert_eq!(only("persistent", None), Credentials::Absent);
}

#[test]
fn third_party_login_cookie_next_to_fenbi_cookies_is_still_absent() {
    assert_eq!(
        credentials_from(
            store(&[("theme", FENBI), ("persistent", Some("example.com"))]),
            HOST
        ),
        Credentials::Absent
    );
}

// ── 入口 URL 策略 ──────────────────────────────────────────

#[test]
fn entry_url_policy_allows_https_and_loopback_http() {
    assert!(entry_url_policy("https", Some("www.fenbi.com")).is_ok());
    assert!(entry_url_policy("https", Some("spa.fenbi.com")).is_ok());
    assert!(entry_url_policy("http", Some("127.0.0.1")).is_ok());
    assert!(entry_url_policy("http", Some("localhost")).is_ok());
}

#[test]
fn entry_url_policy_rejects_everything_else() {
    // 明文 http 指向外部主机：拒绝（否则入口可被环境变量指向任意站点）
    assert!(entry_url_policy("http", Some("evil.example")).is_err());
    // 伪装成回环的域名：host 解析后不是回环，拒绝
    assert!(entry_url_policy("http", Some("127.0.0.1.evil.example")).is_err());
    // 能执行代码或读本地文件的 scheme
    assert!(entry_url_policy("javascript", None).is_err());
    assert!(entry_url_policy("file", None).is_err());
    assert!(entry_url_policy("data", Some("example.com")).is_err());
    // 没有主机名的 https
    assert!(entry_url_policy("https", None).is_err());
}

// ── 新窗口请求策略 ─────────────────────────────────────────

#[test]
fn new_window_requests_inside_fenbi_are_allowed() {
    for host in [
        "fenbi.com",
        "www.fenbi.com",
        "spa.fenbi.com",
        "login.fenbi.com",
        "tiku.fenbi.com",
    ] {
        assert!(new_window_allowed("https", Some(host)), "{host} 应放行");
    }
    // 大小写不敏感，容忍结尾点
    assert!(new_window_allowed("https", Some("WWW.Fenbi.COM")));
    assert!(new_window_allowed("https", Some("www.fenbi.com.")));
    // 本地模拟站（对着假站点验证用）
    assert!(new_window_allowed("http", Some("127.0.0.1")));
    assert!(new_window_allowed("http", Some("localhost")));
}

#[test]
fn new_window_requests_outside_fenbi_are_dropped() {
    // 伪装成粉笔子域的域名：不是粉笔
    assert!(!new_window_allowed("https", Some("fenbi.com.evil.example")));
    assert!(!new_window_allowed("https", Some("notfenbi.com")));
    assert!(!new_window_allowed("https", Some("evil.example")));
    // 明文 http 指向粉笔：站点不会这么用，拒绝更安全
    assert!(!new_window_allowed("http", Some("www.fenbi.com")));
    // 能执行代码或读本地文件的 scheme
    assert!(!new_window_allowed("javascript", None));
    assert!(!new_window_allowed("file", None));
    assert!(!new_window_allowed("data", Some("fenbi.com")));
    assert!(!new_window_allowed("about", Some("blank")));
    // 没有主机名
    assert!(!new_window_allowed("https", None));
}

// ── 生产调度器：直接驱动 WatchShared ──────────────────────

fn read_token(shared: &WatchShared, now_ms: u64) -> u64 {
    match shared.next_step(now_ms) {
        WatchPoll::Read { token } => token,
        other => panic!("预期读取凭证，得到 {other:?}"),
    }
}

#[test]
fn wait_and_unnotified_reads_are_expected_before_finished() {
    let shared = WatchShared::new(60_000);
    // 初始（线程刚起、还没有任何 Finished）不读
    assert_eq!(shared.snapshot(), (0, PageDecision::Pending));
    assert_eq!(
        shared.next_step(0),
        WatchPoll::Wait {
            version: 0,
            timeout_ms: None
        }
    );

    // 慢加载：Started 之后、Finished 之前仍然不读
    shared.on_started();
    assert_eq!(shared.snapshot(), (1, PageDecision::Pending));
    assert_eq!(
        shared.next_step(10_000),
        WatchPoll::Wait {
            version: 1,
            timeout_ms: None
        }
    );
}

#[test]
fn only_finished_starts_the_settle_window() {
    let shared = WatchShared::new(60_000);
    shared.on_started();
    shared.on_finished(0);
    // 1500ms 未到：等这 1ms
    assert_eq!(
        shared.next_step(SETTLE_MS - 1),
        WatchPoll::Wait {
            version: 2,
            timeout_ms: Some(1)
        }
    );
    // 窗口到了：读这一代页面
    assert_eq!(shared.next_step(SETTLE_MS), WatchPoll::Read { token: 1 });
}

#[test]
fn unknown_never_decides_and_a_later_absent_prompts() {
    let shared = WatchShared::new(60_000);
    shared.on_started();
    shared.on_finished(0);
    let token = read_token(&shared, SETTLE_MS);
    let notify = shared.finish_read(token, Credentials::Unknown, SETTLE_MS);
    assert!(!notify, "Unknown 不新提示");
    assert_eq!(shared.snapshot(), (1, PageDecision::Pending));

    // Unknown 安排 500ms 后重试
    assert_eq!(
        shared.next_step(SETTLE_MS + RETRY_MS - 1),
        WatchPoll::Wait {
            version: 3,
            timeout_ms: Some(1)
        }
    );
    let token = read_token(&shared, SETTLE_MS + RETRY_MS);
    let notify = shared.finish_read(token, Credentials::Absent, SETTLE_MS + RETRY_MS);
    assert!(notify, "首次 Unknown 之后重试到 Absent 必须提示");
    assert_eq!(shared.snapshot(), (2, PageDecision::LoggedOut));
}

#[test]
fn unknown_after_an_observation_keeps_the_last_decision_without_notifying() {
    let shared = WatchShared::new(1000);
    shared.on_started();
    shared.on_finished(0);
    let token = read_token(&shared, SETTLE_MS);
    assert!(shared.finish_read(token, Credentials::Present, SETTLE_MS));
    let before = shared.snapshot();

    let next = SETTLE_MS + 1000;
    let token = read_token(&shared, next);
    let notify = shared.finish_read(token, Credentials::Unknown, next);
    assert!(!notify, "已观察过，Unknown 不新提示");
    assert_eq!(shared.snapshot(), before, "Unknown 保留上次观察结果");
}

#[test]
fn a_read_finishing_after_started_is_discarded() {
    let shared = WatchShared::new(60_000);
    shared.on_started();
    shared.on_finished(0);
    let stale_token = read_token(&shared, SETTLE_MS);

    // 读取还在路上，页面已经换了一代
    shared.on_started();
    assert_eq!(shared.snapshot(), (2, PageDecision::Pending));

    let notify = shared.finish_read(stale_token, Credentials::Present, SETTLE_MS + 10);
    assert!(!notify, "过期结果不通知");
    assert_eq!(shared.snapshot(), (2, PageDecision::Pending));

    // 新页面 Finished 之前不读，之后读的是新一代
    assert_eq!(
        shared.next_step(SETTLE_MS + 100),
        WatchPoll::Wait {
            version: 3,
            timeout_ms: None
        }
    );
    shared.on_finished(SETTLE_MS + 100);
    assert_eq!(
        read_token(&shared, SETTLE_MS + 100 + SETTLE_MS),
        2,
        "读的必须是新一代的 token"
    );
}

#[test]
fn a_read_finishing_after_stop_is_discarded() {
    let shared = WatchShared::new(60_000);
    shared.on_started();
    shared.on_finished(0);
    let in_flight = read_token(&shared, SETTLE_MS);

    // 窗口已销毁：在途的读取结果回来时必须丢弃
    shared.stop();

    let notify = shared.finish_read(in_flight, Credentials::Present, SETTLE_MS);
    assert!(!notify, "stop 之后在途结果不通知");
    assert_eq!(shared.snapshot(), (1, PageDecision::Pending));
}

#[test]
fn consecutive_loads_each_get_a_fresh_window() {
    let shared = WatchShared::new(60_000);
    shared.on_started();
    shared.on_finished(0);
    // 上一步的窗口还没到就又开始新页面
    shared.on_started();
    assert_eq!(shared.snapshot(), (2, PageDecision::Pending));
    // 新页面 Finished 之前不读
    assert_eq!(
        shared.next_step(SETTLE_MS),
        WatchPoll::Wait {
            version: 3,
            timeout_ms: None
        }
    );
    shared.on_finished(1000);
    assert_eq!(
        shared.next_step(1000 + SETTLE_MS - 1),
        WatchPoll::Wait {
            version: 4,
            timeout_ms: Some(1)
        }
    );
    assert_eq!(read_token(&shared, 1000 + SETTLE_MS), 2);
}

#[test]
fn a_new_page_snapshot_is_pending_immediately() {
    let shared = WatchShared::new(60_000);
    shared.on_started();
    shared.on_finished(0);
    let token = read_token(&shared, SETTLE_MS);
    assert!(shared.finish_read(token, Credentials::Present, SETTLE_MS));
    assert_eq!(shared.snapshot(), (2, PageDecision::LoggedIn));

    // 新页面一开始就是 pending，不等 Finished
    shared.on_started();
    assert_eq!(shared.snapshot(), (3, PageDecision::Pending));
}

#[test]
fn heartbeat_flips_between_present_and_absent() {
    let shared = WatchShared::new(1000);
    shared.on_started();
    shared.on_finished(0);
    let token = read_token(&shared, SETTLE_MS);
    assert!(shared.finish_read(token, Credentials::Present, SETTLE_MS));
    assert_eq!(shared.snapshot(), (2, PageDecision::LoggedIn));

    let next = SETTLE_MS + 1000;
    let token = read_token(&shared, next);
    assert!(shared.finish_read(token, Credentials::Absent, next));
    assert_eq!(shared.snapshot(), (3, PageDecision::LoggedOut));

    let next = next + 1000;
    let token = read_token(&shared, next);
    assert!(shared.finish_read(token, Credentials::Present, next));
    assert_eq!(shared.snapshot(), (4, PageDecision::LoggedIn));
}

// ── 可唤醒等待与退出 ──────────────────────────────────────

#[test]
fn a_page_load_wakes_a_waiting_watcher() {
    use std::sync::Arc;
    let shared = Arc::new(WatchShared::new(60_000));
    let WatchPoll::Wait {
        version,
        timeout_ms: None,
    } = shared.next_step(0)
    else {
        panic!("初始应为无限等待");
    };

    let waiter = {
        let shared = Arc::clone(&shared);
        std::thread::spawn(move || shared.wait(version, None))
    };
    std::thread::sleep(Duration::from_millis(50));

    let started = Instant::now();
    shared.on_started();
    waiter.join().expect("等待线程 panic");
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "等待没有被页面加载打断，等了 {:?}",
        started.elapsed()
    );
}

#[test]
fn stop_releases_the_watcher_immediately() {
    let shared = WatchShared::new(60_000);
    let WatchPoll::Wait { version, .. } = shared.next_step(0) else {
        panic!("初始应为等待");
    };

    shared.stop();
    assert_eq!(shared.next_step(0), WatchPoll::Stop);

    let started = Instant::now();
    shared.wait(version, None);
    assert!(
        started.elapsed() < Duration::from_secs(1),
        "stop 之后不该继续睡，等了 {:?}",
        started.elapsed()
    );
}
