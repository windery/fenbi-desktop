# macOS 上编译时关掉 split-debuginfo

rustc 1.88 起有一个 bug（上游议题 rust-lang/rust#161824）：在 macOS 上开增量编译，每编译一次本项目的库，`src-tauri/target/debug/deps` 就多出一整套 `.o` 文件（最多 256 个），旧的没有人删。原因是两件事叠在一起：

- rustc 给增量编译的 `.o` 文件名加一段随机后缀，每次编译都不同。
- cargo 在 macOS 上默认 `split-debuginfo = "unpacked"`：调试信息留在 `.o` 里，所以 rustc 留着这些 `.o`。

到 2026-12-08，本项目的 deps 目录已有约 7.7 万个这样的文件。并行 worktree 克隆编译目录时，这么多文件触发 Spotlight 建索引，整机负载冲到 28。负责人 2026-12-09 定下：

- 在仓库根目录的 `.cargo/config.toml` 里，给 macOS 目标加 `-C split-debuginfo=off`。这样 rustc 链接完就删掉 `.o`，不再堆积。
- 配置写在根目录。原因：`pnpm dev`、`pnpm check` 和 CI 都在根目录带 `--manifest-path` 跑 cargo，而 cargo 只从当前目录往上找配置。
- 代价：`cargo test` 失败时，回溯里本项目代码的帧没有文件和行号；「panicked at 文件:行」那一行还在。
  - 开发版应用不受影响：它的调试信息在 `.rlib` 里。
  - release 构建本来就不带调试信息，输出不变。
- 上游修好这个 bug 后，可以去掉这条配置。

## 没选的做法

- **写进 `Cargo.toml` 的 `[profile.dev]`**：profile 不能按平台区分，而 Windows MSVC 不接受 `off`，会让 Windows 编译失败。
- **`split-debuginfo = "packed"`**：每次链接都要跑 dsymutil。别的 Tauri 项目实测，每次要 76–130 秒。
- **开发配置关掉增量编译**：调试信息不丢，但每改一次 Rust 代码都要把整个库重编一遍。
- **编译前用脚本删旧的 `.o`**：要多维护一个脚本；几个 worktree 同时编译时，可能删掉别的编译正在用的文件。
