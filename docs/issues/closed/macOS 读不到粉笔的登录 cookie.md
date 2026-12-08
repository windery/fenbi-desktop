# macOS 读不到粉笔的登录 cookie

状态：已完成

## 现象

macOS 上 Rust 读本地凭证信号，永远得到 `Absent`（没有登录 cookie），即使 WebView 的 cookie 存储里有 `.fenbi.com` 的 `persistent`（落盘一年的登录凭证）。所以 macOS 上的登录判定只会是「未登录」。

- 平时已登录用户的页头没有登录按钮，`init.js` 的提示点不到东西，问题被掩盖了。
- 冷启动时，站点用 `persistent` 换回 `sess` 的那段时间页头还是未登录的样子，这时会给已登录用户弹登录框。这正是「已登录用户冷启动」这条用户流程要防的事。
- 不是最近的回归：`main` 和重构分支在同一入口、同一份 cookie 下都读到 `Absent`，第一天就有。

## 原因

`read_credentials` 调 `Webview::cookies_for_url(跳转目标)`，跳转目标默认是 `https://www.fenbi.com/spa/tiku/guide/catalog`。

- wry 0.55.1 在 macOS 上的 `cookies_for_url`（`src/wkwebview/mod.rs`）先取存储里的全部 cookie，再要求 `cookie.domain() == url.domain()`。
- cookie crate 0.18 的 `Cookie::domain()` 会去掉开头的点：`.fenbi.com` 变成 `fenbi.com`，永远不等于 `www.fenbi.com`。粉笔的登录 cookie 都在 `.fenbi.com`，于是全被滤掉。
- Windows（WebView2 `GetCookies(uri)`）和 Linux（WebKitGTK 按 URL 取 cookie）由系统做域名匹配，没有这个问题。三个平台的 `cookies()` 都返回存储里的全部 cookie。

## 修法

- `lib.rs` 的 `read_credentials` 改用 `Webview::cookies()` 读全部 cookie，把每条的名字和域交给 `login_state::credentials_from`。注释写明为什么不用 `cookies_for_url()`。
- `login_state::credentials_from(cookies, host)` 按 RFC 6265 的 domain-match 只留会发给跳转目标主机的 cookie：去掉 cookie 域开头的点后，等于主机，或主机以「.」加这个域结尾，才算；不分大小写。路径和 `Secure` 不看（登录 cookie 都是 `Path=/`，真实的跳转目标是 https）。
- 没有域的 cookie 不算：三个平台的 wry 都会填域，没有域说明来路不明，算进来就违背了「站内第三方 iframe 的同名 cookie 不能当成粉笔凭证」。
- 读取失败照旧是 `Unknown`，不当登出。跳转目标万一没有主机（`entry_url_policy` 已经挡掉，不该发生），也算 `Unknown`。
- 三个平台走同一条路。对 Windows / Linux 来说，结果和原来系统匹配的一致。

## 要读的文件

- `src-tauri/src/login_state.rs`：`credentials_from` 和 `cookie_sent_to_host`
- `src-tauri/src/login_state/tests.rs`：「哪些 cookie 算跳转目标主机的」一组测试
- `src-tauri/src/lib.rs`：`read_credentials`
- `CONTRIBUTING.md`：「凭证认哪一个 cookie」、「已验证的站点事实」里 wry 在 macOS 上的那条

## 没验证的

- macOS 真实开发版：冷启动后诊断日志里的 `read token=… creds=…` 应为 `Present`。由主会话做。
- Windows / Linux：只读过 wry 源码，没有实测；新做法和原来系统匹配的结果按规则应一致。

## 记录

- 2026-12-07：主会话查清原因并定下修法（读全部 cookie，按 RFC 6265 domain-match 过滤）；先写测试、在照改前语义实现的桩上确认红，再实现转绿，`check.sh` 通过。关闭。
