# fenbi-desktop

粉笔题库桌面 wrapper。Tauri 2 开一个窗口加载 `fenbi.com`，注入脚本负责落页与页面裁剪。

## 包装层的边界

它只做六件事：把窗口落到题库目录页；裁剪与刷题无关的页面元素（只注入 CSS）；把**站内**的新窗口请求（`window.open` / `target="_blank"`）改成在当前窗口打开，站外的一律丢弃、停在原地；在独立本地 WebView 中提供工具栏和设置页面（显示版本号、检查更新），并保留网站侧快捷键（返回 / 前进 / 回题库 / 刷新，键位可在设置里改，唯一定义在 `toolbar/shortcuts.js` 的快捷键表）；工具栏不注入网站 DOM，Rust 负责两个 WebView 的布局与权限隔离；向本仓库的 GitHub 发布页查最新版本号（启动时一次，用户在设置页面里点了再查），只读、不下载；下载新版只是让系统浏览器打开发布页。第三件事是必需的：粉笔搜题靠 `window.open(..., "_blank")`，而 Tauri 默认会把所有新窗口请求丢掉。

第六件是做题页的划词标记（`highlight.js`），这是「只注入 CSS」之外往粉笔页面加行为的两个脚本之一（另一个是下面「允许的例外」里的 `question-actions.js`）：只在做题页（和设置里开着「解析页显示标记」时它的解析页 `/ti/exam/solution/<id>`，同一个 id、同一份标记）生效；只用 CSS Custom Highlight API 给选中的文字叠底色，不往页面插元素、不改站点的页面结构；不读题目数据（只看选区在哪、文字节点有多长）；不调站点接口、不联网；按练习落盘只经 Rust 的两条窄命令（读、写当前这份练习，`marks.rs`；权限单独给 `spa.fenbi.com`，练习由 Rust 从页面地址认定；命令带的练习键只作声明，和地址所指的不一致就拒绝），只存「第几道题 + 题内文字偏移 + 颜色 + 最后修改时间」，不存选中的文字（2026-11-28 用户授权放开，仅限划词标记；登录态照旧不落盘）。理由与边界见 `docs/adr/0004-做题页划词标记放宽注入边界.md`，要越过这几条先停下来确认。

登录、答题、选分类、会话维护全部交给站点自己的逻辑。若一项改动需要包装层去**判断或驱动站点的业务**——读题目数据、驱动答题、调用站点私有接口、轮询成绩——先停下来说明理由并确认。早期版本正是这样打断了站点正在进行的登录。

允许的例外只有两处：

1. 点击站点自己的登录入口按钮（`init.js` 的 `doOpenLogin`），因为桌面端没有浏览器地址栏，用户点不到那个入口以外的路径。
2. 快捷键替用户点粉笔页面上**已有**的按钮（`question-actions.js`，2026-11-29 用户授权，WP-84）：用户真的按了题目快捷键时（只认 `isTrusted` 的按键，页面脚本造的键盘事件不算），点鼠标指着的那道题上站点自己画的收藏、草稿、标记、解析折叠箭头、笔记框，页面底部的答题卡，或按 Esc 时点开着的弹层自己的关闭 / 退出按钮；设置里选了「全部展开 / 全部折叠」时，进解析页、出现新题时每道题的解析折叠箭头最多按状态点一次（用户点过的不再动，「跟随粉笔」时不碰）。只点已有按钮、不往页面插按钮或元素（唯一加的是一条让题号滚过去不被顶栏挡住的 `scroll-margin` 样式）、不读题目数据、不调站点接口、不存东西。理由与范围见 `docs/adr/0005-快捷键替用户点粉笔页面上已有的按钮.md`；要越过这几条（例如直接调粉笔接口、读或存账号数据、往页面加按钮）先停下来确认。

## 新功能默认可配置

新功能默认在设置页面里给出开关；有合理可调参数的（比例、宽度阈值、颜色、快捷键、是否记住、保留多久等）一律做成设置项，并持久保存。能配置的就配置，不要把参数写死。做法照现有的 `settings.rs`（存取与校验）+ `toolbar/feature-settings.js`（设置页面）+ `page-settings.js`（推给粉笔页面），说明见 `CONTRIBUTING.md`「功能设置」。

交互要顺手：优先少按键、少步骤，不要把「选中再按键」这类多步操作做成唯一入口。做 GitHub 议题提出的功能前，先看提议人或社区有没有现成实现（fork、PR），能借鉴就借鉴。

## 命令入口

| 命令 | 用途 |
| --- | --- |
| `pnpm dev` | 开发启动：增量编译 + 运行。改 `init.js` 后重跑即可生效 |
| `pnpm check` | 提交前必跑：JS 语法 + Rust 格式与静态检查 + 全部测试 |
| `pnpm bundle` | 出交付包（release + LTO，约 2 分钟），只在交付时用 |

`pnpm build` 把本地工具栏静态资源复制到 `dist`，**不验证应用**。

## 必须保护的用户流程

| 流程 | 约束 |
| --- | --- |
| 正在做题 / 考试 / 看报告 | 与其他页面**一视同仁**：登录提示照常弹（站点实时上报答题数据）；包装层自己不做任何自动导航或刷新，唯一的导航来自用户按的工具栏/快捷键 |
| 正在登录（点了登录按钮到站点跳转完成之间） | 不重复点击，不重载页面 |
| 冷启动落点 | 窗口入口就是目录页（`FENBI_ENTRY_URL`）；包装层**不再**把用户从站内其它页面拉回目录页 |
| 已登录用户冷启动 | 站点重建会话需要时间，这段窗口内读到的"未登录"是**未知**，不是登出 |

## 验证要求

- 改登录时序、路由判断、凭证读取：先写出能复现问题的测试，再改实现。
- 登录态有两个层次，别混：**本地凭证信号**（Rust 读 cookie，只活在内存）、**网站真实会话**（只有站点知道）。本地读到凭证不等于服务端仍接受它。包装层不落盘任何登录状态。
- 站点事实以 `CONTRIBUTING.md` 的「已验证的站点事实」为准；模拟页面通过只证明包装层行为，不能替代真实 WebView 里的登录验证。
- 测试断言观察外部可见结果——弹窗次数、导航次数、缓存变化、定时任务是否取消。用生产算法的副本做"互相验证"的测试没有价值。

## 文档

- 使用说明与安装：[README.md](README.md)
- 实现细节、站点事实、排查手册、发布流程：[CONTRIBUTING.md](CONTRIBUTING.md)
- 待办与优先级：`docs/issues/` 下的本地议题，操作约定见 `docs/agents/issue-tracker.md`
- 用词：[GLOSSARY.md](GLOSSARY.md)
- 带理由的决定：`docs/adr/`
- 包装层自己画的界面（设置页面等）的样子：[DESIGN.md](DESIGN.md)，画界面、改样式前读

## Agent skills

### Issue tracker

Issues live as Markdown files in `docs/issues/`. GitHub Issues are only the inbox for user feedback. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles, label strings equal to their names. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

### 界面设计（项目级安装）

画界面、改样式、评审界面前用 `impeccable`；写 HTML/CSS/前端 JS 前先查 `modern-web-guidance`；`hallmark` 只在点名时用（`/hallmark audit <path>` 查 AI 味），不要拿它改已有设计。本项目的口味以 [DESIGN.md](DESIGN.md) 为准，skill 的默认倾向与它冲突时听 DESIGN.md。

skill 内容不进仓库，版本记在 `skills-lock.json`。新机器或新 worktree 里跑 `npx skills install` 还原。
