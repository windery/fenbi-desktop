# 设置的取值规则只在 Rust 写一份

状态：needs-triage（2026-12-07 架构走查提出的候选，负责人先定做不做）

## 要达成什么

同一条设置规则现在 Rust 和设置页面各写一份，已经开始不一致。规则只留在 `settings.rs`，设置页面按它给的范围画控件、做限制；加一个设置项要改的文件变少。

现在两边各写一份的（2026-12-07 走查时）：

- 左栏宽度 30–70：`settings.rs` 和 `toolbar/settings-review.js`（`RATIO`）。
- 标记方式、答案展开方式、题目定位的取值：`settings.rs` 和设置页面各页文件顶上（`settings-mark.js` 的 `MODES`、`settings-review.js` 的 `EXPAND`、`settings-keys.js` 的 `LOCATES`），`question-actions.js` 里也有。
- 标记颜色的格式：`settings.rs` 和 `toolbar/settings-palette.js`（`COLOR_FORMAT`）只认小写，`highlight.js` 不分大小写。
- 分栏门槛 1280：`init.js` 和 `toolbar/settings-review.js`（`SPLIT_MIN_WIDTH`）。

## 用户看得到的毛病

保存设置被 Rust 拒绝时，报错原文显示在设置页面上，用词却和界面不一样：报错写「松手即标记 / 选中后按键标记」「答案展开方式」「左栏占比」，界面写的是「松手就标 / 按键标」「解析展开方式」「左栏宽度」。这一条可以先单独修。

## 做法的方向

`feature_settings` 命令连取值范围一起返回，设置页面不再自己写常量；报错用词照界面改。`CONTRIBUTING.md`「功能设置」一节补上「加一个设置项要改哪几个文件」的清单。

## 要读的文件

- `src-tauri/src/settings.rs`
- `toolbar/settings-*.js` 各页文件顶上的取值常量，`toolbar/feature-settings.js`（主文件：读设置、交给各页的 `ctx`）
- `CONTRIBUTING.md`「功能设置」
- `tests/fixtures/default-settings.json`
