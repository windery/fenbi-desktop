# 登录观察和入口地址校验挪出 lib.rs

状态：已完成

## 要达成什么

`lib.rs` 只剩装配：建窗、注册命令和插件。现在还有两块不属于装配的留在里面，改登录或入口时要在 `lib.rs` 里找：

- 登录观察线程（`spawn_login_watch`、`read_credentials`、`refresh_page_decision`，约 150 行）。
- 入口地址校验（`parse_checked_url`、`entry_url_policy` 的调用）。

## 做法的方向

- 登录观察线程挪进 `login_state.rs` 旁边的一个模块（或并进 `login_state.rs`），对外只给「开始观察」一个入口；纯逻辑仍在 `login_state.rs`，测试照旧观察外部结果。
- 入口地址校验和它一起挪，或单独成一个小模块，`lib.rs` 只调一个入口。
- 只挪位置，行为不变。macOS 读 cookie 的修法（`cookies()` + 按主机做 domain-match，见 `docs/issues/closed/macOS 读不到粉笔的登录 cookie.md`）原样保留。

## 要读的文件

- `src-tauri/src/lib.rs`、`src-tauri/src/login_state.rs`、`src-tauri/src/login_state/tests.rs`、`src-tauri/src/lib/tests.rs`
- `docs/issues/closed/lib.rs 和 update.rs 把不相干的事挪出去.md`（上一轮挪了什么、为什么这两块留下）
- `CONTRIBUTING.md` 的登录和 Rust 实现说明

## 记录

- 2026-12-07 分支 `refactor/login-watch` 做完：入口地址校验连同诊断开关挪进 `launch.rs`（启动参数，`lib.rs` 只调 `resolve_urls`）；登录观察挪进 `login_watch.rs`，`lib.rs` 只调 `LoginWatch::manage`（setup 里、建窗之前）、`page_loaded`（`on_page_load` 里）、`start`（窗口建好后）三处，外加两个命令；窗口销毁时停线程改由 `start` 自己挂窗口事件监听。`lib.rs` 495 → 242 行，只剩装配；`lib/tests.rs` 的五条测试原样分到 `launch/tests.rs` 和 `login_watch/tests.rs`，Rust 用例总数 138 不变。macOS 读 cookie 的修法、日志字面、命令和权限都没动。没验证：真实开发版的冷启动登录判定（`read token=… creds=Present`），由主会话做。
