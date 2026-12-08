# 设置的取值规则只在 Rust 写一份

状态：已完成（2026-12-07）

## 要达成什么

同一条设置规则以前 Rust 和设置页面各写一份，已经开始不一致。规则只留在 `settings.rs`，设置页面按它给的范围画控件、做限制；加一个设置项要改的文件变少。保存被拒时报错用词和界面不一样，这个用户看得到的毛病一并修掉。

## 现在的样子

- **取值规则只在 `settings.rs`**：标记方式、解析展开方式、题目定位的取值，左栏宽度的上下限，标记配色几种、每种怎么写（小写 `#rrggbb`），都是文件顶上的常量。`validate` 按它们查；`feature_settings` 返回 `[当前设置, 默认设置, 取值规则]`，取值规则由 `rules()` 从同一组常量生成，字段路径和设置里的同名字段一样（`highlight.mode`、`highlight.colors`、`split.leftPercent`、`solution.expand`、`shortcuts.locate`）。
- **设置页面按规则画**：主文件经 `ctx.rules()` 交给各页；各页按它摆选项、定色块个数和滑块上下限，颜色弹层按它查颜色写法，各页只写每个取值在界面上的字。没配字的取值直接显示值本身。
- **报错用词照界面**：设置项和选项名加「」，照设置页面上的字（「标记方式」「松手就标 / 按键标」「标记配色」「左栏宽度」「解析展开方式」「快捷键作用于」「鼠标指着的题 / 当前题」）；快捷键的两条照录键时的提示（「不能用这个键」「不能用系统快捷键」），不再出现 `Meta+KeyV` 这样的原始写法。
- **测试**：`tests/fixtures/settings-rules.json` 和 `rules()` 一模一样（Rust 测试锁住），JS 的 `feature_settings` 替身从它读。Rust 测试走保存那条路：规则里的每个取值都存得下、规则外的被拒；每条拒绝的原文逐字断言。JS 测试换一份规则，控件跟着变。
- **加一个设置项要改的文件**：清单在 `CONTRIBUTING.md`「功能设置」。

## 留下的

- **分栏门槛 1280 两处各一份**：`page/init.js` 的 `SPLIT_MIN_WIDTH` 按它分栏，`toolbar/settings-review.js` 的 `SPLIT_MIN_WIDTH` 显示「窗口宽 1280 以上才分栏」。它不是设置，Rust 不存也不校验，放进取值规则没有校验可共用。`settings-review.js` 那处的注释指向 `page/init.js`；`page/init.js` 那处的注释还写着提示在 `feature-settings.js`（拆页前的位置），要改成 `settings-review.js`。
- **`page/highlight.js` 认颜色不分大小写**（`/^#…$/i`），Rust 和设置页面只认小写。无害：粉笔页面拿到的颜色都经过 Rust 校验。
- **`page/question-actions.js` 自己写着取值**：`locate === "current"`、解析展开方式只认 `expand` / `collapse`。同样无害，它收到的设置都经过 Rust 校验；它只关心自己要处理的那几个值，不需要整份规则。

## 要读的文件

- `src-tauri/src/settings.rs`（顶上的常量、`rules()`、`validate`）和 `src-tauri/src/settings/tests.rs`
- `toolbar/feature-settings.js`（文件头写了 `ctx.rules()`）、`toolbar/settings-rows.js` 的 `choices`
- `CONTRIBUTING.md`「功能设置」
- `tests/fixtures/settings-rules.json`、`tests/fixtures/default-settings.json`

## 记录

- 2026-12-07：报错照界面改了 7 条（标记方式、标记配色、左栏宽度、解析展开方式、快捷键作用于、不能用的键、系统快捷键）；`feature_settings` 加第三个元素取值规则，Rust 和夹具锁住一致；设置页面删掉 `MODES`、`COLOR_COUNT`、`EXPAND`、`RATIO`、`LOCATES`、`COLOR_FORMAT`，改按规则画；`CONTRIBUTING.md` 补「加一个设置项要改的文件」。留下的三处见上，都在 `page/` 里，这次另有人在改 `page/`，为免合并冲突没动；分栏门槛本身也不归取值规则管。
