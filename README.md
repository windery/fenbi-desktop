<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="粉笔刷题图标">

# 粉笔刷题

**粉笔题库的跨平台桌面客户端：打开即进题库。**

[![Release](https://img.shields.io/github/v/release/windery/fenbi-desktop)](https://github.com/windery/fenbi-desktop/releases/latest)
[![Check](https://github.com/windery/fenbi-desktop/actions/workflows/check.yml/badge.svg)](https://github.com/windery/fenbi-desktop/actions/workflows/check.yml)
![Platforms](https://img.shields.io/badge/platform-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey)
![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[下载安装](#下载安装) · [使用](#使用) · [隐私与安全](#隐私与安全) · [常见问题](#常见问题) · [参与开发](#参与开发)

<br>

<img src="docs/images/catalog.jpg" width="860" alt="粉笔刷题运行截图：顶部是工具栏，下方是题库目录页">

</div>

> [!NOTE]
> 这是个人维护的非官方客户端，与粉笔（fenbi.com）没有关联。题库内容、账号与会话都由粉笔网站提供和管理。
>
> 登录在粉笔自己的网页里完成，客户端的代码不收集、不保存账号、密码和验证码。客户端自己只联网做一件事：向本项目的 GitHub 查有没有新版。源码公开，安装包由 GitHub Actions 自动构建。详见[隐私与安全](#隐私与安全)。

## 为什么做这个

在浏览器里刷题有几个小麻烦：题库入口藏得深，每次要点好几层；标签页一多就找不到；登录完还停在原地。

这个客户端把粉笔官网装进一个独立窗口，启动后直接落在题库目录页，并由网站自己恢复你上次选的考试分类；再加上工具栏、划词标记和刷题快捷键。账号、题库和答题仍然全部交给粉笔网站。

## 特性

- **打开就是题库**：启动直接进题库目录页，记得你上次选的考试分类
- **划词标记**：拖选题目文字就标上底色，交卷后在解析页也看得到
- **题目快捷键**：按一个键就能收藏、打开草稿、展开解析、翻题，默认作用在鼠标指着的那道题
- **解析页左右分栏**：宽屏时题目在左、解析在右
- **页面更清爽**：隐藏顶部导航、活动横幅、会员推广这些和刷题无关的内容
- **独立工具栏**：返回、前进、刷新、回题库，一直在窗口顶部
- **都能自己调**：功能开关、标记颜色、快捷键都能在设置里改
- **轻量**：安装包约 3 MB

<table>
  <tr>
    <td colspan="2"><img src="docs/images/highlight.png" width="800" alt="划词标记：三种底色，解析页也看得到"><br><sub>划词标记：三种底色，解析页也看得到</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/split.png" width="380" alt="解析页左右分栏：题目在左、解析在右"><br><sub>解析页左右分栏：题目在左、解析在右</sub></td>
    <td width="50%"><img src="docs/images/key-hint-favorite.png" width="348" alt="题目快捷键：悬停按钮时说明后面跟着键"><br><sub>题目快捷键：悬停按钮时说明后面跟着键</sub></td>
  </tr>
</table>

## 下载安装

在 [Releases](https://github.com/windery/fenbi-desktop/releases/latest) 页面下载对应平台的安装包：

| 平台 | 文件 | 系统要求 |
| --- | --- | --- |
| macOS（Apple 芯片） | `fenbi-desktop_<版本>_darwin_aarch64.dmg` | macOS 10.15+ |
| macOS（Intel） | `fenbi-desktop_<版本>_darwin_x64.dmg` | macOS 10.15+ |
| Windows x64 | `fenbi-desktop_<版本>_windows_x64-setup.exe` | WebView2 Runtime（Windows 11 自带，缺少时安装程序自动下载） |
| Linux x64 | `.AppImage` / `.deb` / `.rpm` | WebKitGTK 4.1 |

> [!IMPORTANT]
> 安装包没有 Apple 开发者签名（只做了 ad-hoc 整包签名），macOS 首次打开会提示「无法验证开发者」，放行一次即可。Windows、Linux 的处理见各平台小节。

### macOS

打开 `.dmg`，把「粉笔刷题」拖进「应用程序」。首次打开会提示无法验证开发者，放行一次即可：

- **macOS 15 及以上**：先双击打开一次并关掉提示，再进「系统设置 → 隐私与安全性」，在底部点**「仍要打开」**，输入密码确认
- **macOS 14 及以下**：在「应用程序」里**右键 →「打开」**，再点「打开」

### Windows

双击 `.exe` 安装。SmartScreen 提示时，点**「更多信息」→「仍要运行」**。

程序依赖 WebView2 Runtime（微软提供的网页显示组件）。Windows 11 和较新的 Windows 10 已经自带；没有的话，安装程序会自动联网下载，这一步需要网络。

### Linux

```bash
# AppImage：加执行权限后直接运行
chmod +x fenbi-desktop_*.AppImage && ./fenbi-desktop_*.AppImage

# Debian / Ubuntu
sudo dpkg -i fenbi-desktop_*.deb

# Fedora / openSUSE
sudo rpm -i fenbi-desktop_*.rpm
```

### 平台支持状态

macOS 日常在用；Windows 和 Linux 能装能打开，登录和做题实机测得少，详见 [CONTRIBUTING.md 的「平台支持」](CONTRIBUTING.md#平台支持)。在 Windows 或 Linux 上遇到问题，欢迎[提 issue](https://github.com/windery/fenbi-desktop/issues)。

## 使用

1. 第一次打开会弹出粉笔的登录框，用手机验证码、账号密码或扫码登录，之后一般不用再登。
2. 照常选考试分类、做题，下次打开会回到你选的分类。
3. 窗口顶部的工具栏可以返回、前进、刷新、回题库；点右侧的齿轮（或按 `Cmd` + `,` / `Ctrl` + `,`）打开设置。
4. 做题时拖选文字就标上底色，在标记上点右键删除。
5. 鼠标指着一道题按 `S` 收藏它，按 `J` / `K` 翻题；鼠标停在收藏这类按钮上，说明里也写着它的键。想只用键盘，在设置的「快捷键」页把「快捷键作用于」改成「当前题」，页面会用一圈淡蓝线标出当前题。全部快捷键也在这一页里查和改。
6. 要退出登录，点页面右上角头像 →「退出登录」。

## 隐私与安全

- 账号、密码、验证码直接提交给粉笔网站，客户端不收集、不保存
- 为了判断要不要弹登录框，客户端会读取粉笔域下 cookie 的**名字**（检查 `persistent` / `sess` / `userid` 是否存在），不读取值，也不发送到任何地方
- 客户端自己写入磁盘的只有工具栏收起偏好、窗口位置、「已看过的新版本号」、功能设置，以及划词标记（题号、文字位置、颜色，不含文字；设置里可关、可清除）
- 客户端自己发起的联网只有一处：启动时（以及你在设置页面里点「检查更新」时）向本项目的 GitHub 发布页查最新版本号，不带任何账号信息；Windows 和 macOS 的系统设置里开了代理时走代理（自动代理配置脚本 PAC 和 SOCKS 代理不支持）
- 诊断日志默认关闭；打开后也只记录事件、时间和路径，不记录 URL 的查询参数
- 站外链接不会弹出新窗口
- 客户端不读题目数据，不替你答题、交卷或选分类，也不调用粉笔的接口
- 客户端不会自动刷新或跳转页面，页面只在你点按钮或按快捷键时才动

## 常见问题

**和网页版有什么区别？**

题库内容和答题都和网页版一样。客户端隐藏了顶部的「首页 / 课程 / 关于粉笔」等 tab、推广位和页脚，另外加了工具栏、划词标记和题目快捷键。

**能切换考试分类吗？**

能。在页面里照常切换，下次启动时网站会自动恢复你选的分类，不需要改客户端配置。

**会影响账号安全吗？**

客户端只是用系统 WebView 打开粉笔官网，登录和会话都由粉笔网站处理，客户端不收集、不保存账号密码。详见[隐私与安全](#隐私与安全)。

**窗口尺寸能记住吗？**

能。首次启动最大化，之后每次打开都恢复上次关闭时的尺寸、位置和最大化状态。

**怎么清掉客户端的数据？**

先完全退出应用，再删掉下面的目录。里面是工具栏偏好、窗口位置、功能设置和划词标记：

```bash
# macOS
rm -rf ~/Library/Application\ Support/com.fenbi.wrapper

# Linux（两个目录都要删；在 Linux 上这样做通常也会清掉登录状态）
rm -rf ~/.local/share/com.fenbi.wrapper ~/.config/com.fenbi.wrapper
```

```powershell
# Windows（PowerShell）
Remove-Item -Recurse -Force "$env:APPDATA\com.fenbi.wrapper"
```

在 macOS 和 Windows 上，登录状态存在系统的网页组件里，不在这个目录，删掉它**不保证**下次要重新登录。要退出登录，用页面右上角头像里的「退出登录」。

## 参与开发

欢迎提 issue 和 PR。在本地跑起来：

```bash
git clone https://github.com/windery/fenbi-desktop.git
cd fenbi-desktop
pnpm install
pnpm dev
```

环境要求、架构、测试和发布流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。目前最需要帮助的方向是 Windows 和 Linux 的实机验证（登录、刷题、窗口恢复、快捷键）。

## 免责声明

本项目只是对粉笔官网的桌面封装，不包含、不抓取、也不分发任何题库内容。「粉笔」相关名称和商标归其所有者所有。使用时请遵守粉笔网站的用户协议。

## 许可证

[MIT](LICENSE) © windery
