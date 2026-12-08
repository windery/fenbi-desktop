# 测试结构

`pnpm check` 先构建本地工具栏，再运行 JS 语法检查、JS 行为测试、Rust 格式检查、Clippy 和 Rust 单元测试。只跑 JS：`node --test`；只跑一组：`node --test tests/js/toolbar.test.mjs`。

| 文件 | 验证的边界 |
| --- | --- |
| `js/login-prompt.test.mjs` | 网站侧注入脚本的登录提示时序；包括异步决策、重试取消和练习页 |
| `js/toolbar.test.mjs` | 独立本地工具栏的按钮、提示、收起状态与 IPC 请求；设置页面的开关（模态打开、「‹ 返回刷题」、Esc、齿轮；没有右上角的 ×）、「关于」页（检查更新、下载）、侧栏红点、上次那页和「看过新版」的规则 |
| `js/browser-keys.test.mjs` | 浏览器自带按键的兜底屏蔽：两个 WebView 里第 1 / 2 组拦下、打字时编辑键放行、⇧⌫ 兜底、用户绑定优先、录入框照常录、⌘F / 缩放 / 空格 / 剪贴板放行、一直开着（旧设置里的关闭开关不认） |
| `js/navigation-shortcuts.test.mjs` | 网站侧快捷键、目录导航历史和不自动拉回目录页 |
| `js/highlight.test.mjs` | 做题页划词标记：高亮登记表里的处数与颜色、哪些情况不拦键（含非做题页地址反例、跨题选区、鼠标离开内容区）、换页与节点失效后不按热键也清理、不联网不写存储不调 IPC、Rust 推设置的时机和范围 |
| `js/question-actions.test.mjs` | 题目快捷键、Esc 关弹层、答案展开方式：点了哪道题的哪个站点按钮、哪些情况不拦、展开 / 折叠一次只点一个且不改用户点过的、不调 IPC 不碰存储 |
| `js/feature-settings.test.mjs` | 设置页面的划词标记、解析页、快捷键三页：侧栏切页、控件与默认值、总开关关着时子项变灰、颜色弹层、提示紧贴它说的那一行、快捷键录入 / 冲突 / 撤销 / 恢复默认 / 搜索 / 按键查找、Esc 一层层退、保存队列 |
| `js/settings-pages.test.mjs` | 设置页面的一页单独跑（只加载那一页的文件和它用的零件，主文件换成最小替身）：解析页搭出来的样子、改动按组交给主文件、拖动和松手、提示位登记、按窗口宽度显隐分栏提示 |
| `js/page-bundle.test.mjs` | 页面脚本包：清单和 `page/` 目录对得上、每个占位符只出现一次、按生产清单拼的整串脚本在做题页上跑起来且每个脚本的入口都挂上（顺序排错会变红） |
| `js/page-runtime.test.mjs` | 页面运行时：按生产清单拼整串脚本，从接口调用观察 spa.fenbi.com 判断、做题页地址、往工具栏报一句话（失败静默）、插样式、只认真实操作的鼠标位置、换页通知（下一个任务里通知、连改只通知一次、兜底察觉不走 History API 的改动、划词和焦点环静置时跟上）、接口冻结 |
| `js/page-tweaks.test.mjs` | 注入 CSS 的裁剪规则、解析页左右分栏的断点与守卫、诊断信息和不向网站 DOM 注入工具栏 |
| `src-tauri/src/<模块>/tests.rs` | 每个 Rust 模块自己的测试：状态机、URL/权限策略、布局计算、导航脚本生成、页面脚本包的拼接、快捷键表的解析 |

`support/boot.mjs` 只放各组共用的启动、夹具读取与按键辅助。`support/browser-env.mjs` 用最小 DOM、可控时钟、历史栈和 IPC 替身**执行真实的**脚本：粉笔页面的按 `page/manifest.json` 的顺序拼、工具栏页面的按 `toolbar/index.html` 的顺序拼（拼法在 `scripts/page-bundle.mjs`，和 Rust 读同一份清单），每组只挑要测的几个；测试断言点击、导航、可见提示和 IPC 调用等外部结果。`fixtures/*.html` 是登录入口及页面元素的精简样本，用来固定这些输入条件，不是粉笔网页的完整副本。要用旧注入脚本核对回归用例是否会失败，可运行 `FENBI_INIT_JS=/tmp/old-init.js node --test tests/js/login-prompt.test.mjs`。

替身没有浏览器的 CSS 布局、真实 WebView 焦点和站点会话，也不会实际访问粉笔。CSS 用例只检查注入规则文本；工具栏尺寸、命令权限与目标 URL 的编码由 Rust 单元测试覆盖。原生窗口中的点击区域、缩放、焦点交接、持久化文件，以及站点是否恢复原题状态，仍需按 `CONTRIBUTING.md` 的步骤实机验证；JS 测试通过不能代替这些检查。
