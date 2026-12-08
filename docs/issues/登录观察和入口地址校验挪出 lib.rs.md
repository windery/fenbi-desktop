# 登录观察和入口地址校验挪出 lib.rs

状态：ready-for-agent（等 PR #43–#48 这条链合进 main 后开工）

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
