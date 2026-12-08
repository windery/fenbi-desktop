use super::*;
// 最后三条把建出来的代理交给检查更新真发一次请求，看请求落在哪：借 update 的请求函数和本机假服务器。
use crate::update::RELEASES_URL;
use crate::update::fetch_latest;
use crate::update::tests::{REDIRECT_TO_9_9_9, fake_connect_proxy, fake_release_page, v};
use std::time::Duration;

/// `scutil --proxy` 在系统设置里开着 HTTPS 代理（Clash 这类软件设的样子）时的输出。
const SCUTIL_ON: &str = "<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.1
    1 : 192.168.0.0/16
    2 : localhost
    3 : *.local
  }
  FTPPassive : 1
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  ProxyAutoConfigEnable : 0
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}
";

fn uri(text: &str) -> ureq::http::Uri {
    text.parse().unwrap()
}

fn found(address: &str, exceptions: &[&str]) -> SystemProxy {
    SystemProxy {
        address: address.to_string(),
        exceptions: exceptions.iter().map(|e| e.to_string()).collect(),
    }
}

#[test]
fn the_macos_https_proxy_is_read_from_system_settings() {
    assert_eq!(
        proxy_from_scutil(SCUTIL_ON),
        Some(found(
            "127.0.0.1:7890",
            &["127.0.0.1", "192.168.0.0/16", "localhost", "*.local"]
        ))
    );
}

#[test]
fn no_macos_proxy_when_https_proxy_is_off_or_incomplete() {
    let cases = [
        // 这台开发机上的真实输出：代理全关着
        "<dictionary> {\n  FTPPassive : 1\n  HTTPEnable : 0\n  HTTPSEnable : 0\n  ProxyAutoConfigEnable : 0\n  SOCKSEnable : 0\n}\n",
        // 关掉后系统仍留着上次填的地址和端口
        "<dictionary> {\n  HTTPSEnable : 0\n  HTTPSPort : 7890\n  HTTPSProxy : 127.0.0.1\n}\n",
        // 只开了 HTTP 代理：系统对 HTTPS 请求不用它
        "<dictionary> {\n  HTTPEnable : 1\n  HTTPPort : 7890\n  HTTPProxy : 127.0.0.1\n  HTTPSEnable : 0\n}\n",
        // 开着但没填地址
        "<dictionary> {\n  HTTPSEnable : 1\n  HTTPSPort : 7890\n}\n",
        // 端口缺失、写错、为 0
        "<dictionary> {\n  HTTPSEnable : 1\n  HTTPSProxy : 127.0.0.1\n}\n",
        "<dictionary> {\n  HTTPSEnable : 1\n  HTTPSPort : abc\n  HTTPSProxy : 127.0.0.1\n}\n",
        "<dictionary> {\n  HTTPSEnable : 1\n  HTTPSPort : 0\n  HTTPSProxy : 127.0.0.1\n}\n",
        // 只有某块网卡自己的设置：最外层才是生效的那份
        "<dictionary> {\n  HTTPSEnable : 0\n  __SCOPED__ : <dictionary> {\n    en0 : <dictionary> {\n      HTTPSEnable : 1\n      HTTPSPort : 7890\n      HTTPSProxy : 127.0.0.1\n    }\n  }\n}\n",
        // 读出来的不是这个格式
        "",
        "scutil: command not found",
    ];
    for output in cases {
        assert_eq!(proxy_from_scutil(output), None, "{output}");
    }
}

#[test]
fn the_windows_https_proxy_is_read_from_system_settings() {
    for (server, overrides, expected) in [
        // 所有协议共用一个代理（Clash、v2rayN 写的就是这种）
        (
            "127.0.0.1:7890",
            "localhost;127.*;<local>",
            Some(found("127.0.0.1:7890", &["localhost", "127.*"])),
        ),
        // 按协议分开：HTTPS 请求只用 https= 那一项
        (
            "http=127.0.0.1:8080;https=127.0.0.1:8081;socks=127.0.0.1:1080",
            "",
            Some(found("127.0.0.1:8081", &[])),
        ),
        (
            "HTTPS=127.0.0.1:8081",
            "",
            Some(found("127.0.0.1:8081", &[])),
        ),
        // 省略端口：用这个协议的默认端口，和系统一样
        ("proxy.example", "", Some(found("proxy.example:80", &[]))),
        (
            "https://sproxy.example",
            "",
            Some(found("https://sproxy.example:443", &[])),
        ),
        (
            "http=127.0.0.1:8080;https=proxy.example",
            "",
            Some(found("proxy.example:80", &[])),
        ),
        // 写了冒号却没写端口：不补，交给后面的校验挡掉
        ("proxy.example:", "", Some(found("proxy.example:", &[]))),
        // 写明了连代理用的协议
        (
            "https://proxy.example:8443",
            "",
            Some(found("https://proxy.example:8443", &[])),
        ),
        (
            "http=127.0.0.1:8080;https=https://sproxy.example:443",
            "",
            Some(found("https://sproxy.example:443", &[])),
        ),
        // 按协议分开但没有 https= 那一项：HTTPS 请求直连
        ("http=127.0.0.1:8080", "", None),
        ("socks=127.0.0.1:1080", "", None),
        ("", "", None),
    ] {
        assert_eq!(
            proxy_from_windows(true, server, overrides),
            expected,
            "{server}"
        );
    }
}

#[test]
fn no_windows_proxy_when_it_is_switched_off() {
    assert_eq!(
        proxy_from_windows(false, "127.0.0.1:7890", "github.com"),
        None
    );
}

#[test]
fn a_system_proxy_needs_an_http_or_https_proxy_with_a_real_port() {
    for address in [
        "127.0.0.1",
        "127.0.0.1:",
        "127.0.0.1:0",
        "127.0.0.1:abc",
        ":7890",
        "socks5://127.0.0.1:1080",
        "ftp://127.0.0.1:21",
    ] {
        assert!(
            build_system_proxy(found(address, &[]), RELEASES_URL, None).is_none(),
            "{address}"
        );
    }

    let proxy = build_system_proxy(found("127.0.0.1:7890", &[]), RELEASES_URL, None).unwrap();
    assert_eq!(proxy.protocol(), ureq::ProxyProtocol::Http);
    assert_eq!((proxy.host(), proxy.port()), ("127.0.0.1", 7890));

    let proxy =
        build_system_proxy(found("https://proxy.example:8443", &[]), RELEASES_URL, None).unwrap();
    assert_eq!(proxy.protocol(), ureq::ProxyProtocol::Https);
    assert_eq!((proxy.host(), proxy.port()), ("proxy.example", 8443));
}

#[test]
fn a_proxy_address_keeps_its_credentials() {
    let proxy =
        build_system_proxy(found("user:secret@127.0.0.1:7890", &[]), RELEASES_URL, None).unwrap();
    assert_eq!(proxy.username(), Some("user"));
    assert_eq!(proxy.password(), Some("secret"));
}

#[test]
fn system_exclusions_match_like_the_system_does() {
    for (pattern, host, expected) in [
        ("github.com", "github.com", true),
        ("GitHub.COM", "github.com", true),
        ("*github*", "github.com", true),
        ("*git*", "github.com", true),
        ("*.github.com", "api.github.com", true),
        ("*.github.com", "github.com", false),
        ("git*.com", "github.com", true),
        ("http://*github*", "github.com", true),
        ("*.local", "printer.local", true),
        ("127.*", "127.0.0.1", true),
        ("*", "github.com", true),
        ("github.co", "github.com", false),
        ("*hub", "github.com", false),
        ("192.168.0.0/16", "github.com", false),
        ("", "github.com", false),
    ] {
        assert_eq!(
            bypass_matches(pattern, host),
            expected,
            "{pattern} / {host}"
        );
    }
}

#[test]
fn hosts_excluded_in_system_settings_or_no_proxy_skip_the_system_proxy() {
    let exceptions = ["localhost", "*.local", "127.*"];
    for target in [
        "http://localhost/",
        "http://printer.local/",
        "http://127.0.0.1:8850/",
    ] {
        assert!(
            build_system_proxy(found("127.0.0.1:7890", &exceptions), target, None).is_none(),
            "{target} 直连"
        );
    }
    for pattern in ["*github*", "github.com", "*.com"] {
        assert!(
            build_system_proxy(found("127.0.0.1:7890", &[pattern]), RELEASES_URL, None).is_none(),
            "{pattern}"
        );
    }

    let proxy = build_system_proxy(
        found("127.0.0.1:7890", &exceptions),
        RELEASES_URL,
        Some(" example.org , .internal.test"),
    )
    .expect("GitHub 不在排除项里，走代理");
    assert!(!proxy.is_no_proxy(&uri(RELEASES_URL)));
    for target in ["https://example.org/", "https://api.internal.test/"] {
        assert!(proxy.is_no_proxy(&uri(target)), "{target} 按 NO_PROXY 直连");
    }
}

#[test]
fn a_proxy_from_the_environment_wins_and_system_settings_are_not_read() {
    let from_env = ureq::Proxy::new("http://10.0.0.1:1080").unwrap();
    let picked = pick_proxy(Some(from_env), || {
        panic!("有环境变量里的代理时不读系统设置")
    })
    .unwrap();
    assert_eq!(picked.host(), "10.0.0.1");

    let from_system = ureq::Proxy::new("http://127.0.0.1:7890").unwrap();
    let picked = pick_proxy(None, || Some(from_system)).unwrap();
    assert_eq!(picked.host(), "127.0.0.1");

    assert!(pick_proxy(None, || None).is_none(), "都没有就直连");
}

/// ureq 的 `win-system-proxy` 会在读环境变量代理时混进 Windows 系统设置里的排除项
/// （系统代理关着也会），还读不懂按协议分开的代理写法。系统代理由 proxy.rs 自己读。
#[test]
fn ureq_does_not_read_windows_system_settings_itself() {
    let manifest = include_str!("../../Cargo.toml");
    let ureq = manifest
        .lines()
        .find(|line| line.starts_with("ureq ="))
        .expect("Cargo.toml 里有 ureq");
    assert!(
        !ureq.contains("win-system-proxy"),
        "不要给 ureq 开 win-system-proxy：它把系统排除项套到环境变量代理上，\
             也读不懂 `http=…;https=…`。Windows 系统代理在 proxy.rs 的 system_proxy 里读。"
    );
}

#[test]
fn a_per_protocol_windows_proxy_carries_the_check_on_its_https_entry_only() {
    let (http_port, http_connects) = fake_connect_proxy(REDIRECT_TO_9_9_9);
    let (https_port, https_connects) = fake_connect_proxy(REDIRECT_TO_9_9_9);
    let settings =
        format!("http=127.0.0.1:{http_port};https=127.0.0.1:{https_port};socks=127.0.0.1:1");
    let url = "http://releases.invalid/windery/fenbi-desktop/releases/latest";
    let proxy = proxy_from_windows(true, &settings, "<local>")
        .and_then(|found| build_system_proxy(found, url, None));
    let found = fetch_latest(url, "fenbi-desktop/test", proxy, Duration::from_secs(2));
    assert_eq!(found, Ok(v("9.9.9")));
    assert_eq!(
        https_connects.recv_timeout(Duration::from_secs(1)).unwrap(),
        "CONNECT releases.invalid:80 HTTP/1.1"
    );
    assert!(
        http_connects
            .recv_timeout(Duration::from_millis(200))
            .is_err(),
        "http= 那一项的代理收不到请求"
    );
}

#[test]
fn a_host_in_no_proxy_bypasses_the_system_proxy_and_others_go_through_it() {
    // 命中 NO_PROXY：直连假发布页，代理什么都收不到
    let (port, connects) = fake_connect_proxy(REDIRECT_TO_9_9_9);
    let url = fake_release_page(Some(REDIRECT_TO_9_9_9));
    let proxy = proxy_from_scutil(&SCUTIL_ON.replace("7890", &port.to_string()))
        .map(|mut found| {
            found.exceptions.clear();
            found
        })
        .and_then(|found| build_system_proxy(found, &url, Some("127.0.0.1")));
    assert_eq!(
        fetch_latest(&url, "fenbi-desktop/test", proxy, Duration::from_secs(2)),
        Ok(v("9.9.9"))
    );
    assert!(
        connects.recv_timeout(Duration::from_millis(200)).is_err(),
        "命中 NO_PROXY 时代理收不到请求"
    );

    // 没命中：照常走系统代理
    let (port, connects) = fake_connect_proxy(REDIRECT_TO_9_9_9);
    let url = "http://releases.invalid/windery/fenbi-desktop/releases/latest";
    let proxy = build_system_proxy(
        found(&format!("127.0.0.1:{port}"), &[]),
        url,
        Some("127.0.0.1"),
    );
    assert_eq!(
        fetch_latest(url, "fenbi-desktop/test", proxy, Duration::from_secs(2),),
        Ok(v("9.9.9"))
    );
    assert_eq!(
        connects.recv_timeout(Duration::from_secs(1)).unwrap(),
        "CONNECT releases.invalid:80 HTTP/1.1"
    );
}

#[test]
fn a_windows_wildcard_exclusion_bypasses_the_per_protocol_proxy() {
    // 通配命中（`*0.0*` 对上 127.0.0.1，和 `*github*` 对上 github.com 同一种写法）：
    // 直连假发布页，代理收不到请求
    let (port, connects) = fake_connect_proxy(REDIRECT_TO_9_9_9);
    let url = fake_release_page(Some(REDIRECT_TO_9_9_9));
    let settings = format!("http=127.0.0.1:1;https=127.0.0.1:{port}");
    let proxy = proxy_from_windows(true, &settings, "*0.0*;<local>")
        .and_then(|found| build_system_proxy(found, &url, None));
    assert!(proxy.is_none());
    assert_eq!(
        fetch_latest(&url, "fenbi-desktop/test", proxy, Duration::from_secs(2)),
        Ok(v("9.9.9"))
    );
    assert!(
        connects.recv_timeout(Duration::from_millis(200)).is_err(),
        "通配排除项命中时代理收不到请求"
    );

    // 没命中：照常走 https= 那一项的代理
    let (port, connects) = fake_connect_proxy(REDIRECT_TO_9_9_9);
    let url = "http://releases.invalid/windery/fenbi-desktop/releases/latest";
    let settings = format!("http=127.0.0.1:1;https=127.0.0.1:{port}");
    let proxy = proxy_from_windows(true, &settings, "*github*;<local>")
        .and_then(|found| build_system_proxy(found, url, None));
    assert_eq!(
        fetch_latest(url, "fenbi-desktop/test", proxy, Duration::from_secs(2)),
        Ok(v("9.9.9"))
    );
    assert_eq!(
        connects.recv_timeout(Duration::from_secs(1)).unwrap(),
        "CONNECT releases.invalid:80 HTTP/1.1"
    );
}
