# lib.rs 和 update.rs 把不相干的事挪出去

状态：已完成

## 要达成什么

几个 Rust 文件长，是因为不相干的事放在了一起。一件事一处，改的时候不用在一个大文件里找。

- `lib.rs` 做了 8 件事：URL 校验、登录观察线程、建窗、新窗口策略、窗口摆放、`on_page_load` 里同时推设置 / 刷新工具栏 / 处理登录等。窗口摆放的调用适配（约 100 行）和 `window_fit.rs` 本身一样长。
- `update.rs` 里约 245 行在找系统代理，和「查新版」无关。
- `"window.__fenbiRefreshToolbar && window.__fenbiRefreshToolbar();"` 这串 JS 在 `toolbar.rs`、`update.rs` 里写了 4 遍；Rust 调页面函数的名字散在 4 个文件。

## 做法的方向

- 代理发现单独成模块，接口是「给一个地址，返回该走的代理」。
- 窗口摆放并进 `window_fit.rs`；`lib.rs` 只剩装配。
- Rust 调页面里 `window.__fenbi*` 函数的地方收进一个模块，每个名字只写一次。

## 顺带要改的

- `update.rs` 记已看过的版本号、`toolbar.rs` 记工具栏收起状态，都自己 `fs::write` 进数据目录，没走 `store.rs`：没有开发版的 `dev/` 隔离，也不是原子写。
- `marks.rs` 里 `clear` 的文档注释挂在了 `summary` 上。

## 要读的文件

- `src-tauri/src/lib.rs`、`src-tauri/src/update.rs`、`src-tauri/src/window_fit.rs`、`src-tauri/src/store.rs`、`src-tauri/src/toolbar.rs`

## 记录

- 2026-12-07 分支 `refactor/rust-modules` 做完：系统代理发现拆成 `proxy.rs`（只露 `for_url`）；Rust 调页面函数的脚本收进 `js_calls.rs`，每个名字只写一次，叫工具栏重读状态改调 `toolbar::refresh`；`seen-version`、`toolbar-state` 改走 `store.rs`（正式版路径和格式不变，开发版移到 `dev/`，有测试锁住）；窗口摆放并进 `window_fit.rs`（`state_plugin` + `build_hidden`）；`marks.rs` 的 `clear` 注释挪回；`require_content` 收进 `toolbar.rs`。没做：登录观察线程（约 150 行）和入口地址校验还在 `lib.rs`，登录观察刚为 macOS cookie 改过，等那边合并后再挪；`toolbar.rs` 的 Linux 布局和 `action_script` 里内嵌的导航 JS 没拆，改动大，要另开议题。
