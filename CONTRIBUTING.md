# 开发与实现说明

面向要改这个项目的人。**使用说明见 [README.md](README.md)**。

## 动手前

- 不让客户端判断或驱动站点业务，见下文「设计原则：只做展示层」
- 改登录时序、路由判断或凭证读取：先写能复现问题的测试，再改实现
- commit 前 `pnpm check` 必须通过
- 改 UI 裁剪的选择器，要对照真实页面核对；CSS 测试只检查注入的规则文本

---

## 平台支持

三平台都能**构建**，但"构建通过"和"真机验证过"是两件事，分开记：

| 平台 | 构建 | 真机运行验证 |
| --- | --- | --- |
| macOS（ARM64 / x64） | CI 出包 | 主要开发平台，日常在用 |
| Windows x64 | CI 出包 | Windows 11 ARM64 虚拟机：启动、窗口摆放与恢复（#8 #9）、单实例（#7）、断网页、`pnpm dev` 清理旧实例；**登录、刷题、x64 真机未验证** |
| Linux x64 | CI 出包 | 2026-10-01 在 Xvfb 虚拟显示（WebKitGTK 2.52、openbox）下跑过 debug 构建，见文末验收记录 |

代码里没有平台硬编码：

| 关注点 | 处理方式 |
| --- | --- |
| 快捷键 | mac 用 `metaKey`、Windows/Linux 用 `altKey`/`ctrlKey`，见「工具栏与快捷键」 |
| 凭证读取 | `login_watch.rs` 用 `Webview::cookies()` 读全部 cookie，再由 `login_state.rs` 按跳转目标的主机过滤，三平台走同一条路（为什么不用 `cookies_for_url()` 见「凭证认哪一个 cookie」） |
| 窗口尺寸 | 首次启动最大化，之后按 `tauri-plugin-window-state` 存的记录恢复上次的尺寸与位置，先收进当前显示器的工作区（`window_fit.rs`） |
| 双 WebView 布局 | macOS / Windows 用 `set_bounds` 绝对定位；**Linux 另有一套**：tauri-runtime-wry 把子 WebView pack 进 GtkBox，`set_bounds` 是空操作，`toolbar.rs` 的 linux 版 `layout` 直接改 GTK packing（工具栏固定高、内容区 expand） |

开发入口 `pnpm dev`（`scripts/dev-run.mjs`）三平台通用。别同时开两个 `pnpm dev`：两个开发版共用 `dev/` 下的数据文件（设置、标记、工具栏收起状态、已看过的版本号），会互相覆盖（正式版有单实例保护，且和开发版目录隔离）。清理旧实例时：macOS / Linux 用 `pkill -f target/debug/fenbi-desktop`；
Windows 用 PowerShell，**只结束完整路径等于本仓库 `target\debug\fenbi-desktop.exe` 的进程**，因为已安装的正式版 exe 也叫 `fenbi-desktop.exe`，不能误杀。
Windows 上的验证情况：清理旧实例、启动、不误杀同名 exe，这三项在 Windows 11 ARM64 虚拟机里实测过（编译步骤用替身短路）；
在 Windows 真机上用 MSVC 原生 `cargo build` 这一步**未验证**。

在 macOS 上用 `cargo xwin` **手动交叉编译** Windows 版时，必须设置 `RUSTFLAGS="-C target-feature=+crt-static"`，静态链接 VC 运行库，
否则在没装 VC++ 运行库的机器上，一启动就会卡在「找不到 VCRUNTIME140.dll」的对话框上。
正式包不受影响，因为 `tauri build` 会自己设置 `STATIC_VCRUNTIME=true`。

Windows 上还有两个已知坑：

- Tauri 文档指出**同步命令里读 cookie 会死锁**（[wry#583](https://github.com/tauri-apps/wry/issues/583)）。
  本项目不在命令里读 cookie——`current_login_decision` 只读内存快照，
  凭证读取跑在独立线程里，所以不受影响。
- 需要 WebView2 Runtime。已配置 `webviewInstallMode: downloadBootstrapper`：
  安装时若系统缺少它，安装包会自动下载微软的 bootstrapper 来装。

Linux 依赖系统 WebKitGTK，`tauri.conf.json` 里已声明 deb 的 depends。
CI 里的 apt 依赖列表见 `.github/workflows/release.yml`。

---

## 发布

### 打 tag 触发

```bash
git tag v<版本>          # 例如 v0.1.3，与三处版本号一致（见下文）
git push origin v<版本>
```

GitHub Actions 会并行构建四份产物（`.github/workflows/release.yml`）：

| 平台 | 产物 |
| --- | --- |
| macOS ARM64 | `.dmg`、`.app` |
| macOS x64 | `.dmg`、`.app` |
| Linux x64 | `.AppImage`、`.deb`、`.rpm` |
| Windows x64 | `.exe`（NSIS） |

**Release 建出来是 draft 状态**，需要去 Releases 页面点 Publish 才对外可见。
这是故意的：留一个检查产物的机会。

### 只支持 tag 触发（没有手动入口）

workflow 里刻意没有 `workflow_dispatch`。原因：Release 的 tag 名取自
`github.ref_name`，从分支手动跑会生成一个以分支名为 tag 的 draft Release，
是个容易踩的坑。要试构建就在本地跑 `pnpm bundle`。

### 版本号改哪里

三处必须一致，`release.yml` 里的 `verify-version` job 会校验：

| 文件 | 字段 |
| --- | --- |
| `package.json` | `version` |
| `src-tauri/Cargo.toml` | `package.version` |
| `src-tauri/tauri.conf.json` | `version` |

tag 名与它们保持一致（`v0.1.1` ↔ `0.1.1`）。改版本号后要重跑
`cargo build` 让 `Cargo.lock` 的元数据跟上，CI 会检查锁文件是否同步。

### 签名

**当前没有正式签名**。macOS 只做了 ad-hoc 整包签名（`tauri.conf.json` 的
`bundle.macOS.signingIdentity` 为 `"-"`），免费、不带开发者身份，作用是让系统提示
从「已损坏」变成可点「仍要打开」的「无法验证开发者」。Windows 完全未签名。
用户首次打开会被 Gatekeeper / SmartScreen 拦，README 里写了放行步骤。
要启用正式签名的话接上 secrets，tauri-action 会自动使用：

- macOS：`APPLE_CERTIFICATE`、`APPLE_CERTIFICATE_PASSWORD`、
  `APPLE_SIGNING_IDENTITY`、`APPLE_ID`、`APPLE_PASSWORD`、`APPLE_TEAM_ID`
- Windows：`WINDOWS_CERTIFICATE`、`WINDOWS_CERTIFICATE_PASSWORD`
  （`tauri.conf.json` 里的 `windows.certificateThumbprint` 也要填）

### 跨平台验证的局限

CI 只保证**能构建出产物**，不保证三个平台都跑得起来。macOS 是主要开发与验证
平台；Windows / Linux 的实际运行需要真机测试。

---

## 为什么是目录页

`/spa/tiku/guide/catalog` 会由粉笔自己**恢复用户上次选择的题库分类**。
所以 wrapper 不需要知道用户刷的是行测还是事业单位，跳过去就行——
不必维护任何分类配置，站点改版换分类也不影响。

---

## 设计原则：只做展示层

wrapper **只负责**：

1. 启动时把窗口落到题库目录页
2. 裁剪与刷题无关的页面元素（只注入 CSS）
3. 在用户即将需要时**点击站点自己的登录入口按钮**，把站点的登录框带出来
4. 在做题页提供划词标记：只叠底色，不改站点结构、不读题目数据；按练习落盘只存题号、文字偏移和颜色（见下文「做题页的划词标记」与 `docs/adr/0004`）
5. 题目快捷键：用户真的按了键时，替用户点粉笔页面上**已有**的按钮（收藏、草稿、关闭弹窗等），以及按设置「解析展开方式」一项选的全部展开 / 全部折叠点一次解析的折叠箭头；不往页面加按钮、不读题目数据、不调站点接口（见 `docs/adr/0005`）

wrapper **不碰站点的业务逻辑**：

- ❌ 不驱动答题、不提交试卷、不选分类、不读题目数据
- ❌ 不刷新页面、不参与站点的会话维护
- ❌ 不调用站点的私有接口，也不把站点数据带出窗口

第 3 条曾经被写成"不模拟点击"，但桌面端没有浏览器地址栏，站点自己的登录入口在页内，
所以点击登录按钮是必须的。边界在于**点的是站点自己暴露的入口**，而不是替用户完成业务动作。

### 用血换来的教训

最初的版本为了「登录后自动跳转」，加了一套 cookie 轮询 + 登录态判断 +
`location.reload()`。结果非常糟：用户扫码成功、站点正在建立会话的那一瞬间，
脚本执行了 `location.reload()`，把还没完成的登录流程直接刷掉。
表现就是「登录完马上又让我登录」。

**站点自己的登录流程本来完全正常，是 wrapper 的干预打坏了它。**

---

## 启动逻辑

### 先分清「登录态」的两个层次

这两层常被混为一谈，混淆是这类 bug 的主要来源：

| 层次 | 在哪 | 谁说了算 | 已知局限 |
| --- | --- | --- | --- |
| **本地凭证信号** | Rust 读的 WebView cookie 存储（`Webview::cookies()`） | 系统 WebView | 只说明 cookie 在，不说明服务端还认 |
| **网站真实会话** | 粉笔服务端 | 只有站点知道 | wrapper 无法观测 |

所以：**本地凭证存在 ≠ 已登录**。观察的目标是"这一层能观测到的最好证据"，
不是"服务端权威结论"。措辞和注释都不要写成后者。

### 观察时机

登录观察只在**页面 `Finished` 之后**起一轮窗口，观察结果只存在内存里，不落盘：

| 时刻 | 行为 |
| --- | --- |
| 页面 `Started` | 旧观察立刻作废，当前结果置为 `pending`（未知），暂停观察与心跳 |
| `Finished` 后等 1500ms | 等待观察窗口，**窗口内不读 cookie**；窗口结束后读一次 cookie，作为这一代页面的本地观察 |
| 读取成功但无已知凭证（`Absent`）/ 读到已知凭证（`Present`） | 更新内存快照；结果变化时唤醒页面重读当前结果 |
| 读取失败（`Unknown`：cookie 读取调用失败） | 不改快照、不新增提示，500ms 后重试 |
| 之后每 5 分钟 | 心跳复查，**双向**捕捉凭证出现/消失 |

1500ms 只是给站点一点时间把会话恢复出来的**本地观察窗口**，不是会话恢复完成的保证；
本地读到凭证也不等于服务端仍接受它。

### 为什么在 `Finished` 之后观察

`sess` 是会话级 cookie，要靠落盘的 `persistent` 换取。加载期间凭证状态可能尚未稳定，
不能据暂时缺少凭证做启动提示；据此写 `false`、弹框都是误报。所以：

- 页面 `Started` 一律不读，先把这一代结果清成 `pending`
- 只有 `Finished` 之后才允许起观察窗口
- 窗口内不读 cookie；窗口结束后读取失败（`Unknown`）保持未知，500ms 后重试而不是下结论

### 为什么没有登录记录文件

早期版本把每次观察结果写进 app 数据目录的 `login-state` 文件。后来它退化成
"只写不读"：启动时读出来的值只用来决定要不要再写一次同样的内容，判定、弹框、
心跳都不依赖它。一个不参与决策的持久化状态只会制造"文件说登录了、站点说没有"
这类假问题，所以整个删掉了。**现在包装层不落盘任何登录状态。** 应用数据目录里只有工具栏收起偏好、窗口位置、`seen-version`、功能设置和划词标记，都和登录无关。

### 心跳

每 5 分钟复查一次凭证，双向捕捉运行中的凭证变化：

| 观察 | 动作 |
| --- | --- |
| `Present` → 凭证消失（`Absent`） | 快照改 `logged-out`，唤醒页面处理（**不分页面**，做题页也一样） |
| `Absent` → 凭证出现（`Present`） | 快照改 `logged-in`，唤醒页面取消待执行的提示；页面不跳转 |

### 凭证认哪一个 cookie

**认会发给跳转目标主机的 `persistent` / `sess` / `userid` 中任一存在**。名字是实测校准过的：

| cookie | 生命周期 | 落盘 |
| --- | --- | --- |
| `persistent` | `Max-Age=31536000`（**1 年**） | 是 |
| `sess` | 会话级 | **否** |
| `userid` | 会话级 | **否** |

关键事实：`sess` **从不落盘**，只存在于内存、由 `persistent` 换取。
所以**不能只看 `sess`**——页面没重载时它可能一直不存在，据此判定"已登出"会误报。
反过来只看 `persistent` 也不行：若某次登录没下发它而 `sess` 有效，会误判成未登录。

只认会发给跳转目标主机（默认 `www.fenbi.com`）的 cookie：站内第三方 iframe 若恰好也种了同名 cookie，
不能把它当成粉笔凭证。做法是 `login_watch.rs` 的 `read_credentials` 用 `Webview::cookies()` 读出 cookie 存储里的全部 cookie，
再由 `login_state::credentials_from` 按 RFC 6265 的 domain-match 过滤：

- 去掉 cookie 域开头的点后，等于主机，或主机以「.」加这个域结尾，才算。粉笔的登录 cookie 都在 `.fenbi.com`，算。
- 别的子域的主机 cookie（例如 `login.fenbi.com`）不算，浏览器也不会把它发给 `www.fenbi.com`。
- 第三方域不算，包括 `notfenbi.com` 这种后缀碰巧相同的。
- 没有域的 cookie 不算：三个平台的 wry 都会填域，没有域说明来路不明。
- 路径和 `Secure` 不看：登录 cookie 都是 `Path=/`，真实的跳转目标是 https。

不用 `Webview::cookies_for_url()`：wry 0.55.1 在 macOS 上的实现会把 `.fenbi.com` 的 cookie 全部滤掉
（见「已验证的站点事实」），凭证信号永远是 `Absent`，冷启动时会给已登录用户弹登录框。
Windows / Linux 的 `cookies_for_url()` 由系统做域名匹配，结果和上面的规则一致；自己匹配让三个平台走同一条路。

### 设计取舍：为什么不做退出检测

曾经加过"程序退出时检测一次并写记录"，后来去掉了：

- 会话失效只有两种来源——**你主动登出**（页面内立刻可测）与**服务端撤销**（本地无从得知）
- 退出检测能覆盖的，加载后观察 + 心跳已经全覆盖
- 每多一套记录状态同步机制，就多一类不同步 bug；这个项目已经在这上面栽过几次

现在的原则是：**机制越少越好——观察结果只活在内存里，任何时候都不拿它当服务端会话的结论。**

---

## 实现说明

整体结构：

```mermaid
flowchart TB
    subgraph win["原生窗口"]
        direction TB
        toolbar["toolbar WebView<br/>本地 HTML：工具栏 + 设置页面"]
        main["main WebView<br/>www.fenbi.com + 页面脚本包<br/>（page/manifest.json 列的脚本）"]
    end
    rust["Rust 核心（Tauri 2）<br/>布局 · 新窗口策略 · 登录观察 · 权限<br/>功能设置 · 划词标记 · 查新版"]
    github["GitHub 发布页"]
    toolbar -- "导航 / 收起 / 读写设置" --> rust
    rust -- "布局、导航" --> main
    rust -- "页面加载后读取 cookie 名" --> main
    rust -- "推送设置" --> main
    main -- "查询登录判定" --> rust
    main -- "读写划词标记" --> rust
    rust -- "查新版" --> github
```

### 一个窗口、两个 WebView

`tauri.conf.json` 的 `app.windows` 为空，Rust 用 `WindowBuilder` 创建窗口，再用 `Window::add_child` 添加本地 `toolbar` 与远程 `main` 两个 WebView。网站脚本通过 `WebviewBuilder::initialization_script` 注入，工具栏通过本地 HTML 加载。初始布局与缩放均由 Rust 控制，内容区域从工具栏底部开始。

窗口摆放全在 `window_fit.rs`，`lib.rs` 只调 `state_plugin`（注册插件）和 `build_hidden`（建窗）两个入口。尺寸、位置与最大化状态由 `tauri-plugin-window-state` 保存（退出时写进 app 配置目录），恢复不用插件自己的：它不看屏幕大小，换到小屏、拔掉外接屏后窗口会跑出屏幕（#9）。`build_hidden` 先读插件的记录，隐藏着建窗，把记录收进记录所在显示器的工作区（哪块都不沾就回主屏）后设上，该最大化的再最大化；没有记录（首次启动）就把默认尺寸收进工作区再最大化。WebView 加好后才显示窗口，不会先闪一下默认大小。几何计算（`place`）和记录文件的解析是纯函数，有测试；读写真实窗口的那几行没有。

### 注入脚本能被外部站点调用，靠的是 capability 的 remote 配置

窗口加载的是 HTTPS 外部站点。capability 默认只对 `local` URL 生效，必须显式授权：

```json
"remote": { "urls": ["https://*.fenbi.com", "https://fenbi.com"] },
"webviews": ["main"],
"local": false,
"permissions": ["allow-wrapper-commands", "allow-toggle-toolbar", "allow-toggle-settings", "allow-page-hint"]
```

`*.fenbi.com` 不匹配裸域，而 `new_window_allowed` 会放行 `https://fenbi.com/...`，
所以裸域单独列一条，否则跳过去之后注入脚本的 invoke 会被 ACL 静默拒绝。

自定义命令的权限在 `src-tauri/permissions/wrapper-commands.toml` 里声明，
由 `tauri-build` 生成清单；新增应用命令还需在 `build.rs` 的 `AppManifest::commands` 注册。缺少 `remote` 会导致网站调用被 ACL 拒绝。

**授权按构建模式分开**：`capabilities/*.json` 是 release 也带的；`capabilities/dev/` 里的
回环地址授权（`http://127.0.0.1:8850`，对着本地假站点验证用）和 `allow-debug-logout`
只在 debug 构建编进去——`build.rs` 按 `PROFILE` 选 `capabilities_path_pattern`，
release 只读顶层目录。

### 站内跳转一律不纠正，目录页只作为冷启动入口

`init.js` 曾经在每次页面加载时做一次「不在目录页就 `location.replace` 回目录页」的
纠正（`goToCatalog`），登录成功后还有一次基于 `sessionStorage` 标记的补跳。
这套逻辑已经删掉：

- 站点把用户带到哪个粉笔页面都是正常的，wrapper 没有资格替他决定
- 旧逻辑会把刚打开的**搜索结果页**立刻顶掉，表现成"搜索点了没反应"

目录页现在只由窗口入口决定：`launch.rs` 读出并校验窗口入口（`FENBI_ENTRY_URL`，不设则等于跳转目标 `FENBI_PRACTICE_URL`，
默认是目录页），`lib.rs` 拿它作为 `WebviewUrl::External`，冷启动必然落在目录页；之后站点去哪都不再干预。

### 新窗口请求：站内改当前窗口打开，站外丢弃

桌面端只有一扇窗口，也没有标签页。Tauri 在**没接 `on_new_window`** 时会丢掉所有
新窗口请求（macOS 返回 `None`，Windows `SetHandled(true)`），表现就是"点了没反应"。
粉笔搜题正是用 `window.open(..., "_blank")` 打开结果页，所以这个 handler 是必需的：

| 目标 | 处理 |
| --- | --- |
| `https://*.fenbi.com`、回环地址的 http（本地假站点） | 在当前窗口 `navigate` 过去 |
| 其余：站外 http/https、`javascript:` / `file:` / `data:` … | 丢弃，停在当前页 |

判定在 `login_state::new_window_allowed`：https 只放行粉笔域名，http 只放行回环地址。
它与 `entry_url_policy` **不共用 host 规则**——入口 https 允许任意 host，新窗口 https 只放行粉笔。
单元测试覆盖了伪装域（`fenbi.com.evil.example` 不放行）。

⚠️ 这里**只**拦新窗口请求，同窗口的顶层导航没有拦截器。原因是 wry 在 macOS 上把
iframe 的导航也交给同一个回调，按 host 一刀切会误伤站内的第三方 iframe（验证码、
统计）。将来要拦同窗口跳转，先确认真实站点里有哪些跨域 iframe。

### 自定义命令

| 命令 | 注册条件 | 作用 |
| --- | --- | --- |
| `current_login_decision` | 始终 | 返回当前观察快照 `[seq, kind]`（`kind`：`pending` / `logged-in` / `logged-out`）；脚本据此决定弹不弹登录框 |
| `debug_request_logout` | 仅 debug 构建 | 驱动站点自己的「退出登录」，验证登出检测链路 |

登录相关的就这两个，都在 `login_watch.rs`；其余命令（工具栏、设置、划词标记、查新版）的清单在 `build.rs` 的 `AppManifest::commands`。观察**全部在 Rust 侧**（页面加载后的观察、心跳观察），
页面不上报登录态，只在被唤醒时重读 Rust 的当前结果。

登录观察的代码分两层：`login_state.rs` 是纯逻辑（凭证三态、观察调度、判定快照），不碰 WebView，全部有单元测试；
`login_watch.rs` 把外部世界接上去：观察线程、读 cookie、页面加载事件、窗口销毁、往粉笔页面 `eval` 唤醒。
`lib.rs` 只在三处调它：setup 里建窗之前 `LoginWatch::manage`（建共享状态，`current_login_decision` 读的就是它）、
`on_page_load` 里 `page_loaded`、窗口建好后 `start`（起观察线程，窗口销毁时自己停）。

凭证读取用 `Webview::cookies()` 读 cookie 存储（能读 HttpOnly，JS 读不到），只留会发给跳转目标主机的 cookie（规则见「凭证认哪一个 cookie」），在锁外进行；
拿回结果后在锁内核对页面代号，过期结果不改结论。
唤醒页面只通过 `eval` 调 `window.__fenbiRefreshLoginDecision()`，**不带结论、不刷新页面**；
页面被唤醒后自己重读当前结果，所以落在旧页面上的唤醒不会把上一代的结论带进新页面。

`permissions/wrapper-commands.toml` 把 debug 命令单独声明成 `allow-debug-logout`，
只被 `capabilities/dev/` 引用；release 下它既没注册也没授权。

### 页面脚本包：注入脚本只认一份清单

注入粉笔页面的脚本按 `page/manifest.json` 拼成一整串（页面脚本包），交给 `initialization_script`。清单写着拼哪几个、
按什么顺序（每项的 `note` 写了为什么排在那里）、哪个只在 debug 构建里拼、有哪些占位符。`build.rs` 读清单生成
`SCRIPTS` 常量，`src-tauri/src/page_bundle.rs` 只露一个 `assemble`；测试和构建脚本用的 `scripts/page-bundle.mjs`
读同一份清单。新加一个注入脚本，只要放进 `page/` 再写进清单（漏写会被 `tests/js/page-bundle.test.mjs` 拦下）。
排在最前的是页面运行时（`page/runtime.js`，见下一节），后面的脚本一开头就从它拿设置和公用件；新脚本要用的公用件先看它有没有。

占位符在脚本里**不带引号**，Rust 填完整的字面量：跳转目标用 `serde_json::to_string` 生成带引号的字符串，设置是 JSON 对象，
快捷键表是 `shared/shortcuts.json` 原文，开关是 `true` / `false`，手工转义被彻底移除。用户数据（设置）最后填，填进去的值不会被
别的替换再扫一遍。改占位符写法必须同时改 `page_bundle.rs` 的 `values`；每个占位符在脚本里只能出现一次，注释里写占位符的名字
也会被整段换掉（两条都有测试盯着）。

### 页面运行时：几个注入脚本的公用件

`page/runtime.js` 排在页面脚本包最前面，称「页面运行时」。`init.js`、`highlight.js`、`question-actions.js` 原来各写一份、
修一处其余几处不会跟着好的东西收在这里，它们只调接口：改一处、测一处（`tests/js/page-runtime.test.mjs` 按清单拼整串脚本测这些接口）。
只收至少两个脚本在用、规则真的一样的；只有一个脚本用的留在那个脚本里（例如 `init.js` 认粉笔域名和回环假站点的那条规则、等登录按钮出现的重试）。

| 入口 | 给什么 |
| --- | --- |
| `window.__fenbiSettings` | 功能设置：`get()`、`ready()`（收到这个文档的第一次推送了没有）、`subscribe(fn)`，见「功能设置」 |
| `window.__fenbiRuntime.spa` | 这个文档是不是 `https://spa.fenbi.com`（不带端口），和 Rust 认练习的 `marks.rs` 的 `practice_of` 同一条线；划词和题目快捷键只在这里装上 |
| `practicePage(path)` | 做题页地址 → `{ practice, review }`，不是做题页（或它的解析页）就是 `null`；是 `marks.rs` 的 `practice_of` 的页面侧副本，`tests/fixtures/practice-urls.json` 锁住两边 |
| `hint(kind, value)` | 往工具栏报一句话（`page_hint`），失败静默，见「工具栏与快捷键」 |
| `style(name, css)` | 往页面插、改一条 `<style data-fenbi-wrapper="name">`：第一次调用才插，之后只改内容，内容没变不重写 |
| `pointer()` / `pointerTarget()` / `onPointer(fn)` | 鼠标位置：只认 `isTrusted` 的 `mousemove`，鼠标离开这个 WebView（`relatedTarget` 为空的 `mouseout`）或窗口失焦就忘掉；只在 `spa.fenbi.com` 上记 |
| `onRouteChange(fn)` | 换页通知，见下；只在 `spa.fenbi.com` 上有 |

`__fenbiRuntime` 是冻结的对象：粉笔站点的脚本换不掉里面的函数，鼠标位置照样只认用户真的操作。

**换页通知**：粉笔是 SPA，换页只改地址（History API），`pushState` / `replaceState` 不发事件。页面运行时一处察觉：
站点调 `pushState` / `replaceState` 时当场看；浏览器前进后退（`popstate`）时等这次遍历提交后再看（WebKit 分发 `popstate` 时
原生 `WKWebView.URL` 还可能指向前一页）；不走 History API 的改动（例如 Navigation API）每 400 毫秒比一次地址兜底。察觉到地址变了：

- 进出做题页时当场调 `practice_page_changed`，让工具栏重读（不带参数，Rust 自己读页面地址）。整页导航由 `on_page_load` 通知，不归这里。
- 在下一个任务里通知 `onRouteChange` 的订阅方（划词、题目快捷键），同一个任务里连着改几次只通知一次。放到下一个任务里，
  订阅方就不会在站点的换页代码中间跑，站点同一轮的渲染先完成。订阅方处理按键、点击时照样自己看一眼地址，
  通知只是让它们静置时不用等自己的定时检查。

**换页后认上一页的题，两套规则没合**：划词和题目快捷键都要在换页后的一小会儿里不认上一页还挂着的题，但认错的后果不同，规则也故意不同。
划词认错会把这一页的存档画到、写到上一页的题上（写进磁盘，撤不回），所以没有超时，看到的题目由 `MutationObserver` 跟着 DOM 记，
只看路径（查询串变了不算换练习）；题目快捷键认错只是多点一下收藏 / 标记（再按一下能撤回），一直停住却会让快捷键不动，
所以最多认 3 秒，按整个地址认换页。

### Rust 调页面里的函数

Rust 往两个页面里 `eval`、调 `window.__fenbi*` 函数的脚本，都由 `src-tauri/src/js_calls.rs` 拼：每个函数名只在那里写一次，
写法统一是 `window.f && window.f(…)`（页面还没挂上这个函数时什么都不做；推设置另有接住早到推送的写法，见「功能设置」），文字参数用 JSON 序列化。
往哪个页面 `eval`、什么时候 `eval` 由调用方决定，例如推设置和「清除全部标记」的通知先过 `settings.rs` 的 `push_allowed`；叫工具栏页面重读状态用 `toolbar.rs` 的 `refresh`。
函数本身由页面脚本挂在 `window` 上：工具栏页面的在 `toolbar/`，粉笔页面的在 `page/`。`js_calls/tests.rs` 按目录扫这两处，锁住 Rust 调的每个函数在那一侧都挂了，
JS 那边改函数名时测试会变红。工具栏「返回 / 前进 / 刷新 / 回题库」的那段导航脚本（`toolbar.rs` 的 `action_script`）不调页面函数，不在这里。

### 页面侧的登录提示状态机

`init.js` 不再按本地记录在固定延迟后弹框，提示完全由 Rust 的观察快照驱动：

- `DOMContentLoaded` 后重读一次 `current_login_decision`；Rust 唤醒只调
  `__fenbiRefreshLoginDecision`，页面再重读。就绪前到达的唤醒不单独排队——
  `start()` 的那次重读拿到的快照至少和它一样新，早期通知不会丢
- 读回的 `[seq, kind]` 按 `seq` 去重：较旧或重复的序号一律丢弃
- `pending`：取消还没执行的「等按钮」重试，不新增提示，也不碰已经 `requested` 的闩锁
- `logged-in`（`Present`）：取消所有待执行的提示
- `logged-out`（`Absent`）：进入提示状态机；同一轮里只点一次登录按钮

一个"轮"由凭证变化划定：发出一次请求后，同一轮里的重复 `Absent` 合并；只有真正
观察到 `Present` 之后的 `Absent` 才开新一轮。登录框消失或时间流逝本身不算一轮结束。
按钮还没渲染出来时每 250ms 重试、最多 24 次；预算用尽后即便再收到重复通知也不重置。
包装层不因登录态变化做任何自动导航或刷新。

### 仅 debug 构建存在的内部观察口

`DEBUG` 为真时（debug 构建，或 release + `FENBI_DEBUG=1`），`init.js` 会挂
`window.__fenbiWrapperInternals`，暴露提示状态机与时间参数。
用途是让 JS 测试不必把生产代码里的时间常数抄一遍。**逻辑判断仍然只有一份实现**，
这个对象只是只读观察口。

### 工具栏与快捷键

一个原生窗口包含两个 child WebView：`toolbar` 加载本地工具栏，`main` 加载粉笔网站。
Rust 负责布局和受限命令；网站仍由 `init.js` 注入快捷键与裁剪 CSS。按钮与快捷键对应（下表是默认键位，设置页面「快捷键」页的「通用」一节里可改）：

| 动作 | macOS | Windows / Linux | 实现 |
| --- | --- | --- | --- |
| 返回上一页 | `Cmd+[` | `Alt+←` | `history.back()` |
| 前进 | `Cmd+]` | `Alt+→` | `history.forward()` |
| 回题库 | `Cmd+⇧+[` | `Ctrl+Shift+[` | 将目录页加入历史记录；已在目录页时不重复加载 |
| 刷新 | `Cmd+R` | `Ctrl+R` | `location.reload()` |
| 展开 / 收起工具栏 | `Cmd+⇧+B` | `Ctrl+Shift+B` | 切换应用的 `toolbar-state` 偏好 |
| 打开 / 关闭设置 | `Cmd+,` | `Ctrl+,` | `toggle_settings`；工具栏收起时也能开（工具栏 WebView 撑满窗口，设置页面是画在上面的全屏页面，关掉回到原来的收起 / 展开），粉笔页面里按也行 |

**键位只有一处定义**：`shared/shortcuts.json` 的快捷键表（每个动作的 id、分组、名称、
mac 和 Windows / Linux 的默认键位；外加还能录的特殊键和不能占的系统常用键）。工具栏、划词、题目快捷键都在这张表里；Esc 不在，它固定是「退出当前这一层」（关弹层、关设置页面），不能改绑。用户改过的键位存在设置的
`shortcuts.keys` 里（每个动作 mac / win 各一份），`bindings()` 按当前平台取「存的，没存就默认」；匹配（`hits` / `match`）、
按钮上的提示文字（`label`：mac 的修饰键按 ⌃⌥⇧⌘ 的顺序、符号直接串接，如 `⇧⌘B`；Windows / Linux 用 `+` 串接，如 `Ctrl+Shift+B`）、设置页面录入框的校验（`validCode` / `isSystem`）按 `shared/shortcuts.js` 的规则、从这一份表来，Rust 的 `shortcuts.rs`
读同一张表生成默认设置、校验存盘的键位。粉笔页面拿到的表由页面脚本包填进 `shortcuts.js`（就是 Rust 编译进去、拿来校验的那份），
工具栏页面那份由 `scripts/build-ui.mjs` 复制到 `dist` 时填。工具栏 WebView 启动时就读一次设置（`__fenbiFeatureStore`），每次存下后重画按钮提示；
粉笔页面上 `init.js` 按 Rust 推来的设置匹配（`__fenbiSettings`）。用户把工具栏动作改成不带 ⌘ / Ctrl / Alt 的键时，焦点在输入框里不拦。
粉笔页面上的工具栏快捷键还有三条护栏（WP-86）：只认 `isTrusted` 的按键（页面脚本造的事件不能借包装层刷新、跳走）；
焦点在多行输入（`textarea`、可编辑区域，例如解析页的笔记框）里时，返回 / 前进 / 刷新 / 回题库这四个会离开文档的不拦不执行（没保存的笔记会丢），并经 `page_hint` 提示 `leaveBlocked`。笔记失焦后站点仍显示保存栏时也提示，并拦下离开快捷键；
Rust 会推设置的文档（和 `settings.rs` 的 `push_allowed` 同一条）在收到这个文档的第一次推送（`ready()`）之前不响应，免得改键后整页重载时按旧键位刷新。
点工具栏上这四个按钮时（`toolbar.rs` 的 `action_script`），粉笔页面的焦点停在**有内容**的多行输入里（只看文字节点长度和有没有图片等，不取内容），或站点的笔记保存栏还在时，第一次只提示 `leaveConfirm`、不离开，3 秒内再点同一个按钮才离开（WP-96）。
键位是空串表示「未设置」：`hits()` 永远不中、不占键位，设置页的键位写「未设置」，工具栏提示省去这个键。
**不要再手写键位提示字符串**——曾经这里是两份实现，于是「收起 ⌃」写着一个根本没有绑定的键
（`⌃` 在 mac 上是 Control，而什么都没绑），按下去毫无反应。

**工具栏独立于网站 DOM**：本地 `toolbar/index.html` 加载自己的 CSS 和脚本，不使用 Shadow DOM 或 sticky。Rust 按窗口逻辑尺寸划分 36px 展开的工具栏与剩余内容区域，收起时高度为 24px。网站滚动、刷新和整页跳转都不会重建工具栏。
展开态是平整的白色细条，左侧四个仅图标 SVG 按钮、右侧收起按钮；蓝色只用于强调和交互反馈。按钮保留无障碍名称，悬停、按下、键盘聚焦有清晰反馈；悬停或聚焦时在工具栏空白处显示操作名称。练习和背题默认隐藏快捷键。关掉「快捷键」页顶上的「做题时隐藏快捷键提示」，或离开做题页，按钮提示与操作回应会显示已绑定的键。正式 UI 不显示当前 URL 等调试行。
状态读取失败时显示可点击的「工具栏加载失败，点击重试」，命令被拒绝时显示简短错误；技术细节留在控制台。设置页面开着时工具栏上只留齿轮（导航和收起按钮不画），整条看得见、点不了（设置页面用原生模态对话框打开，见「功能设置」）。

**页面操作的回应**（WP-96「按下去有回应」）：粉笔页面里的划词、题目快捷键、离开保护要在工具栏状态位上回一句话时，调页面运行时的 `hint(kind, value)`，
它发 `page_hint`，没有 IPC、调用被拒或抛错都静默（只是回应，不影响操作本身）。
`kind` 只能是 `toolbar.rs` 的 `PAGE_HINTS` 里的几种，`value` 是一个夹到 999 以内的小整数（颜色序号、清掉的处数）；文案在 `toolbar.js` 的 `HINTS` 里按当前键位拼，
两边一一对应由 Rust 测试锁住。页面（包括粉笔站点自己的脚本）没法借它往可信的工具栏上写任意文字。工具栏收起时，回应写在「展开」把手上。

**权限按 WebView 授予**：`toolbar` 仅有本地工具栏状态和导航权限；`main` 的粉笔远程页面只获登录判定、切换工具栏、开关设置页面和 `page_hint`（固定几种提示）的权限。`spa.fenbi.com` 还可用无参数的 `practice_page_changed` 通知 Rust 重读当前页面地址：页面运行时察觉进出做题页时当场发，工具栏随之更新（见「页面运行时」的换页通知）。不能用 `windows: ["main"]` 为整个窗口授权，否则两个 WebView 都会获权。应用命令通过 `AppManifest::commands` 纳入 ACL，导航命令还检查调用者标签。

**平台约束**：Tauri 2.11.5 的多 WebView API 需启用 `unstable`。macOS 使用 Transparent 标题栏，避免默认 Visible 的 FullSizeContentView 把 child WebView 挤到标题栏下面；没有硬编码系统标题栏高度。主窗口 Resized / ScaleFactorChanged 统一重新布局。仍需 Windows/Linux 实机验收。

**展开/收起是同一个控件**（`.fenbi-toolbar-toggle`）：始终在工具栏最右，点击与快捷键共用
`runShortcut("toggle")`。收起后工具栏是一条 24px 的点击区，右侧显示明确的「展开」把手（有没看过的新版时把手旁也有红点）；
点这条细条任意位置都能展开。

行为测试验证按钮与快捷键的动作一致性、收起态整条可点、状态读取失败后的重试及命令失败提示。

收起状态存在数据目录（`store.rs`：正式版就是应用数据目录，debug 构建是它下面的 `dev/`）的 `toolbar-state`，内容是 `collapsed` 或 `expanded`，由 Rust 读写（先写临时文件再改名），整页跳转不会改变它；状态版本号防止异步读取乱序回退布局。文件没有或读不懂就是展开，不读取原先粉笔域名下的 localStorage。网站凭证及原 `main` WebView 标签保持不变，不启用无痕模式或更换数据目录。

同一数据目录下的 `seen-version` 存「已看过的版本号」（一行版本号，不带换行）：用户在本地工具栏里关掉设置页面（「‹ 返回刷题」、Esc、工具栏获得焦点时的快捷键）时设置页面正停在「关于」、版本号后面写着「· 新版 v…」，或点了「下载 v…」时，本地工具栏调 `mark_update_seen`（只授权给工具栏）由 Rust 写下；在「关于」页手动「检查更新」查到新版时也写下。设置页面开着多久都不算，停在别的页上关掉不算，粉笔页面经快捷键入口开关设置页面也不算（页面脚本也能调那个入口，WP-96 深审）。启动时读回；新版高于它时齿轮才带红点，同时设置页面侧栏的「关于」带红点、打开设置直接停在「关于」。文件没有或读不懂，当作什么都没看过。

四个按钮**一律可点、不置灰**：Web 没有可靠的"能否前进"API，`history.length` 对 SPA 也不准，
所以没得去时就是点了没反应。

`init.js` **不区分练习区**：登录提示、工具栏、快捷键在所有页面一视同仁。
理由：站点自己实时上报答题数据，包装层不需要（也不该）替它判断"现在打不打扰"；
而"用户是不是在考试"包装层只能靠路径猜，猜错反而制造 bug。
改写站点 `history.pushState` / `replaceState` 的只有页面运行时一处，而且只在 `spa.fenbi.com` 上：先照原样调站点要调的方法，
再看地址变没变，用来让工具栏重读、通知划词和题目快捷键换页了（见「页面运行时」）。它不改站点传的参数、不拦站点换页。

按键判定优先用 `e.code`（物理键，不受键盘布局影响），拿不到再退回 `e.key`。
捕获阶段监听并 `preventDefault`，不让按键漏给站点——实测站点自己没有任何全局
`keydown` 处理会 preventDefault（全部 3.55MB JS 完整检查过）。
注意不能用 `location.reload(true)` 做硬刷新——那个参数已废弃、会被静默忽略。

### 功能设置（设置页面里的开关和参数）

划词标记、解析页分栏、答案展开方式、快捷键这类功能的开关和参数都在设置页面里改（哪些做成设置见 `AGENTS.md`「什么时候给设置」）。

- **存法**：`src-tauri/src/settings.rs`。数据目录（`store.rs`：正式版是 `app_data_dir`，debug 构建是它下面的 `dev/`，
  两版可以同时开着，各写各的、互不覆盖）里的 `feature-settings.json`；先在同目录独占创建一个唯一名字的临时文件，写完再改名。
  读不出、不是 JSON、任何一个字段非法（范围外、格式不对、快捷键重复或占了系统的键）就**整份**回落默认值；缺的字段按默认补，
  以后加设置项老文件照样能读；快捷键缺的动作按快捷键表补默认，表里没有的动作丢掉。去掉的设置项（`highlight.retentionDays`、`shortcuts.escape` 等）读时不认，下次写盘时消失；读设置从不改文件。设置页面保存时由 Rust 写当前版本。
- **取值规则**：每项能取哪些值、范围多大，只写在 `settings.rs` 顶上的常量里：标记方式、解析展开方式、题目定位的取值，左栏宽度的上下限，标记配色几种、每种怎么写（小写 `#rrggbb`）。
  保存时 `validate` 按它们查；`feature_settings` 返回 `[当前设置, 默认设置, 取值规则]`，取值规则由 `rules()` 从同一组常量生成，字段路径和设置里的同名字段一样（`highlight.mode`、`highlight.colors`、`split.leftPercent`、`solution.expand`、`shortcuts.locate`）。
  设置页面按它摆选项、定滑块的上下限、查颜色的写法，各页只写每个取值在界面上的字。保存被拒时 Rust 的原文直接显示在改动那一处旁边，所以原文里设置项和选项的叫法照设置页面上写的字（例如「「左栏宽度」要在 30%–70% 之间」）。
  分栏门槛 1280 不是设置，不在规则里：`page/init.js` 的 `SPLIT_MIN_WIDTH` 按它分栏，`settings-review.js` 显示「窗口宽 1280 以上才分栏」时另有一份，两处一起改。
  默认设置和取值规则各有一份测试夹具：`tests/fixtures/default-settings.json`、`tests/fixtures/settings-rules.json`。Rust 测试锁住它们和 `Settings::default()`、`rules()` 一模一样；JS 测试拿它们当「Rust 注入的设置」和 `feature_settings` 发来的规则。
- **谁能读写**：`feature_settings` / `save_feature_settings` 只授权给工具栏 WebView（`capabilities/toolbar.json`）。粉笔页面没有读设置的命令。
- **怎么到粉笔页面**：页面运行时（`page/runtime.js`）拼在页面脚本包最前面，占位符换成启动时的设置；之后设置页面保存时、
  每个文档提交时（`PageLoadEvent::Started`：macOS 是 `didCommitNavigation`、Windows 是 `ContentLoading`、Linux 是 `Committed`，
  都是新文档已经提交、页面资源还没加载完的时候）和加载完成时（`Finished`，补推一次），Rust `eval` `settings.rs` 的 `apply_script`。
  只推给粉笔来源的文档（`settings.rs` 的 `push_allowed`：`https://fenbi.com` / `https://*.fenbi.com`，debug 构建另放行回环 http 假站点）；
  主 WebView 同窗导航到站外时不推，「清除全部标记」的通知同样。测试锁住每个推送点都过这道判断。
  `init.js`（分栏样式、工具栏快捷键）、`highlight.js` 和 `question-actions.js` 订阅它，改了立即生效。
  `__fenbiSettings.ready()` 在收到这个文档的第一次推送之前是 false，`highlight.js` 在那之前不处理输入、不读写标记——
  设置改过之后整页重载，新文档里烤进去的还是启动时那份。提交时就推，所以页面上挂着一张迟迟加载不完的图片（`Finished` 一直不来）也不影响划词。
  这段 eval 若早于 `initialization_script` 执行，值先放在 `window.__fenbiLatestSettings`，页面运行时一开始接过去。分栏样式先按启动时那份画，收到推送再改。
- **设置页面**：`toolbar/feature-settings.js` 是主文件，管侧栏和切页、设置的存取（`__fenbiFeatureStore`）和什么时候重画；每一页一个文件（`settings-mark.js`、`settings-review.js`、`settings-keys.js`、`settings-about.js`），
  对外只有 `build`（搭起来）和 `paint`（按设置重画）两件事，改一页只读那一页和它用的零件：`settings-rows.js`（卡片、行、控件）、`settings-notes.js`（提示）、`settings-palette.js`（颜色弹层）、`settings-recorder.js`（录键、查键、搜索）。
  主文件把这些零件、存取的入口和取值规则放在 `ctx` 里交给各页（见 `feature-settings.js` 文件头）。
  「关于」那一页卡片里的内容（版本号、「项目地址」「反馈问题」两个链接、检查更新、下载）由 `toolbar.js` 画好交给它。样式在 `toolbar/settings.css`。
  设置页面是全屏页面，用原生 `<dialog>` 的 `showModal()` 打开：工具栏 WebView 照旧撑满窗口（ADR 0002），工具栏下面整块浅灰底，侧栏和内容区合成一块、最宽 1100、整块居中；
  侧栏最上面是「‹ 返回刷题」，下面是「设置」和四页：划词标记 → 解析页 → 快捷键 → 关于（ADR 0006）。每页的设置按组放在白卡片里。开着时顶上的工具栏看得见、点不了；关它靠「‹ 返回刷题」、Esc 或设置快捷键。
  Esc 先由 `toolbar.js` 的按键处理接住、一层层退（录键、查键、颜色弹层、正问着的那一问、快捷键页的搜索依次先退），都没有才关设置页面；
  对话框自己的 `cancel` / `close` 也改走包装层的关法，让 Rust 知道设置页面关了。
  打开时停在哪一页：有没看过的新版时停在「关于」（侧栏「关于」旁也有红点）；没有时停在上次看的那一页，只记在这次运行里，重启应用后从「划词标记」开始。
  各页内容：划词标记（标题行右边是总开关；一张卡片放标记方式、标记配色、在解析页显示、保存，另一张是「本机全部练习共 N 处标记」带「清除全部标记…」）→ 解析页（一张卡片放解析展开方式，另一张放左右分栏和它管的左栏宽度；分栏开着、窗口窄于 1280 时，「左右分栏」名称下面出现「窗口宽 1280 以上才分栏」）
  → 快捷键（顶上一张卡片只有「做题时隐藏快捷键提示」；再下面是搜索框、「按键查找」、「全部恢复默认」和分「做题」「划词标记」「通用」三节的快捷键表，一节一张卡片、排成一列）→ 关于（一张卡片：图标、名称、版本号，检查结果跟在版本号后面，版本号下面一行「项目地址 · 反馈问题」两个链接；按钮平时是「检查更新」，知道有新版时换成「下载 v…」，点了打开发布页）。
  点「项目地址」调 `open_repo_page`、点「反馈问题」调 `open_feedback_page`（都只授权给工具栏），由 Rust 让系统浏览器打开写死的本仓库首页和反馈页，界面传不进别的网址。
  改动按操作顺序排队：界面按「Rust 确认过的那份 + 还没确认的改动依次套上」画，
  同一时间只有一个保存在路上，下一个保存从最新的本地意图算整份（连改两项不会互相盖掉）；某次被拒就只退回那一批，并在改动那一处旁边说原因。
  队列和最新意图（`__fenbiFeatureStore`）跟着工具栏 WebView 活着，设置页面的开关只建、拆那块界面：关掉时没确认的保存照常发完，重开时画的就是队列里最新的意图。
  总开关关着时它下面的子项**原地变灰**（不收起）；「松手就标」时「标记选中文字」那一行、做题快捷键关着时对应的键位行也变灰。
  此刻用不上的按钮直接不出现：标记配色的「恢复默认」（配色没改过）、「清除全部标记…」（本机没存标记）、「全部恢复默认」（一个键都没改过）。
  提示（报错、要确认的提问、做完后带「撤销」的结果）都紧贴相关的那一行出现。
  快捷键表三节：「做题」（节头右边是做题快捷键开关；第一行是「快捷键作用于」，即题目定位；下面 8 个动作）、「划词标记」（5 个动作，外加两行只读的「删除标记 右键」「标记换色 ⇧右键」）、
  「通用」（工具栏的 6 个动作，末尾是只读的「关闭弹窗 Esc」）；行名就是快捷键表的 `name`。搜索框按行名筛（「快捷键作用于」不是快捷键，跟着「做题」一节一起显示、一起藏；页顶的「做题时隐藏快捷键提示」一直显示）；「按键查找」等用户按一个键，只留下用这个键的那一行。
  「全部恢复默认」先在搜索框那一行下面问「把改过的 N 个键恢复默认？」，恢复后给「撤销」。
  变灰的动作照样占着键位：录键撞上别的动作（不管变没变灰）时在这一行下面问「X 已被「Y」占用」（「取消」/「改过来」），点「改过来」在同一次保存里把对方置为未设置，随后说「「Y」已变成未设置」并给「撤销」。
  每行的「恢复默认」只在改过时出现，点了要恢复的默认键被别的动作占着时同样问一句。录入时裸按 ⌫ / Delete 把这一行设为未设置。录入框录的是 `Ctrl+Alt+Shift+Meta+<KeyboardEvent.code>` 的子集（字母、数字、F1–F12，
  加上快捷键表「可用的特殊键」里的方括号、方向键、Delete、Backspace 和常用符号键；不收空格、Tab、回车，也不收 Esc，带修饰键的 Esc 录到时提示「Esc 留给关闭弹窗」），只改当前平台那份；
  拒绝和任何别的动作重复（说出被哪个动作占了），拒绝系统常用键（mac 的 `⌘` + A/C/H/M/N/Q/T/V/W/X/Z 和重做 `⇧⌘Z`，Windows / Linux 的 `Ctrl` + 同样的字母、重做 `Ctrl+Y` / `Ctrl+Shift+Z`、`Alt+F4`）。唯一的例外是动作自己的默认键就是它：「撤销标记」默认 `⌘Z` / `Ctrl+Z`，只在没打字时生效（`isSystem(shortcut, mac, id)`，`settings.rs` 同一条）。
  老文件里没有、新版才加的动作，默认键已被文件里别的动作占了时，新动作在那个平台置为未设置，不让整份校验失败、回落默认（`normalized`）。
  老文件里别的动作存着带 Esc 的键：当作没存过，回到默认键，默认键被占时同样置为未设置；旧的 `shortcuts.escape` 开关和 `keys.closeLayer` 不认，下次写盘时消失（`normalized`）。
  录入时单按 Esc 是取消录入。
  **第二版设置文件的升级**（WP-86 #1）：第二版把划词的三个键存在 `highlight.toggleKey` / `colorKey` / `markKey`（两个平台共用一份）。
  读到它们且文件里还没有第三版的同名动作时，旧键写进对应动作（旧键优先）；别的动作和它撞上的置为未设置（空串），设置页面显示「未设置」。
  旧键在某个平台上是第三版才列进去的系统常用键时，那个平台用默认值；旧键写法不对时整份回落默认（和第二版一样）。见 `settings.rs` 的 `adopt_v2_keys`，
  `tests/fixtures/v2-settings-custom-keys.json`（第二版真实格式）和 `v2-settings-migrated.json`（迁移结果，JS 测试拿它断言按 `S` 不收藏）锁住。
  快捷键表、可用的特殊键、系统常用键都在 `shared/shortcuts.json`，`shortcuts.rs` 用 serde 读，格式不对当场报错（不回落成空表）；落盘校验和录入框查的是同一份。

| 设置 | 默认 | 范围 |
| --- | --- | --- |
| 划词标记（「划词标记」页标题行右边的总开关） | 开 | |
| 标记方式 | 松手就标 | 松手就标 / 按 H 标（选项上写的是当前的标记键，标记键未设置时写「按键标」） |
| 标记配色（3 种） | `#ffd8a8` `#c3f0c8` `#ffc9de` | 小写 `#rrggbb`（界面上点色块，从 8 种预设色里挑，或点「自定义…」用系统取色器） |
| 在解析页显示 | 开 | |
| 保存 | 开 | 开关，存盘是 `remember`。开着就是永久保存，标记不自动过期；关掉不读不写文件，已存的不删。要删用「清除全部标记…」 |
| 解析展开方式 | 跟随粉笔 | 跟随粉笔 / 全部展开 / 全部折叠 |
| 左右分栏 | 关 | 窗口内容区宽到 1280 像素才分栏，门槛固定（`page/init.js` 的 `SPLIT_MIN_WIDTH`），不给设置 |
| 左栏宽度 | 64% | 30%–70%，步长 1 |
| 做题快捷键（「做题」一节节头的开关） | 开 | |
| 快捷键（每个动作） | 快捷键表的默认（见下） | 快捷键或未设置，mac / Windows·Linux 各一份 |

**加一个设置项要改的文件**（以有几种取值的设置为例，开关用不到其中和取值规则有关的部分）：

1. `src-tauri/src/settings.rs`：对应的结构体加字段和默认值。有取值范围的，在顶上加常量，`validate` 按它查（拒绝的原文照设置页面上的字写），`rules()` 把它发给设置页面。旧文件没有这个字段时按默认补，不用另写迁移。
2. `tests/fixtures/default-settings.json` 加默认值；有取值范围的同时改 `tests/fixtures/settings-rules.json`。Rust 测试逐字比对，漏改就红。
3. 设置页面那一页的文件（`toolbar/settings-mark.js`、`settings-review.js` 或 `settings-keys.js`）：`build` 里搭控件，选项从 `ctx.rules()` 来、只配界面上的字；`paint` 里按设置画；改动用 `ctx.change(组, 改法)` 交给主文件。主文件、页面运行时（`page/runtime.js`）和两条设置命令都整份传设置，不用改。
4. 用这个设置的粉笔页面脚本（`page/init.js`、`page/highlight.js` 或 `page/question-actions.js`）：从页面运行时的 `window.__fenbiSettings` 拿设置、订阅变化。
5. 测试：`src-tauri/src/settings/tests.rs` 补「旧文件没有这个字段照样读、别的设置不丢」，有取值范围的加进 `every_value_the_rules_offer_can_be_saved_and_nothing_outside_them` 和 `a_rejected_save_names_things_the_way_the_settings_page_does`；JS 在 `tests/js/feature-settings.test.mjs`（整个设置页面）或 `settings-pages.test.mjs`（单独一页），以及用它的粉笔页面脚本的测试。
6. 文档：上面的表加一行；样子写进 `DESIGN.md`「设置页面」；新词进 `GLOSSARY.md`。

**浏览器自带按键**（WP-126，`shortcuts.js` 的 `nativeBlocked` / `guardNative`）：WebView 自己会响应、会打断刷题的键，粉笔页面（`init.js`，装在域名判断之前）和工具栏 / 设置页面（`toolbar.js`）都只调这一份规则，不各写一套。
屏蔽一直开着，设置里没有开关（理由见 ADR 0007）；存过旧开关 `shortcuts.blockBrowserKeys` 的设置文件照样读，这个字段不认，下次写盘时消失（`settings.rs`）。
兜底挂在 `document` 的捕获阶段，晚于 `window` 捕获阶段的快捷键处理（工具栏、划词、题目快捷键、设置页面录入框），所以用户绑的快捷键先执行、录入框照常录；没人处理的才 `preventDefault`（例如本题没有标记时的 `⇧⌫`，以前会漏给 WebKit 去前进）。只认 `isTrusted` 的按键。
按键处理器判断「站点或别的处理器处理过没有」一律用 `__fenbiKeys.handled(e)`，不直接看 `defaultPrevented`：兜底的 `preventDefault` 不算，站点之后再 `preventDefault` 才算（`tests/js/browser-keys.test.mjs` 有守卫测试；测试替身 `press` 按 window 捕获 → document 捕获 → 目标 → document 冒泡 → window 冒泡的真实顺序调用）。
没在打字时拦 `Backspace`（带不带修饰键）和 mac 的 `⌘←` / `⌘→` / `⌥←` / `⌥→`，打字时它们是删字、跳行首尾，照常交给输入框；打字时也拦的：Windows / Linux 的 `Alt+←` / `Alt+→`（原生后退 / 前进），`F5` / `Ctrl+F5` / `Shift+F5`、`⌘⇧R` / `Ctrl+Shift+R`（原生强制刷新，会绕开自定义刷新键和笔记防离开提示），`⌘P` / `⌘S` / `⌘O`（Windows / Linux 是 `Ctrl`）、`Ctrl+U`、`F7`。
`⌘F`、缩放、空格、剪贴板、撤销重做不在里面。核查过的同源入口：Tauri 2.11 默认菜单（`tauri::menu::Menu::default`）只有应用、文件、编辑、视图、窗口、帮助几项，没有后退 / 前进；
触控板双指滑动后退（WKWebView `allowsBackForwardNavigationGestures`、WebView2 `IsSwipeNavigationEnabled`）在 wry 里默认关，Tauri 没有打开它的入口。

快捷键表的默认键位（mac / Windows·Linux）：工具栏见上一节；显示 / 隐藏划词标记 `V`、切换标记颜色 `C`、标记文字（按键模式下）`H`、
清除本题划词标记 `Shift+⌫` / `Shift+Delete`、撤销上一步划词标记 `⌘Z` / `Ctrl+Z`；收藏 / 取消收藏 `S`、写笔记（解析页）`N`、打开草稿 `D`、标记本题（题号旁）`M`、展开 / 折叠解析 `E`、
上一题 `K`、下一题 `J`、打开 / 收起答题卡 `A`；关闭草稿、大图与弹窗 `Esc`。

**为什么划词和题目快捷键默认是单键**：工具栏的六个默认键位全带 `Cmd` / `Ctrl` / `Alt`（撤销照系统习惯用 `⌘Z` / `Ctrl+Z`）；mac 的系统快捷键都带 `⌘`；
做题页自己的脚本里不处理字母键（见「已验证的站点事实」里 2026-11-28、2026-11-29 对做题页脚本的核对：`keydown` 只有弹层的 Esc、方向键和视频播放器）；
焦点在输入框里时 `highlight.js`、`question-actions.js` 一律放行，不影响打字。少按一个键，符合「交互要顺手」。
不默认用方向键翻题：选完答案焦点停在选项的单选框上，方向键会改选项。

### 做题页的划词标记

`page/highlight.js` 是独立的注入脚本，按页面脚本包的清单和 `init.js` 等一起拼进 `initialization_script`，
每个粉笔页面都带；它在每次操作时按当前路径判断是不是做题页（站点是 SPA，换页不重载），不是就什么都不做、不拦。
做题页写死成真实页面上核实过的两种：`spa.fenbi.com` 上的 `/ti/exam/exercise/<id>` 和 `/ti/memorize/<id>`，路径必须正好带一个 id
（允许结尾的 `/` 和查询串；别的粉笔子域、没有 id、多一级子路径都不算），见「已验证的站点事实」。
设置里开着「在解析页显示」（默认开）时，练习的解析页 `/ti/exam/solution/<id>` 也算：和练习页同一个 id、同一份标记（`exercise:<id>`），
做题时的标记照样画出来，也能接着标、删、换色，存回同一份练习。解析页上只在选择题（`app-solution-choice`）里生效，理由见 ADR 0004「第三版」；这条题型限制只在页面侧执行（`usable()`），
Rust 看不到页面结构，只校验记录是数字、容量不超；非选择题的记录留在待恢复里原样随整份写回。
同一份练习在练习页 ↔ 解析页之间换视图（练习键不变）时不重新读档：页面此刻的整份标记连同「还有没发出的改动」带到新视图，
等在路上那笔写结算后照旧单飞写出（WP-87 #1：第一笔回执还没到时重新读档，会读回旧快照、丢掉之后新标的、复活之后删掉的）。「清除全部」清掉带过来的这份。

| 操作 | 条件 | 效果 |
| --- | --- | --- |
| 拖选后松开左键 | 标记方式是「松手就标」，有选区 | 按当前笔色标记、取消选区，并吞掉紧跟着的那次 `click`。选区两端不在同一道题（`app-ti`）里、或有一端在题外（例如全选）时不标、不拦，选区留着 |
| 标记键（默认 `H`） | 标记方式是「按 H 标」 | 有选区就标（选区正好是已标的一处时换色）；没有选区、鼠标停在一处标记上就给这处换色 |
| 右键 | 点在一处标记上，且命中的元素就在这处标记所在的题（`app-ti`）里、不在弹层里 | 删掉这一处，`preventDefault` 不弹菜单，取消选区（macOS WebKit 发 `contextmenu` 前会先选中右键处的词）；别的情况什么都不做 |
| `Shift` + 右键 | 同上 | 这一处换下一种颜色（3 色循环）。按下时就 `preventDefault` 那次 `mousedown`：WebKit 把 Shift+按下当成「把选区延伸到这里」，会从上一次单击处拉出一片原生选区（WKWebView 实测）；所以 `mousedown` 监听不能是 passive |
| 切换标记颜色键（默认 `C`） | | 之后新标的用下一种颜色 |
| 显示 / 隐藏键（默认 `V`） | | 清空 / 写回那条 `::highlight()` 样式，3 组高亮一直登记在 `CSS.highlights` 里、标记数据留着；隐藏时右键、换色、清本题、撤销不生效，主动标记（松手或标记键）会自动恢复显示 |
| 清除本题标记键（默认 mac `Shift+⌫`、Windows / Linux `Shift+Delete`） | 有当前题（页面上标出的那道，它上面没开草稿纸；做题快捷键关着时是鼠标所在的那道 `app-ti`） | 清掉这道题的全部标记（含存着、暂时没画出来的）；页面上一个 `app-ti` 都没有（站点改版或题目还没画出来）时只清本页画着的，不写盘 |
| 撤销键（默认 `⌘Z` / `Ctrl+Z`） | 没在打字、不在弹层 / 草稿纸上 | 回到上一步（标记、删除、换色、清本题都算一步；每份练习内存里留 20 步，只存数字记录；换练习、清除全部、读档回来时清空——跨过读档撤销会和读回的存档对不上、可能删掉存档）；没得撤时只提示、不 `preventDefault` |
| 按住 `⌥` / `Alt` 拖选 | 「松手就标」 | 不标，保留原生选区 |
| 系统复制键（`⌘C` / `Ctrl+C`） | 刚松手标完、选区为空、没在打字 | 捕获阶段把刚标的那个 Range 塞回选区、不拦，浏览器照常复制；等到 `copy` 事件再清选区（macOS 上菜单的复制命令要绕 UI 进程一圈才回到页面，不能下一拍就收），等不到 1 秒后收（不调 `toString()`） |

- **回应**：`V`、`C`、清本题、撤销经 `page_hint` 在工具栏上回一句（见「工具栏与快捷键」）。
- **草稿纸让路**：草稿纸（`<app-draft>`）挂在题目里、整幅盖在题干上，`shortcuts.js` 的 `inLayer` 把它当弹层：在草稿纸上右键、鼠标指着草稿纸按清本题 / 标记键 / 撤销都不动（WP-96 修的真 bug：以前会删掉底下题干的标记）。
- **字色**：每种标记颜色按亮度（0.299r + 0.587g + 0.114b < 145）配白字，否则深字。

- **隐藏不拿掉登记**（WP-84 第 6 点「按 V 不生效」的根因）：WKWebView 从 `CSS.highlights` 里 `delete` 一组高亮之后不重画那些文字，
  标记一直留在屏幕上（应用内核实测：登记表从 4 组变成 0 组，底色不消失；改写样式立刻重画；从一组 Highlight 里删一个 Range 会重画）。
  所以几组高亮第一次标记时登记一次、之后一直登记着，隐藏和关掉划词都是清空 `::highlight()` 样式。`highlight.test.mjs` 的「WP-84 #6」锁住这一点。
- **画法**：只用 CSS Custom Highlight API。3 个 `Highlight` 各管一种颜色（`fenbi-mark-1..3`），
  悬停的那一处另外登记进优先级更高的 `fenbi-mark-hover`，只加一条下划线。第一次标记时往页面加一条
  `<style data-fenbi-wrapper="highlight">`，里面只有这 4 条 `::highlight()` 规则（颜色改了就重写它）；不插别的元素、不改站点节点。
- **颜色**：默认 `#ffd8a8`（浅橙）、`#c3f0c8`（浅绿）、`#ffc9de`（浅粉），可在设置里改；文字固定成 `#1f2328`。
  默认色避开站点的蓝色选中态和站点自带划线库的 `#ff9` 黄；字色固定是为了站点切深色主题时照样读得清。
- **为什么标完要取消选区**：浏览器把选中态画在自定义高亮上面，选区不取消就看不见标成了什么颜色。
- **为什么松手标记要吞掉 click**（借鉴 #11 提议人 fork 的 `suppressClickFor`）：拖选的起止点落在选项上时，浏览器松手后会对它们的公共祖先发 `click`，
  站点会当成点了选项。只在**这次手势拖出来的选区真的标上了**时吞掉紧跟着的那一次（`window` 捕获阶段 `stopImmediatePropagation`），下一次按下鼠标就复位；
  按下时记下选区边界，松手时选区没变（比如站点按钮用 `mousedown.preventDefault()` 保住了旧选区）就不标、不吞。
  单击选项没有选区，不标、不吞。双击选中一个词也会标上它，第二下 click 被吞掉。
- **为什么右键要核对命中的元素**：标记是按屏幕坐标找的，盖在标记上面的站点弹层按钮被右键时坐标也落在标记上。
  所以还要求 `event.target` 在这处标记所在的 `app-ti` 里，且不在弹层里（`role=dialog` / `aria-modal` / `<dialog>`，
  或标签名、class 带 modal / dialog / popup / overlay——实测站点有 `login-web-modal`、`fb-qrcode-login-modal`、`buy-member-app-popup`）。
  焦点在弹层里时显示 / 隐藏、切换标记颜色、标记键、清除本题划词标记键也一律放行。几个划词键只认 `isTrusted` 的按键。
- **为什么右键删除**：「悬停再按删除键」要两步，右键一步到位；只在点中标记时拦，不在标记上的右键菜单照常。
- **一处标记只属于一道题**：跨题的标记会让「清当前题」误删或删不掉，所以页面上认得出 `app-ti` 时，起点必须落在某道题里、终点在同一道题里，跨题和全选这类两端在题外的选区都拒绝；认不出（站点改版）时不做这道检查（这时的标记算不出题号，不存盘）。
- **鼠标位置只认用户真的移动的，离开内容区就忘掉**：用页面运行时记的鼠标位置，只认 `isTrusted` 的 `mousemove`，页面脚本造的鼠标事件挪不动悬停和清本题落在哪道。
  工具栏是另一个 WebView，鼠标移过去或窗口失焦时内容区还留着键盘焦点：收到 `relatedTarget` 为空的
  `mouseout`（鼠标离开这个 WebView）或 `blur` 时运行时忘掉指针、划词撤掉悬停，之后悬停换色不生效，直到鼠标再移回来。清本题在做题快捷键开着时认的是 `question-actions.js` 的当前题，不看指针；做题快捷键关着时才看指针，这时鼠标离开内容区也不生效。
- **不拦的情况**：焦点在文本框、文字类输入框、可编辑区域里（单选框、复选框不算，选完答案焦点停在选项上照样能标），或在站点弹层里；
  修饰键和设置的不全等；输入法组字中；按住不放的自动重复。只有真的生效时才 `preventDefault`。
- **按练习落盘**（2026-11-28 用户授权放开，仅限划词标记；登录态照旧不落盘）：Rust 的 `marks.rs` 存在数据目录（同上，debug 构建在 `dev/`）的 `practice-marks.json`，
  按练习分条（`exercise:<id>` / `memorize:<id>`，练习和背题同 id 也分开），每条是 `[第几道题, 题内起点, 题内终点, 颜色]` 加最后修改时间，
  不存选中的文字。题内偏移 = 这道题里所有文字节点长度之和（`TreeWalker` 数长度，不取文字），元素边界（三击整段）按「第 offset 个子节点之前」算。
  粉笔页面只拿到 `read_practice_marks` / `write_practice_marks` 两条命令：权限 `allow-practice-marks` 单独一份 capability
  （`capabilities/practice-marks.json`，`remote.urls` 只有 `https://spa.fenbi.com`，只给 main WebView），不挂在整个粉笔域的 `default` 上。
  练习由 Rust 从调用方 WebView 的当前地址认定（`marks.rs` 的 `practice_of`，和页面运行时 `page/runtime.js` 的 `PRACTICE_PATH` 同一条规则，
  `tests/fixtures/practice-urls.json` 锁住两边，含主机大小写、显式 443、点路径段、userinfo 这些规范化行为）。两条命令带上页面**发起时**的练习键，只作声明：
  和地址所指的不一致（请求在路上时站点 SPA 换了练习、或地址已不是做题页）就拒绝、回 `"moved"`，不读写地址所指的另一份。
  读回 `[代次, 实际读的练习, 标记]`，页面核对练习键后才用。写入整份替换当前练习，Rust 校验每条的结构（起点 < 终点、颜色 < 3、题号和偏移有上限）、
  单个练习最多 500 处、整个文件最多 2 MB（启动读文件也按 2 MB 封顶），超限拒绝、文件不动。
  - **存储代次**：读回的代次，写入时带上。「清除全部标记」由 Rust 删文件、代次加一，再 `eval` `window.__fenbiClearMarks(新代次)`：
    页面清掉画着的、待恢复的、待保存的，作废还在路上的读取；清除之前发出、之后才到的写入 Rust 按旧代次拒绝（回 `"stale"`，页面不当成失败）。
  - **写失败**（超限、磁盘）：页面上的标记留着，Rust 让工具栏的状态位显示一句「标记没保存上：……」（`toolbar.js` 的 `__fenbiShowError`），
    不往粉笔页面插任何东西；每次写都是整份，下一次改动自然连同没存上的一起重试。
  - **写入单飞**：每个页面同一时间最多一笔写在路上。在路上时的改动只记「有没发出的改动」，回执到了（成功、失败、被拒都算）
    再按页面**此刻**的整份标记发下一笔——连改几次只发最新一份，不会有回执乱序、旧快照盖新快照；删光（空列表）、换色都按整份原样表达。
    存档还没读回来、过渡期、地址刚变还没切换时先不发，读回来、过渡结束（下一次检查）时主动补发。
  - **被 `moved` 拒的写直接丢掉**，不留、不重试、不和读档合并；换练习时没发出的改动也一起丢。回到那份练习时**磁盘存档是唯一真相**，
    读回什么就画什么。代价：改完不到一次写盘往返就换练习的那一笔会丢（ADR 0004 写明并接受）。之前「按练习留着被拒的改动、回来合并重试」
    在回执晚到、乱序时会让删掉的标记复活、后标的被旧快照盖掉（第 3 轮审查），所以删掉了。
  - 「保存」关着（`remember` 为 false）时脚本一条命令都不发，Rust 那边也不碰文件；**启动时也不读**。重新打开时（设置保存后）才读文件。标记不自动过期。
    「清除全部标记」关着时照常可用。
- **恢复**：进入一份练习时先读回存着的，题目画出来之后按偏移重建 `Range`。题目或文字还没画出来、偏移对不上的都留在「待恢复」里，
  题目里的节点或文字变了（`MutationObserver`）才再找一次，同一道题的多条共用一次文字节点扫描；静置、鼠标移动都不扫。**不写盘**——站点常常先挂空的 `app-ti`、过一会儿才填文字，一次没找到就写回会把存档抹掉。站点真改了某道题（文字变短）的那一条不画、一直留在存档里，直到用户清除全部标记。
  读回来之前新标的先记着，读回来后和存着的按位置合并再整份写回（读回来之前看不到存着的，不能当成删了）；没有没发出的改动时界面就是读回来的那些。读失败就不写。
- **换页、站点重绘**：每次操作、鼠标移动、页面滚动、浏览器前进后退（`popstate`）和页面运行时通知换页时先检查一遍；
  站点 `pushState` 换页后下一个任务里就切换，静置不动也会。练习变了就清掉页面上的标记、读新练习的。
  **过渡期**：地址变之前看到的题目（`app-ti`）如果还挂在页面上，那是上一页的；在它们全部卸下、或出现了新题目之前，不恢复、不标、不删改、不写盘，
  免得把新练习的存档画到旧题目上、在旧题目上一右键删掉新练习的记录。新题目先出现、旧的晚卸下时，旧的不算题号，在旧题目上拖选也放行（不画、不吞 click、不写）。
  站点在改地址的同一刻就换好了题目时，换上的不在「地址变之前看到的」里，照常恢复。
  「看到的题目」在过渡期里也照常更新：A 换视图（练习页 ↔ 解析页）的过渡里 A 新视图的题目挂上了、下一次检查之前地址又切到 B 时，
  这些题目算上一页的，B 的题目挂上之前不画 B 的标记、在它们上面清本题或拖选都不改 B 的存档（WP-91）。
  A 新视图的题目挂上和地址切到 B 落在同一个任务里时，观察器回调交付时地址已是 B、来不及记下它们（WP-94）：
  所以上一次换页还在过渡中又换页时，此刻挂着的题目一律算上一页的，等新题目出现才算换好。代价是这种连环换页里
  站点若在改地址的同一刻就换好了 B 的题目，会停在过渡期、要刷新一下才能标（宁可晚画，不写错练习）。
  用户自己点或按键换页前，鼠标移动和按键都会先跑一次检查、结束上一次过渡，所以只有站点自己连环跳转才会碰到。
  站点 SPA 换练习时复用同一批 `app-ti` 节点、只换里面的字（推测不常见，真实页面没核实）的话，会一直停在过渡期，要刷新一下才能标。
  同一份练习里节点被站点摘掉或换掉的那几处退回「待恢复」，按偏移重新画到新节点上。
  认失效时拿标记那一刻记下的四个边界比对，而不是只看范围塌没塌：Chromium 摘节点时把落在里面的边界挪到父节点，
  跨段标记的一端被换掉后范围不塌、两端也都还在文档里。
- **不读题目数据**：只看选区的边界和文字节点的长度，不调 `toString()`。测试替身的 `Range` / `Selection` 被读文字时直接抛错。
- 浏览器没有 `CSS.highlights` 时脚本开头就返回，不加监听、不加样式、不调命令。

### 题目快捷键、Esc 关弹层、答案展开方式

`page/question-actions.js` 是独立的注入脚本（清单里排在 `highlight.js` 后面），只在 `spa.fenbi.com` 上生效。
它做的都是「替用户点一下粉笔页面上已有的按钮」，这是 `AGENTS.md`「允许的例外」第二条，理由与范围见 `docs/adr/0005-快捷键替用户点粉笔页面上已有的按钮.md`。

| 动作（默认键） | 作用在 | 点什么 |
| --- | --- | --- |
| 收藏 / 取消收藏 `S`、打开草稿 `D`、标记本题（题号旁）`M` | 鼠标指着的那道或当前题（`app-ti`，看「题目定位」，见下） | 这道题标题右边的 `.title-right .collect` / `.draft` / `.mark` |
| 展开 / 折叠解析 `E` | 同上 | 这道题的 `app-result-common .toggle-btn` |
| 写笔记 `N`（解析页） | 同上 | 这道题「笔记」一节的 `app-solution-note textarea.solution-note-editor`：点一下（站点进入编辑）再把焦点放进去；解析折叠着先点箭头展开，等 200 毫秒动画再点 |
| 上一题 `K` / 下一题 `J` | 当前题；题目定位选「鼠标指着的题」时是按滚动判断的那道（不看鼠标） | 不点按钮：把那道的上一道 / 下一道 `scrollIntoView` 到顶上（系统设了「减少动态效果」时不用平滑滚动），「当前题」下并把它定为当前题（焦点环跟着走）；上一题时那道的开头已经滚过去了，先回到它的开头。连按从上一按的目标接着数；目标还没滚进视口的 1 秒内不因「看不见」作废 |
| 打开 / 收起答题卡 `A` | 页面 | 底部 `app-answer-card .answer-card-tag` |
| 关闭草稿、大图与弹窗 `Esc` | 页面 | 依次找看得见的放大图 `.image-preview-operations .close`、提问老师 `.close-button`、`app-modal-html` / `app-modal-member` 的 `.modal-close`、确认弹窗 `.btn-cancel`、草稿 `.tool-item.exit`，点第一个；焦点在笔记框里时让它失焦（站点的笔记框失焦时内容没改就退出编辑，改了就留着「保存 / 取消」，不丢字） |

- **题目定位**（`shortcuts.locate`，理由见 `docs/adr/0010`）：单题动作（收藏、草稿、标记本题、解析、笔记、划词的「清除本题标记」）作用在哪道。
  - `mouse`（默认，旧设置文件没有这个键也是它）：鼠标指着的那道（`questionAtPointer`：按最后一次 `mousemove` 的位置 `elementFromPoint`，再 `closest("app-ti")`，指着吸顶的题号行也算；换页过渡期间上一页留下的题不算）。鼠标位置用页面运行时记的那份：只认 `isTrusted` 的 `mousemove`，`mouseout` 的 `relatedTarget` 为空（移到工具栏 WebView、窗口外）或窗口 `blur` 时忘掉。没指着题时提示 `hoverQuestion`。不加 `data-fenbi-current`、不画焦点环；点题不起作用。上一题 / 下一题从 `readingQuestion` 数（翻题途中的 1 秒内从翻到的那道接着数）。读长题到一半按 `E` 收起照样把开头滚回顶上，再按 `E` 看鼠标底下是哪道。
  - `current`：当前题，见下。
  - 划词的「清除本题标记」经只读的 `window.__fenbiCurrentQuestion` 拿同一道（鼠标定位下是指着的那道，「当前题」下是标着的那道；做题快捷键关着时它返回 `undefined`，划词照旧看鼠标指着的那道）。
  - 设置里切换时，页面在收到推送时当场重画：换成「当前题」焦点环马上出现，换回「鼠标指着的题」马上撤掉。
- **当前题**（题目定位选「当前题」时；`currentQuestion`，WP-165，理由见 `docs/adr/0005` 的补充和 `docs/adr/0009`）：
  - 平时按滚动判断（`readingQuestion`）：从上往下找第一道在顶栏（72 像素）下方还露着至少一半的题，比视口高的长题按露出半屏算；只剩一小截露在顶栏下面的上一道跳过。一道都不够格就没有当前题。
  - 用户点了某道题（可信的、完成了的主键 `click`，题里任何地方；触屏滑动、按下后取消的手势不算）：当前题就是那道，作废的条件和快捷键操作过的一样（见下）。
  - 换页过渡：地址变了以后（页面运行时通知换页，或用到题目时自己看到地址变了），上次看到的那批题算上一页的，在它们全部卸下或 3 秒过去之前不认（新画出来的题照常认），收藏、标记不会写到上一页的题上。和划词的过渡期故意不同（划词没有超时），理由见「页面运行时」。
  - 点过、用快捷键操作过、翻到的那道留作当前题，用户自己滚动（可信的滚轮、触摸、在题外按下鼠标或手指——例如拖滚动条、翻页键）、点在题外、整道滚出屏幕、地址变了、题目被换掉时作废。留着它是因为收起长题的解析后页面变短，按滚动判断会换成下一道，再按就收不回来。在题里按下鼠标不算滚动：接着的点击会选这道，不先作废，焦点环就不会在按下和松开之间闪到别的题上。
  - 鼠标悬停不参与。
- **焦点环**（ADR 0009，规范见 `DESIGN.md`）：开着做题快捷键、题目定位选「当前题」时，当前题身上加不带值的 `data-fenbi-current`，注入样式在 `app-ti[data-fenbi-current]` 设 `position: relative`，用 `::before` 绝对定位贴着卡片边画（`z-index: 111; border-radius: 8px; pointer-events: none`），`box-shadow: inset 0 0 0 1px rgba(60, 124, 252, 0.25)`：粉笔标准蓝 `#3c7cfc` 的 1px 淡线，不铺底色、没有柔光和动画。四边由 `ringEdges` 在每次画的时候量：解析页一题一张白卡 `.questions-single-container`（圆角 8、`overflow: hidden`，题目在卡里上下各留 12 / 16px、左右贴齐），当前题在这种卡里时取题目到卡片四边的距离写成负值（解析页是 `top: -12px; right: 0; bottom: -16px; left: 0`），环正好落在卡片的圆角和裁切边上；不在这种卡里（材料题）四边都是 `0`。量出的值只写进同一条注入样式，不往页面加属性。层级 111 照粉笔的层级变量定：不设层级时环的上边会被解析页对错渐变头（`.ti-container::before`）和材料题吸顶标题栏（110）盖住；111 仍低于粉笔的题目弹窗（120）、草稿（130）、顶栏（200）和弹窗。不用 macOS 10.15 老内核不认的 `color-mix()`、`:has()` 或 `inset` 简写。题目定位换成「鼠标指着的题」或关掉做题快捷键后撤掉属性并清除焦点环样式。按键直接认标着的那道（`committed`），单题动作还要求它看得见（`actionTarget`）；标着的那道不算数了（滚出屏幕、被换掉、换页、属性被改掉），这一下只把焦点环挪到新的当前题、不点、不提示；读长题到一半按 `E` 收起后把这道题的开头滚回顶上，300 毫秒和 1.5 秒后各再看一次（试卷类上面的题晚一点才跟着收起）。滚动、窗口大小变了在下一帧重画，另外每 400 毫秒（跟答案展开方式的扫描一起）看一眼，跟上站点换题、展开收起。
- **已知限制（2026-11-30 用户拍板接受，WP-165 选项 B）**：
  - 标着的那道刚失效、第一下按键把标识挪到新题后，如果在下一帧画面刷新前（约 16 毫秒内）又按了第二个单题键，第二下会作用在新标住的题上，那时新标识还没真正画到屏幕上（WP-174）。
  - SPA 换页后，上一页的题滞留超过 3 秒且新页还没有题时，旧题会重新被认（WP-175，站点实际滞留时长未在真实页面核实）。
  - 写错的只是收藏 / 标记本题，再按一下能撤回。要修的话，方向见 WP-174 / WP-175：按渲染帧放行单题动作；旧题到期也不恢复。
- **回应**（`page_hint`）：鼠标定位下鼠标没指着题 → `hoverQuestion`；「当前题」下屏幕上没有当前题 → `noQuestion`；第一题按 `K` / 最后一题按 `J` → `firstQuestion` / `lastQuestion`；真点了收藏 / 标记按钮 → `collected` / `flagged`；点了折叠箭头、箭头不在视口里 → `solutionToggled`（值 1 是展开、0 是收起）。题上没有那个按钮时保持安静。
- **不触发的情况**：不是用户真的按的键（`isTrusted` 为 false，页面脚本造的事件）；设置里做题快捷键关着（只管题目快捷键，Esc 照常）；焦点在输入框、文本框、可编辑区域里（Esc 在笔记框里除外）；
  焦点在站点弹层里，或有弹层开着（Esc 除外，免得点到弹层背后那道题）；输入法组字中；按住不放的自动重复；修饰键不全等；
  这个文档还没收到 Rust 推来的设置。这道题上没有那个按钮（例如没开「标记」的练习、做题页没有笔记框）就不点、不拦。只有真的点了才 `preventDefault`。
- **Esc 在冒泡阶段最后看**：站点的放大图自己处理 Esc（CDK 弹层的 `keydownEvents`，会 `preventDefault`），这时不再重复关；
  站点不处理的（草稿、提问老师弹窗等）才去点关闭按钮。题目快捷键在捕获阶段看（站点做题页不处理这些字母）。
- **答案展开方式**：「全部展开 / 全部折叠」时每 400 毫秒（和设置变了、换页时）看一遍页面上的 `app-result-common .toggle-btn`：
  已经是想要的状态、点过的、用户自己点过的（可信的 click）记进一个 `WeakSet`，之后不再动；不是的点一次。
  一次只点一个，点完等这次点击对应的状态（class）真的变过来再看下一道（每 60 毫秒看一次，最多等 1.5 秒）：试卷类的解析点一道会连带改全部（站点的 `toggleAllQuestionCollapse`），
  状态还没落地就看下一道，会把刚改好的又翻回去（WP-86 建议 1，站点改状态的实际延迟未在真实页面核实）。
  用户自己点的（可信的 click，或题目快捷键「展开 / 折叠解析」）按整组记：点之前记下每个箭头的状态，等用户点的那个状态落地（同样最多等 1.5 秒，期间不自动点），
  跟着变了的箭头都记成用户点过的。否则试卷类里用户点开一道、全组跟着展开，自动扫描随后又把全组折回去（WP-90 建议 1）。
  折叠与否看箭头上的 `toggle-btn-active`（站点模板 `ngClass {"toggle-btn-active": collapse}`）。设置换了就清空记录按新的重来；「跟随粉笔」时一个都不点。
  没用纯 CSS：站点的折叠是 Angular 动画写的行内 `height: 0; overflow: hidden`，用 `!important` 盖住会让站点自己的箭头失灵。
- 加进页面的只有两条样式和当前题身上的 `data-fenbi-current` 属性：`<style data-fenbi-wrapper="question-actions">`（`app-ti { scroll-margin-top: 72px }` 让上一题 / 下一题滚过去时题号不被顶栏挡住，题目定位选「当前题」时外加当前题的焦点环），和 `<style data-fenbi-wrapper="key-hints">`（按钮键位提示，由 `keyHintCss` 生成，画法见那一段的注释）。
- `tests/js/question-actions.test.mjs` 按站点组件模板摆替身页面，断言点了哪道题的哪个按钮、拦没拦；真实页面需要登录后核对（交付说明里列了步骤）。

### UI 裁剪

`init.js` 顶部有一组选择器常量（`UI_TWEAKS` 默认 `true` 总开关）。只注入 CSS，
不碰站点逻辑。站点改版时选择器失效的表现只是"该隐藏的没隐藏"，不影响做题。

七组规则，**按手法分类**，不能混：

| 常量 | 手法 | 用于 | 当前内容 |
| --- | --- | --- | --- |
| `HIDE_SELECTORS` | `display: none` | 整块移除、不留空间 | 活动横幅；`.member-area`（会员卡入口 + 悬停扫码卡片）；`#userlogout a.popover-content`（我的课程）；`i.paper-tag-help` |
| `COLLAPSE_SELECTORS` | 不可见且尺寸归零 | 顶栏这类需要"让出宽度"的 flex 子项 | `nav.fb-web-nav`（顶栏 tab） |
| `HIDE_CONTENT_SELECTORS` | 不可见但**保留原始尺寸** | 清空内容、留下留白 | 页脚三段 |
| `NON_INTERACTIVE_SELECTORS` | **保留可见**、只去掉点击 | 留着占位但不能再导航的入口 | `a.fenbi-icon-url`（logo） |
| `SHRINK_HEIGHT_CSS` | 改高度 | 压掉页脚过厚的留白 | `fb-web-footer` 高度 50% |
| `UPSELL_BLOCK_SELECTORS` | `display: none`，**单独成一条规则** | 站点正在显示开通入口的整块内容 | 解析页的视频块；申论会员内容块 |
| `splitCss(设置)` | 改布局：`@media (min-width: 设置的宽度)` 里的 grid，**带 `:has()` 守卫、单独一条 `<style data-fenbi-wrapper="split">`**，设置一变只重写它 | 解析页左右分栏 | 题目选项 + 答案统计条在左，解析视频 / 解析 / 考点 / 来源 / 笔记在右 |

把 `COLLAPSE_SELECTORS` 和 `HIDE_CONTENT_SELECTORS` 用反，就是踩过的坑：
前者必须让出宽度，后者一旦归零留白就没了。

**会员卡**（「职测会员卡 / 尚未开通」）的扫码弹窗是**悬停**出来的，但卡片就在
`.member-area` 内部（`article.buy-member-app-popup > fenbi-member-card`），
所以摘掉入口即可，不需要单独处理弹窗；结构常驻、靠透明度显隐，只注入 CSS 就够。

**解析页的开通入口**（用词见 `GLOSSARY.md`）只有一条规则：一块内容里，站点正在显示
开通入口，就把这一整块藏掉；没有开通入口就不动。包装层不读账号、不调站点接口，
因为站点已经把答案写在页面上——账号有权看时，它不渲染开通入口（旧组件是加 `hidden` 属性）。
所以选择器写成 `整块:has(显示着的开通入口)`：

- 视频块 `section.result-common-section`（`spa.fenbi.com/ti/` 的解析页），开通入口是
  `app-solution-video .member-container`；站点只对无权看的账号渲染它，所以不用 `:not([hidden])`；
- 旧解析组件的视频块 `li.video-item`，开通入口是会员遮罩 `.question-video-member`；
- 旧解析组件的申论会员内容块 `.member-solution-accessory`，开通入口是 `.nav-btn`（「立即开通」）。

第一条在真实页面上核对过；后两条只读过站点脚本的模板，没找到不替用户开始一次练习
就能进入的页面，**未核对**。选择器失配的表现只是那一块照旧显示。

会员看到的页面不变。不是会员但有单题观看权限的账号，站点对那道题不显示会员遮罩，
视频块照常显示。试卷列表顶上的图例「代表会员可享受此试题的视频解析」和卷子旁的
小图标**不裁剪**：它没有开通入口，会员靠它分辨哪份卷子有视频讲解。

> ⚠️ 这条规则必须**单独成条**，不能并进 `HIDE_SELECTORS`。不认 `:has()` 的旧 WebView
> （macOS 12.3 之前的系统 WebView）会把含它的整条规则作废，并进去就连累全部裁剪。
> 旧系统上的表现只是这两块照旧显示。`tests/js/page-tweaks.test.mjs` 盯着这一点：
> 带 `:has()` 的规则里，每个选择器都必须带 `:has()`。

**解析页左右分栏**（GitHub #10）：窗口宽度到 1280 像素时（固定值，不给设置；WP-96 从 1400 下调，依据见「已验证的站点事实」里 1280 时的内容宽度），每道题的 `.solution-choice-container`
改成两栏的 grid（左栏占比按设置，默认 64%）：左栏 `app-question-choice`（题目选项）接 `app-solution-overall`（答案统计条），
右栏 `app-result-common` 从题目顶端排到统计条下面，里面「解析视频 → 解析 → 考点 → 来源 → 笔记」保持站点原来的顺序。
窄了保持上下排；设置里关掉分栏时这条样式为空。分栏默认关着（WP-84），用户在设置里打开。

- **三块都在才分栏**：容器选择器是 `.solution-choice-container:has(> app-question-choice):has(> app-solution-overall):has(> app-result-common)`，
  任何一块改名或挪走（站点改版），规则就不命中，页面退回原来的上下排。不用 Angular 作用域哈希。
- **两栏都是 `minmax(0, Nfr)`**（N 按左栏占比，例如 `64fr` / `36fr`）：站点给所有图片设了 `max-width: 100%`，解析视频也会跟着栏宽缩放
  （1400 宽时 540×315 缩成 496×289），所以两栏都能缩，不会把卡片撑出去。
- 右栏的 `margin-top`（原本是和统计条之间的 20px）去掉，和题目顶端对齐。只改布局，不碰站点节点。
- **和开通入口那条规则一起生效不打架**：没开会员时视频块被藏掉，右栏从「解析」开始。
- 答对的题默认被站点折叠成一条「解析」（右上角箭头展开），这时右栏就是这一条，展开后照常排。
- 不认 `:has()` 的旧 WebView 上只是不分栏。

**刻意保留可见但不可点**：`a.fenbi-icon-url`（logo）。整块拿掉会让顶栏左端空一截，
而它原本跳 fenbi.com 首页，属于"离开刷题"的入口。做法是
`NON_INTERACTIVE_SELECTORS`（`pointer-events: none` + `cursor: default`），
鼠标点击与键盘 Enter 激活都会失效；`href` 仍在 DOM 里（本层只注入 CSS，不动站点节点）。

**必须完整保留**：`.header-content-logon`（登录按钮 / 用户头像 / 退出登录）。
用户菜单只藏了 `#userlogout a.popover-content` 这一条——账号行与「退出登录」都是
`div.popover-content`，不在这条选择器的作用范围内，所以退出登录照旧可用。

> ⚠️ 不要隐藏整个 header。登录按钮和用户菜单都在 `.header-content-logon` 里，
> 隐藏了就没法登录、也没法退出登录。

> ⚠️ 顶栏不能用 `display: none`。`nav.fb-web-nav` 带 `flex-grow: 1`，它占满剩余空间、
> 把右侧头像顶到最右；一旦脱离 flex 流，logo 和头像会挤到一起。
> 所以用"不可见但仍占位"。

> ⚠️ 选择器要**不带 Angular 作用域哈希**（`.member-area` 上是 `ng-tns-c38-0` 这类），
> 否则站点下次构建哈希一变就失配。

**CSS 文本有测试盯着，效果没测**：`tests/js/page-tweaks.test.mjs` 的裁剪用例只断言
注入的那份 CSS 里写了哪些选择器与手法——harness 没有 CSS 引擎，算不出真实效果。
真实页面上的表现按下面的「UI 裁剪怎么复核」人工核对。

### UI 裁剪怎么复核

CSS 选择器只能对着**真实页面**定，`pnpm check` 证明不了它们还命中。加或改选择器时：

1. 用 ego-browser 打开 `https://www.fenbi.com/spa/tiku/guide/catalog`（登录态），
   在 `page.evaluate` 里按 class 读 `getBoundingClientRect()` 与 `getComputedStyle()`，
   确认盒子、`href`、显隐；
2. 涉及时显时隐的元素（用户菜单、会员卡悬停卡片）要真的把鼠标移上去/点开，
   再读一次 DOM——它们的结构常驻，只看初始状态会误判；
3. 改完在 App 里人工过一遍「必须保护的用户流程」那条清单：登录、退出登录、
   切考试类型、搜题、进练习页都要照旧。

实测记录（2026-09-12，macOS，已登录）见下面「已验证的站点事实」。

---

## 目录结构

按使用方分：注入粉笔页面的、工具栏页面的、两个页面共用的、Rust 工程，各放一处（理由见 `docs/adr/0011`）。

```
.
├── AGENTS.md               # 面向 AI 助手的任务边界与验证要求
├── page/                   # 注入粉笔页面的脚本（页面脚本包）
│   ├── manifest.json       # 唯一清单：拼哪几个、什么顺序（每项带理由）、哪个只在 debug 构建拼、占位符
│   ├── runtime.js          # 页面运行时，排在最前：功能设置和几个脚本共用的公用件
│   ├── init.js             # 登录提示 + UI 裁剪 + 分栏 + 工具栏快捷键
│   ├── highlight.js        # 做题页的划词标记
│   ├── question-actions.js # 题目快捷键、Esc 关弹层、答案展开方式（点站点已有的按钮）
│   └── init-debug.js       # 只在 debug 构建拼进去的诊断片段
├── toolbar/                # 工具栏 WebView 的本地页面（平铺，pnpm build 整个复制到 dist）
│   ├── index.html          # 入口：样式表和脚本按这里的顺序加载（经典 <script>，测试照这个顺序拼）
│   ├── ui.js               # 最先加载：工具栏和设置页面共用的小零件（el、icon、button、show 等）
│   ├── toolbar.js          # 工具栏：按钮、状态位、开关设置页面；「关于」卡片的内容和检查更新
│   ├── toolbar.css         # 工具栏的样式
│   ├── feature-settings.js # 设置页面的主文件：设置的存取和保存队列、侧栏和切页、什么时候重画
│   ├── settings-mark.js    # 设置页面的「划词标记」页（每页只有 build 搭起来、paint 按设置重画）
│   ├── settings-review.js  # 「解析页」页
│   ├── settings-keys.js    # 「快捷键」页
│   ├── settings-about.js   # 「关于」页（卡片里的内容由 toolbar.js 画）
│   ├── settings-rows.js    # 各页共用：卡片、设置行、开关、分段选项、ⓘ 说明
│   ├── settings-notes.js   # 各页共用：紧贴一行的提示（报错、提问、撤销）
│   ├── settings-palette.js # 颜色弹层
│   ├── settings-recorder.js # 录键、查键、快捷键搜索
│   └── settings.css        # 设置页面的样式（颜色变量在 :root，工具栏也用同值的几样）
├── shared/                 # 两个页面共用
│   ├── shortcuts.json      # 快捷键表（数据），Rust 也读它
│   └── shortcuts.js        # 按键匹配和提示文字的规则
├── scripts/
│   ├── page-bundle.mjs     # 页面脚本包的 Node 这一侧：测试和 build-ui 按清单 / index.html 拼脚本
│   ├── build-ui.mjs        # 工具栏资源复制到 dist（共用脚本填好快捷键表）
│   ├── check-js.mjs        # 按目录给全部脚本做语法检查
│   ├── dev-run.mjs         # pnpm dev：关掉旧实例、增量编译、启动 debug 版
│   └── readme-shots/       # 重截 README 和发版说明的图（只在 macOS 跑，见「开发环境」）
├── package.json            # 只有 @tauri-apps/cli
├── tests/                  # JS 行为测试与模拟页面
└── src-tauri/              # 只放 Rust 工程
    ├── build.rs            # 读 page/manifest.json 生成脚本常量；按构建模式选授权；注册命令
    ├── permissions/
    │   └── wrapper-commands.toml   # app 命令的 ACL 声明
    ├── src/lib.rs          # 装配：建窗和两个 WebView、注册命令和插件
    ├── src/launch.rs       # 启动参数：跳转目标、窗口入口（默认值、环境变量覆盖、启动前校验）和诊断开关
    ├── src/login_state.rs  # 纯逻辑：凭证三态、Started/Finished 观察调度、路由分类
    ├── src/login_watch.rs  # 登录观察：观察线程、读 cookie、唤醒页面，登录相关的两个命令
    ├── src/window_fit.rs   # 窗口摆放：插件存记录，建窗时收进显示器工作区再摆上
    ├── src/toolbar.rs      # 双 WebView 布局、工具栏命令与状态（收起状态存盘）、调用方核对
    ├── src/js_calls.rs     # Rust 调两个页面里 window.__fenbi* 函数的脚本，每个函数名只写一次
    ├── src/page_bundle.rs  # 页面脚本包：按清单拼注入粉笔页面的脚本、填占位符
    ├── src/shortcuts.rs    # 快捷键表：读 shared/shortcuts.json，键位写法校验
    ├── src/settings.rs     # 功能设置：存取、校验、推给粉笔页面
    ├── src/marks.rs        # 划词标记按练习落盘
    ├── src/store.rs        # 四份数据文件（设置、标记、已看过的版本号、工具栏收起状态）的位置与原子写
    ├── src/update.rs       # 查新版：问 GitHub 最新版本号，记已看过的版本号
    ├── src/proxy.rs        # 系统代理发现：给一个地址，回该走的代理（检查更新用）
    ├── src/<模块>/tests.rs # 每个模块的测试（lib.rs 只做装配，没有测试）
    ├── src/main.rs         # 入口
    ├── capabilities/default.json   # 含 remote.urls 授权（release 也带）
    ├── capabilities/toolbar.json          # 工具栏 WebView 的命令授权
    ├── capabilities/practice-marks.json   # 只给 spa.fenbi.com：读写划词标记
    ├── capabilities/dev/           # 仅 debug 构建：回环地址与诊断命令授权
    └── tauri.conf.json
```


---

## 排查

诊断日志默认关闭，用环境变量打开：

```bash
FENBI_DEBUG=1 open -a 粉笔刷题
```

日志通过本地 beacon 送出（HTTPS 页面不能 `fetch` localhost，但 `Image` 请求放行）。
另开一个终端收：

```bash
python3 - <<'EOF'
from http.server import BaseHTTPRequestHandler, HTTPServer
import urllib.parse
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        p = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        print("BEACON:", p.get('m', [''])[0], flush=True)
        self.send_response(204); self.end_headers()
    def log_message(self, *a): pass
HTTPServer(('127.0.0.1', 8799), H).serve_forever()
EOF
```

已登录时（`[fenbi-wrapper]` 前缀是 Rust 的 stdout，`BEACON:` 是注入脚本送来的）：

```text
BEACON: login decision :: 1 pending
BEACON: login decision :: 2 logged-in
```

记录说已登录、实际已登出（观察到 `Absent` 后记录被纠正，页面弹框）：

```text
BEACON: login decision :: 1 pending
BEACON: login decision :: 2 logged-out
BEACON: open login modal :: logged-out
```

未登录启动，按钮稍后渲染：

```text
BEACON: login decision :: 1 pending
BEACON: login decision :: 2 logged-out
BEACON: login prompt cancelled :: button appeared
BEACON: open login modal :: logged-out
```

用户手动登录成功（页面重载或心跳观察到 `Present`）：

```text
BEACON: login decision :: 3 logged-in
```

会话失效 —— 所在页面立刻弹提示：

```text
BEACON: login decision :: 4 logged-out
BEACON: open login modal :: logged-out
```

已知现象：release 构建开 `FENBI_DEBUG=1` 对着回环地址上的 http 假站点排查时，工具栏快捷键（返回、前进、刷新、回题库）在页面上不响应。
`init.js` 按诊断开关放行回环地址、等 Rust 的第一次设置推送，而 Rust 只在 debug 构建才往回环地址推设置（`settings.rs` 的 `push_allowed`）。
只影响开发排查，不影响粉笔的 https 页面；对着假站点验证快捷键请用 debug 构建（`pnpm dev`）。

### 诊断信息刻意不记的东西

日志和 beacon 只带**事件、时间和路径**。完整 URL 的 query（`labelId`、试卷 id 等）
一律不发：那些字段会落到本机终端和文件里，属于不必要的用户信息扩散。
`lib.rs` 的 `on_page_load`、`init.js` 的启动日志、`init-debug.js` 的导航追踪都按这个规则写。
加新日志时请沿用。

窗口首次启动最大化，之后记住上次尺寸；想固定尺寸就去掉 `window_fit.rs` 里 `build_hidden` 调的 `place_window`，再改 `lib.rs` 传给它的默认尺寸。

### 环境变量

| 变量 | 作用 |
| --- | --- |
| `FENBI_DEBUG=1` | 打开诊断日志（debug 构建默认已开；见 `launch.rs`） |
| `FENBI_PRACTICE_URL` | 覆盖跳转目标（见 `launch.rs`） |
| `FENBI_ENTRY_URL` | 覆盖窗口初始加载 URL，不设则等于目标（见 `launch.rs`） |
| `FENBI_DEBUG_DROP_AFTER=8000` | 仅 debug 构建：8 秒后驱动站点退出登录，用来验证登出检测（见 `login_watch.rs`） |
| `FENBI_DEBUG_HEARTBEAT_MS=10000` | 把 5 分钟心跳缩短，便于测试（见 `login_watch.rs`） |
| `FENBI_INIT_JS` | **仅测试用**：让 JS 测试跑另一份 `init.js`（见「检查与测试」） |
| `HTTPS_PROXY` / `ALL_PROXY` / `HTTP_PROXY`（大小写都认） | 检查更新走的代理。设了就不再读系统设置里的代理；都没设时 Windows、macOS 用系统设置里的 HTTPS 代理（见 `proxy.rs`） |
| `NO_PROXY`（大小写都认） | 检查更新不走代理的主机，逗号分隔。代理来自环境变量还是系统设置都生效；系统设置里的排除项只配系统设置里的代理 |

两个 URL 覆盖会被校验：只接受 `https`，回环地址额外允许 `http`。
`file:` / `javascript:` 这类 scheme 会在建窗口之前就被拒绝。

后两个用于对着本地假站点验证，不需要真登录。

---

## 已验证的站点事实

改代码时可以参考。**每条都注明了验证平台与方式**；没写平台的都是 macOS 上的实测观察，
Windows / Linux 上的等价行为**未验证**。

复核方法：`FENBI_DEBUG=1` 打开诊断日志 + `CONTRIBUTING.md` 的排查一节里的本地 beacon，
或用 `FENBI_PRACTICE_URL` / `FENBI_ENTRY_URL` 指向本地模拟站点观察。站点改版后这些观察会过期，
以能复现的那次为准。

- 题库目录页：`/spa/tiku/guide/catalog`，会自己恢复上次选的分类
- 分类页路由模板：`/tiku/guide/home/{courseSet}/{prefix}`，SPA base href 为 `/tiku`
- `www.fenbi.com` 和 `spa.fenbi.com` 是同一套 SPA，共享存储
- 题库 API 域名：`tiku.fenbi.com`；登录 API 域名：`login.fenbi.com`
- 登录凭证是 HttpOnly cookie，域 `.fenbi.com`：
  `persistent` = `Max-Age=31536000`（1 年，落盘）；`sess` / `userid` = 会话级（**不落盘**，内存里由 `persistent` 换取）
- WKWebView 只把带 Expires/Max-Age 的 cookie 写进 `~/Library/HTTPStorages/*.binarycookies`
- **macOS 上 `Webview::cookies_for_url()` 读不到 `.fenbi.com` 的 cookie**（wry 0.55.1、cookie crate 0.18；2026-12-07 读源码，
  并在开发版里实测：存储里有 `.fenbi.com` 的 `persistent`，对 `www.fenbi.com` 读出来仍是 `Absent`）。
  wry 的 `src/wkwebview/mod.rs` 先取存储里的全部 cookie，再要求 `cookie.domain() == url.domain()`；
  `Cookie::domain()` 去掉开头的点，`.fenbi.com` 变成 `fenbi.com`，永远不等于 `www.fenbi.com`。
  Windows（WebView2 `GetCookies(uri)`）和 Linux（WebKitGTK 按 URL 取 cookie）由系统做域名匹配，只读过源码、没有实测。
  三个平台的 `Webview::cookies()` 都返回存储里的全部 cookie，所以凭证读取用它，再自己按主机过滤
- **`sess` 是短命 session cookie，冷启动时由 `persistent` 恢复**，恢复需要一点时间。
  这段时间内 `sess` 不存在、页面头部也仍是未登录的渲染结果——**都不代表未登录**
- **localStorage 里没有任何登录信息**（登录后 `userinfo`、`logints` 均为 null）
- 登录框是常驻 DOM + `display` 控制显隐，判断"是否已弹出"必须判可见性
- 登录方式有三种：短信验证码、账号密码、扫码（`.qrcode-wrap` 切换）
- 未登录时点试卷**不会跳转**，停在原地弹登录框
- **搜题走新窗口**：`window.open("/spa/tiku/guide/question/search?q=…&courseSet=…&qType=1", "_blank")`
  （相对 URL，由 WebView 解析成绝对地址）。Tauri 默认丢弃所有新窗口请求，
  所以包装层必须用 `on_new_window` 接住，否则搜索点了没反应
- **站点没有任何全局键盘快捷键**：catalog 当日返回的全部 3.55 MB JS（含 9 个懒加载 chunk，
  由子代理完整核对）里，`BracketLeft/BracketRight` 作为按键 0 次、`keyCode/which 219/221`
  0 次、`keydown.` 模板绑定 0 次；唯二会 `preventDefault` 的是搜索框自己的 Enter 与视频
  元素的方向键。所以包装层的工具栏快捷键不会和站点抢键
- **做题页（`spa.fenbi.com/ti/…`）的脚本也不占 `V` / `C` / `H`**（2026-11-28 核对）：入口页 `index.html` 引用的 6 个文件加上
  它们引用的懒加载 chunk，共 17 个、2.1 MB。里面的 `keydown` 处理只有弹层的 `Esc`（`keyCode 27`）、视频播放器在视频可见且有焦点时的
  空格 / ← / →（`keyCode 32/39/37`），以及一个只记录「有没有动静」的活动监视；`KeyV` / `KeyC` / `KeyH`、`keyCode 86/67/72` 都是 0 次。
  `contextmenu` 只出现在弹层的点外关闭、一个可拖动控件和画布库里，不在题目文字上，所以右键点标记删除不和站点抢
- 题目标题页在 `spa.fenbi.com/ti/view/questions/solution?…`，自带 `a.back-btn`（回上一页）；
  搜索结果页回目录的入口是一个文本为当前分类名的 `a.quit-btn`（如「事考笔试 · 公基」）
- `login.fenbi.com/api/users/{info,current}` 在**未登录**时同样返回 `200` 加真实
  `userId`，绝不能用来判断登录态
- 站点存在两套环境：`fenbi.com`（线上）与 `fenbilantian.cn`（测试），按 hostname 切换
- macOS 上 Tauri 的 `initialization_script` 对外部 URL 同样生效（wry 用 `WKUserScript`
  在 `AtDocumentStart` 注入）

**目录页的推广 / 无关入口（2026-09-12 用 ego-browser 实测，已登录，同一份 DOM 读的盒子）**：

| 元素 | 实测 | 说明 |
| --- | --- | --- |
| `a.fenbi-icon-url` | 80×40，`href=https://www.fenbi.com/` | logo，跳首页 |
| `.member-area` | 83×28 | 内含 `app-exam-member-tag.member-icon.member-icon-off`（"尚未开通"）与 `article.buy-member-app-popup > fenbi-member-card`（280×268 扫码卡片） |
| `#userlogout` | `div.popover.bottom` | 用户菜单：`div.popover-content`（账号）、`a.popover-content`（我的课程，`target=_blank` → `/spa/pwa/tourist/gwy`）、`div.popover-content`（退出登录） |
| `i.paper-tag-help` | 10×10 | 帮助问号；实测挂在 `app-award-exam-banner` 内部（不是顶栏） |
| `.current-exam` / `.question-search-area` | 181×36 / 250×34 | 当前考试（可下拉切换）+ 搜题框，做题必需，**不要动** |
| `a.cube-module-button` | 24×24，`href=//spa.fenbi.com/cube-module-cms/` | 「粉笔魔方」，**明确保留**，是实用功能不是广告 |

- 用户菜单里的「我的课程」是**唯一**一个 `<a class="popover-content">`，账号行与退出登录
  都是 `div.popover-content`——菜单项的 class 完全一样，标签是唯一稳定的区分点
- 会员卡的悬停弹窗（`.buy-member-app-popup`）**结构常驻**，靠透明度/尺寸显隐；
  实测悬停前后 `opacity` 变化。所以它不需要 JS 移除，摘掉 `.member-area` 即可
- `.member-area`、`app-exam-member-tag`、`.buy-member-app-popup` 在目录页各只出现 1 次
  且互为父子，所以整块隐藏是安全的，也不会留下空白
- `a.cube-module-button`（粉笔魔方）**不要加进隐藏列表**：它是实用功能，不是推广位。
  `tests/js/page-tweaks.test.mjs` 的「别误伤」用例按字面盯着这条
- 该页共 23 个链接，除上表之外没有别的同类推广位

**做题页（2026-11-28 用 ego-browser 实测，macOS、Chromium 内核、已登录；从目录页「练习历史 → 继续做题」进入一份没做完的练习，没有答题、没有交卷）**：

| 元素 / 事实 | 实测 | 说明 |
| --- | --- | --- |
| 地址 | 练习 `spa.fenbi.com/ti/exam/exercise/<id>`，背题 `spa.fenbi.com/ti/memorize/<id>` | 「继续做题」直接在当前页打开。`/tiku` 下的旧做题页没有找到入口，未核实 |
| `app-ti` | 一份 15 题的练习里 15 个，每道题一个，整页长列表 | 题目卡片，里面是 `.ti-container > .title`（题号、题型、右侧三个工具）和 `.ti-content > app-question-choice` |
| 选项 | `input.option-radio`，每个选项一个单选框 | 选完答案焦点可能停在它上面 |
| 题目右上的笔形按钮 | 点开后盖上一层 `canvas.pen`（1180×314）和一列「撤销 / 恢复 / 橡皮 / 清空 / 退出」 | 站点自己的手写画笔；开着时文字选不中 |
| `style#highlight-mengshou-style` | `.highlight-mengshou-wrap { background: #ff9 }` | 站点脚本里自带的划线库，靠包 `<span>` 工作；`CSS.highlights` 是空的，站点没用 Custom Highlight API |
| `CSS.highlights` | 存在 | Chromium 内核下实测；系统 WebView 是否支持看系统版本（Safari 17.2 起） |

- **站点在做题页没有处理 `H` / `Delete` / `Backspace`**：document 上唯一的 `keydown` 监听是一个按 1 秒节流记录「最近活动时间」的
  RxJS 订阅；其余按键处理只有弹层的 `Esc` / `←` / `→` 和视频播放器自己元素上的快捷键（读当日 13 个脚本文件）。
  实测不注入划词脚本时按这几个键（含 `Shift+`），`defaultPrevented` 全为假，选区不变，页面没有变化
- 把 `highlight.js`（第一版）临时注入这个真实页面：选字按 H 出底色、选区取消；悬停按 H 三色循环、悬停那处带下划线；
  悬停按 Backspace 删一处；鼠标在第 1 题上按 Shift+Delete 只清第 1 题，第 2 题的标记还在。
  注入到目录页时选字按 H 不登记、不拦键、不加样式

**解析页的视频块（2026-11-27 用内置浏览器实测，已登录、当前考试未开会员，`spa.fenbi.com/ti/exam/solution/<id>`）**：

| 元素 | 实测 | 说明 |
| --- | --- | --- |
| `app-result-common > .result-common-container > section.result-common-section` | 每道题 5 个：解析视频 / 解析 / 考点 / 来源 / 笔记；`margin-bottom: 28px` | 视频块就是标题为「解析视频」的那个 section，842×355，`id=section-video-<题目 id>` |
| `app-solution-video > .solution-video-container > .member-container` | 15 道题里 7 道有视频块，7 个都带 `.member-container` | 会员遮罩：「粉笔 职测 会员 / N人已开通」+ `.member-btn` |

- 藏掉视频块后，同一道题的「解析」正好顶到视频块原来的位置，不留空白
  （临时注入同一条规则实测：命中 7 个，可见的 `app-solution-video` 从 7 变 0）
- 站点脚本里 `.member-container` 的渲染条件是「不是会员 **且** 没有这道题的观看权限」，
  所以会员账号下选择器不命中。**这一条来自脚本模板，没有用会员账号实测**
- `.member-btn` 点了是站点自己开的会员弹窗，不是导航
- 这一页的 WebView 支持 `:has()`（`CSS.supports("selector(li:has(a))")` 为真）

**解析页的版面（2026-11-28 用 ego-browser 实测，macOS、Chromium 内核、已登录、当前考试未开会员；从目录页「练习历史」里一份已完成的练习进入）**：

| 元素 / 事实 | 实测 | 说明 |
| --- | --- | --- |
| `app-ti > .ti-container > .ti-content > app-solution-choice > .solution-choice-container` | 15 道题都是这一层 | 子元素依次是 `app-question-choice`、`app-solution-overall`、`app-result-common`，没有别的 |
| 内容宽度（`.solution-choice-container`） | 视口 1280 / 1400 / 1600 / 1920 时 1140 / 1100 / 1300 / 1620 | 页面两侧留白：1280 时各 50 左右，1400 起各 130 左右 |
| `app-result-common > .result-common-container` | `padding: 20px`、`1px` 边框、`margin-top: 20px`；右上有折叠按钮 `.toggle-btn` | 答对的题默认折叠成 60 高的一条「解析」，答错和没答的展开 |
| `.solution-video-container.medium` | flex：视频 540×315 + 会员遮罩 270×315 | 栏宽不够时视频跟着缩（1400 宽分栏后 496×289） |
| 全局样式 `img { max-width: 100%; height: auto; }` | 站点自带 | 解析和题干里的图片跟着栏宽缩 |

- 临时注入 `init.js` 生成的整份裁剪 CSS，在 1280 / 1399 / 1400 / 1600 / 1920 五个宽度量 15 道题：
  1400 起 15 道全部分栏，左右两栏不重叠，容器和页面都没有横向溢出；1399 及以下全部保持上下排。
  模拟会员（不藏视频块、只藏会员遮罩）时右栏视频完整显示，不被裁。
  复制一份容器、去掉统计条后，这份不分栏（退回上下排）

**解析页和做题页的按钮（2026-11-29 读站点当日 `spa.fenbi.com/ti/` 的脚本得到，19 个文件；真实页面需要登录后核对）**：

| 元素 / 事实 | 站点脚本里的规则 | 说明 |
| --- | --- | --- |
| 解析页地址 | 路由 `exam/solution/:key`，交卷后 `router.navigate(["exam/solution", this.key])` | 和练习页 `exam/exercise/:key` 是**同一个 key**，所以划词标记按同一份练习存 |
| 题目列表 | 练习页、解析页都是同一个 `app-tis` 组件按章节画全部题目 | 解析页没有「只看错题」这类筛选，题号对得上 |
| 选择题 | 练习页 `app-ti > .ti-container > .ti-content > app-question-choice`；解析页 `… > app-solution-choice > app-question-choice + app-solution-overall + app-result-common` | `app-question-choice` 两边一样（解析页 `disable`），题干和选项文字排在最前面 |
| 题号右边的工具 | `.title-right` 里依次是 `li.remove-wrong.tool`（移除错题）、`li.mark.tool`（标记，练习开了「标记」才有）、`li.draft.tool`（草稿）、`li.collect.tool`（收藏）、`li.ask-teacher.tool`（提问老师，解析页） | 都是只有图标的 `li`，悬停提示是站点的 `appTooltip` |
| 草稿 | 点 `.draft` 打开题目上的 `app-draft`：`canvas#draft` 加一排「撤销 / 反撤 / 橡皮 / 清空 / 退出」（`.tool-item.exit`）；脚本里没有 Esc 处理 | 第二版站点事实里的「笔形按钮」就是它 |
| 解析折叠 | `app-result-common > .result-common-container` 右上的 `.toggle-btn`，折叠时带 `toggle-btn-active`；折叠是 Angular 动画 `collapseMotion`（`height: 0; overflow: hidden`） | 答对的题默认折叠；试卷类解析点一道会连带改全部（`toggleAllQuestionCollapse`） |
| 笔记 | 解析页每道题「笔记」一节的 `app-solution-note`：`.solution-note-container` 里一个 `textarea.solution-note-editor`（占位字「添加笔记」），点了进入编辑，编辑时才渲染 `.solution-note-editor-footer`（取消 / 保存）。失焦时内容没改就退出编辑，改过则保留保存栏，保存成功或取消后移除 | 保存是站点自己调接口 |
| 放大图 | 点题目里的图片打开 `app-image-preview`（CDK 弹层），右上 `.image-preview-operations .close`；弹层自己处理 Esc（`keyCode 27` 时 `preventDefault` 并关闭） | |
| 答题卡 | 页面底部固定的 `app-answer-card`，点 `.answer-card-tag` 展开 / 收起 | |
| 弹窗 | `app-modal-ask-teacher`（`.close-button`）、`app-modal-html` / `app-modal-member`（`.modal-close`）、`app-modal-common`（确认框，`.btn-cancel`） | |

- 做题页没有「上一题 / 下一题」按钮（整页长列表），也没有「纠错」按钮；`remove-wrong`（移除错题）会改错题本，没做快捷键
- 脚本里处理按键的地方只有弹层的 Esc / ← / →、视频播放器的空格 / ← / →，没有字母键；题目快捷键默认的 S / N / D / M / E / J / K / A 都不和站点抢

**解析页按钮的悬停说明（2026-12-08 用内置浏览器实测，已登录，一份已完成练习的解析页）**：

- 收藏、草稿、标记的说明文字写在 `li` 的 `apptooltip` 属性上。悬停时粉笔在 body 下插一个 `div.tooltip`（`::after` 画小三角，`::before` 空着），鼠标移开按钮时当场删掉，所以相邻按钮之间移动不会两个说明并存。粉笔按说明框插进去之后的实际宽度算位置，所以往说明框里多加内容，它照样居中。
- 解析折叠箭头 `.toggle-btn` 和答题卡标签 `.answer-card-tag` 没有悬停说明；答题卡标签的 `::after` 被粉笔占着。
- 解析折叠时，`.result-common-container` 变成高 60px、`overflow: hidden`，箭头下面只剩 9px。
- 开发版的 WKWebView 认 `:has()`。

**/tiku 下旧解析组件的会员相关结构（2026-11-27 读站点当日的脚本模板得到；真实页面未核对）**：

| 元素 | 站点模板里的规则 | 说明 |
| --- | --- | --- |
| `li.video-item` | `display` 由站点按「这道题有没有视频」设成 `flex` / `none` | 视频块，出现在 `app-fb-practice-solution` 与 `app-fb-solution` 两个组件里 |
| `.question-video-member` | `hidden` = 当前考试的会员 **或** 这道题有观看权限 | 会员遮罩，在 `.video-item-content` 内，盖在视频封面上 |
| `.member-solution-accessory` | 有申论附加内容时才渲染 | 申论会员内容块，组件 `app-member-solution-accessory` |
| `.member-solution-accessory .nav-btn` | `hidden` = 当前考试的会员 | 「立即开通」按钮 |

- 会员按考试类型分（职测、申论等各算各的），状态来自站点接口
  `/ke/v3/members/home_members`，只在站点内存里，不写进页面。包装层不读它

---

## 待做

待做项以 `docs/issues/` 下的本地议题为准，本文件不再维护列表。每个文件第二行的 `状态：` 写明能不能交给 agent（`ready-for-agent`）或需要真机和人判断（`ready-for-human`）。用户反馈仍从 [GitHub Issues](https://github.com/windery/fenbi-desktop/issues) 进来。

断网冷启动时三平台的表现，以及为什么目前不做加载失败提示，见 [docs/research/2026-11-05-load-failure-signal.md](docs/research/2026-11-05-load-failure-signal.md)。

issue 跟踪器的操作约定见 `docs/agents/issue-tracker.md`。

---

## 开发环境

### 环境要求

- Node.js ≥ 22.13，pnpm 11（版本见 `package.json` 的 `packageManager` 字段）
- Rust stable ≥ 1.88（项目使用 2024 edition）
- Tauri 的平台依赖，见 [Tauri 前置条件](https://v2.tauri.app/start/prerequisites/)：
  - macOS：Xcode Command Line Tools
  - Linux：`libwebkit2gtk-4.1-dev` 等，完整列表见 [`check.yml`](.github/workflows/check.yml)
  - Windows：MSVC 生成工具与 WebView2

### 克隆与启动

```bash
git clone https://github.com/windery/fenbi-desktop.git
cd fenbi-desktop
pnpm install
pnpm dev
```

### 日常命令

```bash
pnpm dev      # 增量编译 + 启动，约 2-3 秒
pnpm check    # 提交前必跑
```

### 检查与测试

`pnpm check` 依次跑：`pnpm build`（把本地工具栏资源复制到 `dist`，`generate_context!` 编译期读取）
→ JS 语法检查（`scripts/check-js.mjs` 对 `page/`、`shared/`、`toolbar/`、`scripts/` 下（含子目录）每个脚本跑 `node --check`）→ JS 测试（`node --test`）→ `cargo fmt --check`
→ `cargo clippy -D warnings` → Rust 测试。
退出码如实反映失败，CI（`.github/workflows/check.yml`）调用的就是同一个入口。

| 测试 | 位置 | 覆盖什么 |
| --- | --- | --- |
| Rust 单元测试 | `src-tauri/src/<模块>/tests.rs` | 凭证三态、`Started`/`Finished` 观察窗口、过期读取丢弃、入口 URL、新窗口策略、工具栏来源检查与分区尺寸、页面脚本包的顺序与占位符、快捷键表的解析、功能设置的校验与升级、划词标记的落盘与权限、检查更新与系统代理（本机假发布页、假代理）、数据文件的位置与原子写、窗口摆放的几何与记录解析、Rust 调的页面函数在页面里都有（不需要窗口） |
| JS 行为测试 | `tests/js/` | 按生产清单拼的整串注入脚本跑得起来、弹窗次数、序号去重与轮次、重试取消与预算、目录防循环、工具栏 IPC 动作、收起状态与异步乱序、五组快捷键、网站不注入工具栏 DOM、划词标记的登记表与拦键 |

JS 用例按登录提示、工具栏、导航快捷键、页面裁剪与划词标记拆在 `tests/js/`，测试地图与单独运行方式见 [tests/README.md](tests/README.md)。
共用的 `tests/support/browser-env.mjs` 用最小 DOM + 可控时钟替身执行真实的脚本：粉笔页面的按 `page/manifest.json`、
工具栏页面的按 `toolbar/index.html` 的顺序拼（拼法在 `scripts/page-bundle.mjs`，和 Rust 读同一份清单），每组只挑要测的几个；
启动辅助在 `tests/support/boot.mjs`，模拟页面放在 `tests/fixtures/`。
替身按需控制时钟和导航历史；它不执行浏览器布局，也不访问粉笔站点。
模拟页面通过只证明包装层行为，**不能替代真实 WebView 里的登录验证**。

**不再有**跨语言共享的路由样例：练习区概念已删除，`inside_practice` 与
`tests/fixtures/routes.txt` 一并移除，登录链路用 `current_login_decision` 快照与 `__fenbiRefreshLoginDecision` 唤醒；工具栏另有独立命令与状态接口。

想确认某个用例真的拦得住缺陷（而不是恒真），可以拿**修改前的工作区快照**跑一遍。
不要无条件用 `git show HEAD:page/init.js`：那会丢掉工作区里未提交的修改。
改代码前先复制一份：

```bash
snapshot="$(mktemp -t fenbi-init.XXXXXX.js)"
cp page/init.js "$snapshot"
# 然后修改 page/init.js，用快照跑测试
FENBI_INIT_JS="$snapshot" node --test
```

对照的判据是**新用例按缺陷行为失败**：旧实现必须出现预期的错误行为。
接口缺失或测试环境不兼容导致的失败不算复现，只说明这份快照跑不了该用例——
不能据此宣称所有新版协议测试都能原样跑在旧版上。

开发**不要**用 `pnpm bundle`。两者耗时要分开看：

| 操作 | 耗时 | 用途 |
| --- | --- | --- |
| `pnpm dev`（debug 增量编译 + 启动） | ~2-3 秒 | 改代码、测试 |
| `pnpm check` | ~10 秒 | 提交前验证 |
| `cargo build --release` | ~90 秒 | LTO 优化，只有交付才需要 |
| `pnpm bundle`（release + 打 DMG） | ~2 分钟 | 只有交付才需要 |

`pnpm dev` 会先把工具栏资源复制到 `dist`、再 `cargo build`，
再在前台启动 app：启动前先关掉上一次的 debug 实例，所以不会有残留实例；
app 退出（或在终端按 Ctrl+C）后命令随之结束，编译失败则不启动、返回非零退出码。

### 改注入脚本不用重编译

debug 构建启动时直接读 `page/manifest.json` 列的源文件（`page/` 下的脚本和 `shared/shortcuts.js`），
所以调这些脚本只要重开 app：

```bash
./src-tauri/target/debug/fenbi-desktop
```

源文件读不到时（例如二进制拷到了别的机器上）用编译进去的那份。两样东西不在这个范围：
快捷键表 `shared/shortcuts.json` 改了要重新编译，因为粉笔页面拿到的永远是 Rust 编译进去、拿来校验的那份；
工具栏页面（`toolbar/`）经 `pnpm build` 复制到 `dist`、编译时收进二进制，改了要重跑 `pnpm dev`。
改 Rust 代码才需要真正重编译（增量也就几秒）。release 构建只用编译进去的脚本，产物自包含。

### 打包交付

```bash
pnpm bundle
```

产物：

- `src-tauri/target/release/bundle/macos/粉笔刷题.app`
- `src-tauri/target/release/bundle/dmg/粉笔刷题_<版本>_aarch64.dmg`

打包完可以直接启动已构建的 app 来测，不必重新打 DMG：

```bash
open "src-tauri/target/release/bundle/macos/粉笔刷题.app"
```

### 想重新走一遍首次登录

登录会话在系统 WebView 里，不在 app 数据目录。这个目录里是工具栏偏好、窗口位置、`seen-version`、功能设置和划词标记，下面的命令会把它们一起删掉；
想重新登录直接在页面里点「退出登录」。

```bash
rm -rf ~/Library/Application\ Support/com.fenbi.wrapper
```

### 想换入口页

改 `src-tauri/src/launch.rs` 顶部：

```rust
const PRACTICE_URL: &str = "https://www.fenbi.com/spa/tiku/guide/catalog";
```

其他可用路由（模板 `/tiku/guide/home/{courseSet}/{prefix}`）：

| 类目 | 路由 |
| --- | --- |
| 公务员 行测 | `/tiku/guide/home/xingce/xingce` |
| 公务员 申论 | `/tiku/guide/home/shenlun/shenlun` |
| 事业单位 笔试-公基 | `/tiku/guide/home/sydw/sydw?labelId=4147` |

但用目录页更好——它自己会恢复分类，不用你维护。

### 重截 README 和发版说明的图

README 和发版说明用的截图（`docs/images/` 里的 `catalog.jpg`、`highlight.png`、`split.png`）由 `scripts/readme-shots/` 的脚本截。
脚本启动开发版，换好设置和标记，等页面就绪后按窗口截图，再打码、裁剪、压缩。
有看得见的新功能、界面改了、粉笔改版让图过时的时候用它。
只能在 macOS 上跑，要 Xcode Command Line Tools（编译两个 Swift 小工具）和 ffmpeg，开发版里要登录着粉笔。

```bash
node scripts/readme-shots/run.mjs dry catalog solution nomarks   # 后台试跑：只看页面能不能就绪，不截图
node scripts/readme-shots/run.mjs real catalog solution nomarks  # 真截图
node scripts/readme-shots/make.mjs                               # 出成品图到 .previews/readme-shots/final/
node scripts/readme-shots/gallery.mjs                            # 出评审页，给负责人逐张看
node scripts/readme-shots/make.mjs --apply                       # 负责人看过以后，换进 docs/images/
```

- `real` 等键盘鼠标停 20 秒后，把开发版拉到前台截一张，截完马上把前台还回去。跑之前先和负责人说好，等负责人停手。`bg` 不拉前台也能截，但窗口左上角的红黄绿圆点是灰的。
- 原始截图、本地配置、日志、成品候选图和评审页都在 `.previews/readme-shots/`，不进 git：原始截图里有没打码的头像和练习历史。
- 解析页那两张截的是负责人账号里的一次练习。练习地址和标记位置写在本地配置 `.previews/readme-shots/local.json`，不进仓库，格式见 `run.mjs` 开头的注释。
- `make.mjs` 里打码和裁剪的框，是照探针报回的元素位置量的。粉笔改版、换了题、截图时的窗口大小变了，都要先 `dry` 一遍，照新位置重量。
- 场景、模式和输出的细节见各脚本开头的注释。

### 独立工具栏迁移验收

原型证据：`../fenbi-toolbar-prototype` 的 `codex/toolbar-prototype` 分支；macOS 原生 WebView 验证过导航、收起展开、全屏、窗口缩放及内容页越权拒绝。正式迁移保留原有登录观察状态机与 cookie 存储，不能把原型的无痕设置带进来。

修改本地工具栏后用 `pnpm dev` 重新复制资源并编译；`pnpm check` 检查真实脚本和 Rust。模拟页面通过不能替代真实登录、做题和报告页验证。

### 没有显示器也能跑：Xvfb 验收

Linux 容器里可以这样起一个虚拟显示跑 debug 构建，截图和驱动都用标准 X11 工具：

```bash
sudo apt-get install -y xvfb openbox xdotool wmctrl imagemagick fonts-noto-cjk
Xvfb :99 -screen 0 1600x1000x24 & DISPLAY=:99 openbox &   # 要有窗口管理器，maximize 才有意义
export DISPLAY=:99 FENBI_DEBUG=1 XDG_CONFIG_HOME=/tmp/fb/config XDG_DATA_HOME=/tmp/fb/data
pnpm build && cargo build --manifest-path src-tauri/Cargo.toml && src-tauri/target/debug/fenbi-desktop &
wmctrl -lG                      # 窗口几何；xprop -id <id> _NET_WM_STATE 看是否最大化
xdotool key ctrl+shift+b        # 快捷键要走 XTEST（不要加 --window，GTK 会忽略 XSendEvent）
import -window root shot.png    # 截图
wmctrl -i -c <id>               # 正常关闭，窗口状态插件只在退出时落盘
```

隔离的 `XDG_*` 目录保证不碰真实数据。`pkill` 时用 `-x fenbi-desktop`，别用路径匹配。
想知道内容区 WebView 的真实尺寸，往 `page/init-debug.js`（只在 debug 构建里拼，debug 构建运行时直接读源文件）
临时追加一段把 `innerWidth/innerHeight` 发到 8799 beacon 的代码，重开应用即可，测完还原。

2026-09-23 **旧版独立工具栏迁移验收**：`pnpm check` 通过（45 项 JS、30 项 Rust，含 fmt/clippy）。当时的 macOS 原生开发版确认已登录冷启动、刷新后保持会话、页面裁剪、独立工具栏收起展开、网站焦点下 Cmd+Shift+B、全屏退出及重启后收起偏好恢复；没有 URL/加载状态调试行。这条记录不代表本次 36px / 24px 工具栏重做已在真实 WebView 中验证。当时未执行登出、扫码、答题或报告操作，Windows/Linux 也尚未实机验证。

2026-09-29 **36px / 24px 工具栏重做验收**：`pnpm check` 通过（51 项 JS、30 项 Rust，含 fmt/clippy），界面静态质量检查未报问题。macOS 未签名调试版确认全屏与窗口缩放时两个 WebView 无重叠、两种工具栏高度正常、重启后收起偏好恢复、展开后焦点回到网站。从一项已有练习分别用工具栏按钮和网站侧快捷键回题库，再返回，均回到原练习地址；未选答案或交卷。状态读取失败、命令失败和收起条空白区域点击由 JS 行为测试覆盖。Windows/Linux 尚未实机验证。

2026-10-01 **v0.1.2 Linux 验收（Xvfb 1600x1000，WebKitGTK 2.52.6，openbox）**：`pnpm check` 通过（51 项 JS、28 项 Rust，含 fmt/clippy）。debug 构建确认：首次启动最大化（`_NET_WM_STATE_MAXIMIZED_*`），正常关闭后 `.window-state.json` 落盘，取消最大化并改成 1000x700 后重启恢复同一几何；目录页加载、未登录判定 `logged-out`、站点登录框被点出且只点一次；Ctrl+Shift+B 收起/展开、点收起条右侧「展开」、Ctrl+R 刷新、工具栏「回题库」按钮均生效；页面裁剪（顶栏 tab、活动横幅、会员入口）生效。**同时发现并修复**：Linux 上内容区只占窗口下半（v0.1.1 同样如此，是 tauri-runtime-wry 在 GTK 下的 `set_bounds` 空操作），见「平台支持」表的「双 WebView 布局」。未做：登录、答题、报告页；Windows 仍只验证过构建。
