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
