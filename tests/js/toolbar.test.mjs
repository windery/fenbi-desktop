/* 独立本地工具栏：运行真实 toolbar.js，断言渲染和 IPC 边界。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, bootToolbar, DEFAULT_SETTINGS, press, SETTINGS_RULES } from "../support/boot.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const settle = () => new Promise((resolve) => setImmediate(resolve));
const sent = (env, command) => env.calls.filter((call) => call.command === command);
/** 两个 DOM 节点是不是同一个。不用 assert.equal：失败时它会把整棵替身 DOM 展开打印。 */
const same = (actual, expected, message) => assert.ok(actual === expected, message);

test("本地工具栏默认展开，启动只读取状态和功能设置（按钮上的快捷键提示要按用户改过的键位）、不导航", async () => {
  const env = await bootToolbar();
  assert.equal(env.toolbarState(), "expanded");
  assert.ok(env.toolbarButton("back"));
  assert.deepEqual(env.invocations, ["toolbar_state", "feature_settings"]);
});

test("独立工具栏恢复收起状态，同一控件可以展开", async () => {
  let snapshot = [4, true];
  const env = await bootToolbar({ invoke: () => Promise.resolve(snapshot) });
  assert.equal(env.toolbarState(), "collapsed");
  assert.deepEqual(env.toolbarBar().children, [env.toolbarToggle()]);
  env.toolbarToggle().dispatch("focus");
  env.toolbarToggle().click();
  assert.equal(env.invocations.at(-1), "toggle_toolbar");
  snapshot = [5, false];
  await env.refreshToolbar();
  assert.equal(env.toolbarState(), "expanded");
  assert.equal(env.toolbarBar().children.at(-1), env.toolbarToggle());
  assert.match(env.toolbarToggle().getAttribute("aria-label"), /收起/);
  assert.equal(env.document.querySelector(".fenbi-toolbar-status").textContent, "", "切换布局时清除旧提示");
  assert.equal(env.localStorage.size, 0, "状态由应用保存，不写网站存储");
});

test("四个图标按钮有 SVG、无可见文字，并保留动作和当前平台快捷键名称", async () => {
  for (const [platform, backHint] of [["MacIntel", "⌘["], ["Win32", "Alt+←"]]) {
    const env = await bootToolbar({ platform });
    for (const [action, name] of [["back", "返回上一页"], ["forward", "前进"],
      ["reload", "刷新"], ["catalog", "回题库"]]) {
      const button = env.toolbarButton(action);
      assert.ok(button, `${action} 按钮必须存在`);
      assert.ok(button.children.some((child) => child.tagName === "SVG"), `${action} 使用 SVG 图标`);
      assert.equal(button.textContent.trim(), "", `${action} 按钮里不显示常驻文案`);
      assert.match(button.getAttribute("aria-label"), new RegExp(name));
      assert.ok(env.hintText(button), `${action} 的无障碍名称包含快捷键`);
    }
    assert.equal(env.hintText(env.toolbarButton("back")), backHint);
  }
});

test("鼠标悬停和键盘聚焦时，工具栏空白处显示操作名称及快捷键", async () => {
  const env = await bootToolbar({ platform: "MacIntel" });
  const button = env.toolbarButton("back");
  const status = env.document.querySelector(".fenbi-toolbar-status");
  assert.ok(status, "工具栏应有统一的状态提示区");

  button.dispatch("mouseenter");
  assert.match(status.textContent, /返回上一页/);
  assert.match(status.textContent, /⌘\[/);

  button.dispatch("mouseleave");
  button.dispatch("focus");
  assert.match(status.textContent, /返回上一页/);
  assert.match(status.textContent, /⌘\[/);
});

test("收起后整条细栏可以点击展开，右侧有明确展开把手", async () => {
  const env = await bootToolbar({ invoke: () => Promise.resolve([4, true]) });
  const bar = env.toolbarBar();
  assert.equal(env.toolbarState(), "collapsed");
  assert.match(env.toolbarToggle().textContent, /展开/, "右侧要有可见展开提示");
  bar.click();
  assert.equal(env.calls.at(-1).command, "toggle_toolbar", "点击细栏空白处也能展开");
});

test("工具栏状态读取失败时提供可点击重试，成功后恢复操作按钮", async () => {
  let unavailable = true;
  const env = await bootToolbar({ invoke: (command) => {
    if (command !== "toolbar_state") return Promise.resolve(null);
    return unavailable ? Promise.reject(new Error("state IPC failed")) : Promise.resolve([1, false]);
  } });
  const retry = env.document.querySelector(".fenbi-toolbar-retry");
  assert.ok(retry, "状态读取失败不能留下空白栏");
  assert.equal(retry.textContent, "工具栏加载失败，点击重试");
  unavailable = false;
  retry.click();
  await env.tick();
  assert.equal(env.toolbarState(), "expanded");
  assert.ok(env.toolbarButton("back"));
});

test("工具栏命令被拒绝后显示可见错误，技术详情记入控制台", async () => {
  const env = await bootToolbar({ invoke: (command) => command === "toolbar_state"
    ? Promise.resolve([0, false]) : Promise.reject(new Error("permission denied")) });
  env.toolbarButton("reload").click();
  await env.tick();
  assert.match(env.document.querySelector(".fenbi-toolbar-status")?.textContent ?? "", /操作未完成，请重试/);
  assert.match(env.logs.join("\n"), /permission denied/);
});

test("工具栏状态读取乱序返回不能恢复旧布局", async () => {
  let resolveOld;
  let count = 0;
  const env = await bootToolbar({ invoke: () => ++count === 1
    ? new Promise(resolve => { resolveOld = resolve; })
    : Promise.resolve([3, true]) });
  await env.refreshToolbar();
  resolveOld([2, false]);
  await env.tick();
  assert.equal(env.toolbarState(), "collapsed");
});

test("工具栏按钮只发送指定动作给 Rust", async () => {
  const env = await bootToolbar();
  for (const action of ["back", "forward", "reload", "catalog"]) {
    env.toolbarButton(action).click();
    assert.deepEqual(env.calls.at(-1), { command: "toolbar_action", args: { action } });
  }
  assert.deepEqual(env.navigations, [], "不能在工具栏 WebView 自身导航");
  assert.deepEqual(env.reloads, []);
});

test("启动时「正在读取工具栏」过 300ms 还没读到才出现，免得一闪", async () => {
  const env = await bootToolbar({ invoke: (command) => command === "toolbar_state" ? new Promise(() => {}) : Promise.resolve(null) });
  assert.equal(env.toolbarState(), "loading");
  assert.equal(env.toolbarBar().textContent, "", "刚启动不写字");
  env.advance(299);
  assert.equal(env.toolbarBar().textContent, "");
  env.advance(1);
  assert.equal(env.toolbarBar().textContent, "正在读取工具栏");

  const quick = await bootToolbar();
  quick.advance(300);
  assert.equal(quick.toolbarState(), "expanded", "读到了就不再画「正在读取」");
  assert.equal(quick.document.querySelectorAll(".fenbi-toolbar-loading").length, 0);
});

test("展开时提示区和收起按钮之间有齿轮，悬停提示「设置」和它的键位", async () => {
  const env = await bootToolbar();
  const gear = env.toolbarSettings();
  assert.ok(gear, "展开时必须有齿轮");
  const children = env.toolbarBar().children;
  const status = env.document.querySelector(".fenbi-toolbar-status");
  assert.deepEqual(children.slice(-3), [status, gear, env.toolbarToggle()]);
  assert.ok(gear.children.some((child) => child.tagName === "SVG"), "齿轮使用 SVG 图标");
  assert.equal(gear.textContent.trim(), "", "齿轮里不显示常驻文案");
  assert.equal(gear.getAttribute("aria-label"), "设置 (⌘,)");
  gear.dispatch("mouseenter");
  assert.equal(status.textContent, "设置 (⌘,)");
  const win = await bootToolbar({ platform: "Win32" });
  assert.equal(win.toolbarSettings().getAttribute("title"), "设置 (Ctrl+,)");
});

test("收起时没有齿轮", async () => {
  const env = await bootToolbar({ invoke: () => Promise.resolve([4, true]) });
  assert.equal(env.toolbarState(), "collapsed");
  assert.equal(env.toolbarSettings(), null);
});

const hasDot = (element) => element.children.some((child) => child.className === "fenbi-toolbar-dot");

test("有没看过的新版时：展开时齿轮带红点；收起时「展开」把手旁画同样的红点，提示附「（有新版）」", async () => {
  let snapshot = [0, false, true];
  const env = await bootToolbar({ invoke: () => Promise.resolve(snapshot) });
  assert.ok(hasDot(env.toolbarSettings()), "展开时红点在齿轮上");
  assert.ok(!hasDot(env.toolbarToggle()), "展开时收起按钮不带红点");
  assert.equal(env.toolbarSettings().getAttribute("aria-label"), "设置 (⌘,)", "齿轮的提示不变");
  snapshot = [1, true, true];
  await env.refreshToolbar();
  assert.ok(hasDot(env.toolbarToggle()), "收起时看得见有新版");
  assert.equal(env.toolbarToggle().getAttribute("aria-label"), "展开工具栏（有新版） (⇧⌘B)");
  assert.equal(env.toolbarToggle().getAttribute("title"), "展开工具栏（有新版） (⇧⌘B)");
  assert.equal(env.hintText(env.toolbarToggle()), "⇧⌘B", "键位照旧在最后，mac 的修饰键按 ⌃⌥⇧⌘ 排");
});

test("没有新版时齿轮和展开把手都不带红点", async () => {
  let snapshot = [0, false, false];
  const env = await bootToolbar({ invoke: () => Promise.resolve(snapshot) });
  assert.ok(!hasDot(env.toolbarSettings()));
  snapshot = [1, true, false];
  await env.refreshToolbar();
  assert.ok(!hasDot(env.toolbarToggle()));
});

test("启动后才查到新版时，重读状态就补上红点", async () => {
  let snapshot = [0, false, false];
  const env = await bootToolbar({ invoke: () => Promise.resolve(snapshot) });
  snapshot = [0, false, true];
  await env.refreshToolbar();
  assert.ok(hasDot(env.toolbarSettings()));
});

test("打开设置页面看过新版后，重读状态红点就消失", async () => {
  let snapshot = [0, false, true];
  const env = await bootToolbar({ invoke: () => Promise.resolve(snapshot) });
  assert.ok(hasDot(env.toolbarSettings()));
  snapshot = [1, false, false, true];
  await env.refreshToolbar();
  assert.ok(!hasDot(env.toolbarSettings()), "设置页面开着时齿轮不带红点");
  snapshot = [2, false, false, false];
  await env.refreshToolbar();
  assert.ok(!hasDot(env.toolbarSettings()), "关掉设置页面后红点不回来");
});

/* 设置页面开着的快照：[序号, 收起, 有没看过的新版, 设置页面开着]。 */
const SETTINGS_OPEN = [1, false, false, true];
const NAV_ACTIONS = ["back", "forward", "reload", "catalog"];

test("点齿轮只向 Rust 发开关设置页面这一个命令", async () => {
  const env = await bootToolbar();
  const before = env.calls.length;
  env.toolbarSettings().click();
  assert.deepEqual(env.calls.slice(before), [{ command: "toggle_settings", args: undefined }]);
  assert.deepEqual(env.navigations, [], "不能在工具栏 WebView 自身导航");
  assert.deepEqual(env.reloads, []);
});

test("设置页面关着时没有设置页面的内容，齿轮不是按下状态，Esc 不发任何命令", async () => {
  const env = await bootToolbar();
  assert.equal(env.settingsPage(), null);
  assert.equal(env.toolbarSettings().getAttribute("aria-pressed"), "false");
  const before = env.calls.length;
  const event = press(env, { code: "Escape", key: "Escape" });
  assert.equal(event.defaultPrevented, false, "Esc 留给别人用");
  assert.equal(env.calls.length, before);
});

test("设置页面开着时：是一个模态对话框（showModal 调了一次）、没有右上角的 ×；侧栏最上面是「‹ 返回刷题」，下面是「设置」标题，齿轮是按下状态", async () => {
  const env = await bootToolbar({ invoke: () => Promise.resolve(SETTINGS_OPEN) });
  const dialog = env.settingsPage();
  assert.ok(dialog, "工具栏下面画出设置页面");
  assert.equal(dialog.tagName, "DIALOG");
  assert.equal(dialog.modalShown, 1, "模态打开：顶上的工具栏点不了，焦点留在设置页面里");
  assert.equal(dialog.open, true);
  assert.equal(env.document.querySelectorAll(".fenbi-settings-close").length, 0, "没有 ×");
  const back = env.settingsBack();
  const side = env.document.querySelector(".fenbi-settings-side");
  same(side.children[0], back, "侧栏最上面");
  assert.equal(back.tagName, "BUTTON");
  assert.ok(back.children.some((child) => child.tagName === "SVG"), "左箭头是图标");
  assert.equal(back.textContent.trim(), "返回刷题");
  assert.equal(back.getAttribute("title"), "返回刷题 (Esc)");
  const title = env.document.querySelector(".fenbi-settings-title");
  same(side.children[1], title, "「设置」标题在返回入口下面");
  assert.equal(title.tagName, "H1");
  assert.equal(title.textContent, "设置");
  assert.equal(env.toolbarSettings().getAttribute("aria-pressed"), "true");
});

test("关掉设置页面：先 close() 对话框再摘掉，不多发开关命令；浏览器自己发的关闭请求（cancel）和 close 也走包装层的关法、告诉 Rust", async () => {
  let snapshot = SETTINGS_OPEN;
  const env = await bootToolbar({ invoke: (command) => Promise.resolve(command === "toolbar_state" ? snapshot : null) });
  const first = env.settingsPage();
  snapshot = [2, false, false, false];
  await env.refreshToolbar();
  assert.equal(env.settingsPage(), null);
  assert.equal(first.closed, 1);
  assert.equal(first.open, false);
  assert.equal(sent(env, "toggle_settings").length, 0, "Rust 那边关的，不再回头叫 Rust 关");

  snapshot = [3, false, false, true];
  await env.refreshToolbar();
  const dialog = env.settingsPage();
  assert.ok(dialog !== first, "每次打开新画一份");
  assert.equal(dialog.modalShown, 1);
  const cancel = { defaultPrevented: false, preventDefault() { cancel.defaultPrevented = true; } };
  dialog.dispatch("cancel", cancel);
  assert.equal(cancel.defaultPrevented, true, "不让浏览器自己关掉对话框");
  assert.equal(sent(env, "toggle_settings").length, 1);
  dialog.close();
  assert.equal(sent(env, "toggle_settings").length, 2, "万一浏览器自己关了，照样告诉 Rust，免得窗口停在空白的设置页面上");
});

test("设置页面开着时顶栏只留齿轮：不画返回、前进、刷新、回题库和收起按钮（展开、收起时都一样）", async () => {
  for (const collapsed of [false, true]) {
    const env = await bootToolbar({ invoke: () => Promise.resolve([1, collapsed, false, true]) });
    assert.ok(env.settingsPage(), "设置页面画出来");
    for (const action of NAV_ACTIONS) assert.equal(env.toolbarButton(action), null, action);
    assert.equal(env.toolbarToggle(), null, "没有收起 / 展开按钮");
    const status = env.document.querySelector(".fenbi-toolbar-status");
    assert.deepEqual(env.toolbarBar().children, [status, env.toolbarSettings()]);
    assert.equal(env.toolbarSettings().getAttribute("disabled"), null, "齿轮能点");
    assert.equal(env.toolbar().getAttribute("data-fenbi-settings"), "", "顶栏按展开的高度画（CSS 看这个属性）");
  }
});

test("收起时也能开设置：设置页面照样画出来，关掉后回到收起的细条", async () => {
  let snapshot = [1, true, false, false];
  const env = await bootToolbar({ invoke: () => Promise.resolve(snapshot) });
  assert.equal(env.settingsPage(), null);
  snapshot = [2, true, false, true]; // 粉笔页面里按了 ⌘,
  await env.refreshToolbar();
  assert.ok(env.settingsPage());
  assert.equal(env.toolbarState(), "collapsed");
  snapshot = [3, true, false, false];
  await env.refreshToolbar();
  assert.equal(env.settingsPage(), null);
  assert.equal(env.toolbar().getAttribute("data-fenbi-settings"), null);
  assert.deepEqual(env.toolbarBar().children, [env.toolbarToggle()], "回到收起的细条");
});

test("设置页面开着时，五个快捷键被吞掉、不发任何命令", async () => {
  for (const platform of ["MacIntel", "Win32"]) {
    const closed = await bootToolbar({ platform });
    const labels = [...NAV_ACTIONS.map((action) => closed.toolbarButton(action)), closed.toolbarToggle()]
      .map((button) => closed.hintText(button));
    const env = await bootToolbar({ platform, invoke: () => Promise.resolve(SETTINGS_OPEN) });
    const before = env.calls.length;
    for (const label of labels) {
      const event = pressLabel(env, label);
      assert.equal(event.defaultPrevented, true, `${label} 不能漏给系统默认行为`);
    }
    assert.equal(env.calls.length, before);
  }
});

test("设置页面开着时，按 Esc、点「‹ 返回刷题」、再点齿轮，各发一次开关设置页面", async () => {
  const env = await bootToolbar({ invoke: () => Promise.resolve(SETTINGS_OPEN) });
  const before = env.calls.length;
  const event = press(env, { code: "Escape", key: "Escape" });
  assert.equal(event.defaultPrevented, true);
  env.settingsBack().click();
  env.toolbarSettings().click();
  assert.deepEqual(env.calls.slice(before), Array(3).fill({ command: "toggle_settings", args: undefined }));
});

test("设置页面关掉后，设置页面的内容消失，按钮回来", async () => {
  let snapshot = SETTINGS_OPEN;
  const env = await bootToolbar({ invoke: () => Promise.resolve(snapshot) });
  snapshot = [2, false, false, false];
  await env.refreshToolbar();
  assert.equal(env.settingsPage(), null);
  assert.ok(env.toolbarButton("back"));
  env.toolbarButton("back").click();
  assert.deepEqual(env.calls.at(-1), { command: "toolbar_action", args: { action: "back" } });
});

/* 设置页面开着的工具栏（功能设置没读到，只看「关于」和开关）。
 * `newer` 是启动时已经查到的新版（有就算「没看过」，mark_update_seen 之后不算）；`check` 决定点「检查更新」后 Rust 怎么答。 */
async function bootSettings({ current = "0.1.3", newer = null, check } = {}) {
  const view = { open: true, revision: 0, newer, unseen: newer !== null };
  const env = await bootToolbar({
    invoke(command) {
      if (command === "toolbar_state") return Promise.resolve([++view.revision, false, view.unseen, view.open]);
      if (command === "settings_info") return Promise.resolve([current, view.newer]);
      if (command === "check_update") return check();
      if (command === "mark_update_seen") view.unseen = false;
      return Promise.resolve(null);
    },
  });
  await settle();
  return Object.assign(env, {
    view,
    /** Rust 那边开关设置页面后叫工具栏重读。 */
    async setOpen(open) {
      view.open = open;
      await env.refreshToolbar();
      await settle();
    },
  });
}
const dotShown = (env, page) => env.settingsNavDot(page).getAttribute("hidden") === null;

test("「关于」页：一张卡片里是应用图标、名称、版本号、「项目地址」「反馈问题」两个链接和「检查更新」按钮，结果位空着；打开设置页面不自己联网", async () => {
  const env = await bootSettings({ current: "0.1.3" });
  assert.equal(env.settingsCurrent(), "mark", "没有新版时不停在「关于」");
  env.settingsNav("about").click();
  assert.equal(env.settingsCurrent(), "about");
  assert.equal(env.settingsSection("about").getAttribute("hidden"), null);
  assert.equal(env.settingsSection("about").querySelector(".fenbi-page-title").textContent, "关于");
  const about = env.settingsAbout();
  const cards = env.document.querySelectorAll(".fenbi-card").filter((card) => env.settingsSection("about").contains(card));
  assert.equal(cards.length, 1, "整块一张卡片");
  same(about.parentNode, cards[0]);
  const icon = about.querySelector(".fenbi-about-icon");
  assert.deepEqual([icon.tagName, icon.getAttribute("src"), icon.getAttribute("alt")], ["IMG", "app-icon.png", ""]);
  assert.equal(about.querySelector(".fenbi-about-name").textContent, "粉笔刷题");
  assert.equal(about.querySelector(".fenbi-about-num").textContent, "v0.1.3");
  assert.equal(env.settingsRepo().tagName, "BUTTON");
  assert.equal(env.settingsRepo().textContent, "项目地址");
  assert.ok(about.contains(env.settingsRepo()), "项目地址在「关于」那一块里");
  assert.equal(env.settingsFeedback().tagName, "BUTTON");
  assert.equal(env.settingsFeedback().textContent, "反馈问题");
  assert.ok(about.contains(env.settingsFeedback()), "反馈问题在「关于」那一块里");
  assert.equal(env.settingsCheck().textContent, "检查更新");
  assert.equal(env.settingsResult().textContent, "", "没有结果时结果位空着");
  assert.equal(env.settingsResult().getAttribute("role"), "status", "结果位一直在，结果出来时读屏才会播报");
  assert.equal(env.settingsDownload(), null);
  assert.ok(!dotShown(env, "about"));
  assert.deepEqual(sent(env, "check_update"), [], "打开设置页面不自己联网");
});

test("有没看过的新版时打开设置页面直接停在「关于」、焦点在这一项上，侧栏「关于」带红点；写着「· 新版 v…」，按钮换成「下载 v…」", async () => {
  const env = await bootSettings({ newer: "0.1.4" });
  assert.equal(env.settingsCurrent(), "about");
  assert.equal(env.settingsSection("about").getAttribute("hidden"), null);
  assert.ok(env.document.activeElement === env.settingsNav("about"), "showModal 把焦点交给「关于」");
  assert.ok(dotShown(env, "about"));
  for (const page of ["mark", "review", "keys"]) assert.ok(!dotShown(env, page), `${page} 不带红点`);
  assert.equal(env.settingsResult().getAttribute("data-kind"), "update");
  assert.equal(env.settingsResult().textContent, "· 新版 v0.1.4");
  assert.equal(env.settingsDownload().textContent, "下载 v0.1.4");
  assert.match(env.settingsDownload().className, /fenbi-btn-primary/, "下载是主按钮");
  assert.deepEqual(sent(env, "check_update"), []);
});

test("点「检查更新」只发一次检查命令；等待中按钮禁用、写着「检查中…」带转圈，再点不再发", async () => {
  let answer;
  const env = await bootSettings({ check: () => new Promise((resolve) => { answer = resolve; }) });
  env.settingsNav("about").click();
  env.settingsCheck().click();
  assert.deepEqual(sent(env, "check_update"), [{ command: "check_update", args: undefined }]);
  assert.equal(env.settingsCheck().getAttribute("aria-disabled"), "true");
  assert.equal(env.settingsCheck().textContent, "检查中…");
  assert.ok(env.settingsCheck().querySelector(".fenbi-spinner"), "转圈");
  env.settingsCheck().click();
  assert.equal(sent(env, "check_update").length, 1);
  answer(null);
  await settle();
  assert.equal(env.settingsCheck().getAttribute("aria-disabled"), "false");
  assert.equal(env.settingsCheck().textContent, "检查更新");
  assert.equal(env.settingsCheck().querySelector(".fenbi-spinner"), null);
});

test("检查更新的三种结果跟在版本号后面；只有查到新版时按钮换成「下载 v…」", async () => {
  for (const [check, kind, text, button] of [
    [() => Promise.resolve(null), "ok", "· 已是最新", "检查更新"],
    [() => Promise.resolve("0.2.0"), "update", "· 新版 v0.2.0", "下载 v0.2.0"],
    [() => Promise.reject(new Error("超时")), "error", "· 检查失败，请稍后再试", "检查更新"],
  ]) {
    const env = await bootSettings({ check });
    env.settingsNav("about").click();
    env.settingsCheck().click();
    await settle();
    assert.equal(env.settingsResult().getAttribute("data-kind"), kind, text);
    assert.equal(env.settingsResult().textContent, text);
    assert.equal(env.settingsCheck().textContent, button, text);
    assert.equal(env.document.querySelector(".fenbi-toolbar-status").textContent, "", "工具栏不出字");
  }
});

test("点「下载 v…」只发一次打开发布页的命令，不带任何网址；顺带记下看过了新版，侧栏的红点随之消失", async () => {
  const env = await bootSettings({ newer: "0.1.4" });
  const before = env.calls.length;
  env.settingsDownload().click();
  assert.deepEqual(env.calls.slice(before, before + 2), [
    { command: "open_release_page", args: undefined },
    { command: "mark_update_seen", args: undefined },
  ]);
  await settle();
  assert.ok(!dotShown(env, "about"), "记下看过后重读状态，红点消失");
  assert.equal(env.settingsDownload().textContent, "下载 v0.1.4", "新版还在，按钮照旧");
  assert.deepEqual(env.navigations, [], "不能在工具栏 WebView 自身导航");
});

for (const [label, pick, command] of [
  ["项目地址", (env) => env.settingsRepo(), "open_repo_page"],
  ["反馈问题", (env) => env.settingsFeedback(), "open_feedback_page"],
]) {
  test(`点「${label}」只发一次 ${command}，不带任何网址、不算看过新版；这条命令只授权给本地工具栏`, async () => {
    const env = await bootSettings({ newer: "0.1.4" });
    const before = env.calls.length;
    pick(env).click();
    assert.deepEqual(env.calls.slice(before), [{ command, args: undefined }]);
    await settle();
    assert.ok(dotShown(env, "about"), "红点照旧");
    assert.deepEqual(env.navigations, [], "不能在工具栏 WebView 自身导航");

    const permission = "allow-" + command.replaceAll("_", "-");
    const remoteCaps = ["src-tauri/capabilities/default.json", "src-tauri/capabilities/practice-marks.json", "src-tauri/capabilities/dev/loopback.json"]
      .map((file) => readFileSync(path.join(REPO_ROOT, file), "utf8"));
    assert.ok(remoteCaps.every((text) => !text.includes(permission)));
    assert.ok(readFileSync(path.join(REPO_ROOT, "src-tauri/capabilities/toolbar.json"), "utf8").includes(`"${permission}"`));
  });
}

test("关掉设置页面再打开，「已是最新」和「检查失败」不再显示（重开仍停在「关于」）", async () => {
  for (const check of [() => Promise.resolve(null), () => Promise.reject(new Error("超时"))]) {
    const env = await bootSettings({ check });
    env.settingsNav("about").click();
    env.settingsCheck().click();
    await settle();
    assert.notEqual(env.settingsResult().textContent, "");
    await env.setOpen(false);
    await env.setOpen(true);
    assert.equal(env.settingsCurrent(), "about");
    assert.equal(env.settingsResult().textContent, "");
    assert.equal(env.settingsCheck().textContent, "检查更新");
  }
});

test("设置页面开着时启动检查才查到新版（Rust 叫工具栏重读）：侧栏「关于」补上红点、不硬切页；「关于」的内容跟着刷新，不冲掉手动检查的结果", async () => {
  const env = await bootSettings();
  assert.equal(env.settingsResult().textContent, "", "前提：打开时还没有新版");
  env.view.newer = "0.2.0";
  env.view.unseen = true;
  await env.refreshToolbar();
  await settle();
  assert.ok(dotShown(env, "about"), "红点提示有新版");
  assert.equal(env.settingsCurrent(), "mark", "用户正看着的那一页不被切走");
  env.settingsNav("about").click();
  assert.equal(env.settingsResult().textContent, "· 新版 v0.2.0");
  assert.equal(env.settingsDownload().textContent, "下载 v0.2.0");

  // 手动查出「已是最新」后又被叫重读：结果照旧
  const manual = await bootSettings({ check: () => Promise.resolve(null) });
  manual.settingsNav("about").click();
  manual.settingsCheck().click();
  await settle();
  assert.equal(manual.settingsResult().textContent, "· 已是最新");
  await manual.refreshToolbar();
  await settle();
  assert.equal(manual.settingsResult().textContent, "· 已是最新");
  assert.equal(sent(manual, "settings_info").length, 2, "重读时顺带重读了版本");
});

test("新版只在用户自己在工具栏里关掉设置页面、且当时「关于」页正显示着新版，或点了「下载」时才记成看过（深审 #1 及定向复核：粉笔页面开着设置页面多久都不算）", async () => {
  const env = await bootSettings({ newer: "0.2.0" });
  assert.equal(env.settingsResult().textContent, "· 新版 v0.2.0");
  env.advance(60000);
  assert.equal(sent(env, "mark_update_seen").length, 0, "开着多久都不算（谁打开的都一样）");
  env.settingsBack().click();
  assert.equal(sent(env, "mark_update_seen").length, 1, "用户自己点「‹ 返回刷题」关掉：显示着新版，记下看过");
  assert.equal(sent(env, "toggle_settings").length, 1);

  const esc = await bootSettings({ newer: "0.2.0" });
  press(esc, { code: "Escape", key: "Escape" });
  assert.equal(sent(esc, "mark_update_seen").length, 1, "在工具栏里按 Esc 关掉也算");

  const gear = await bootSettings({ newer: "0.2.0" });
  gear.toolbarSettings().click();
  assert.equal(sent(gear, "mark_update_seen").length, 1, "点齿轮关掉也算");

  const shortcut = await bootSettings({ newer: "0.2.0" });
  press(shortcut, { code: "Comma", key: ",", metaKey: true });
  assert.equal(sent(shortcut, "toggle_settings").length, 1);
  assert.equal(sent(shortcut, "mark_update_seen").length, 1, "在工具栏里按设置的快捷键关掉也算");

  const elsewhere = await bootSettings({ newer: "0.2.0" });
  elsewhere.settingsNav("keys").click();
  elsewhere.settingsBack().click();
  assert.equal(sent(elsewhere, "toggle_settings").length, 1);
  assert.equal(sent(elsewhere, "mark_update_seen").length, 0, "切到别的页再关：新版此刻没显示着，不算看过");

  const remote = await bootSettings({ newer: "0.2.0" });
  await remote.setOpen(false);
  assert.equal(sent(remote, "mark_update_seen").length, 0, "Rust 那边关掉（粉笔页面经快捷键入口）不算");

  const download = await bootSettings({ newer: "0.2.0" });
  download.settingsDownload().click();
  await settle();
  assert.equal(sent(download, "mark_update_seen").length, 1, "点了「下载」算");

  const none = await bootSettings({ newer: null });
  none.settingsNav("about").click();
  none.settingsBack().click();
  assert.equal(sent(none, "mark_update_seen").length, 0, "没有新版时关掉不发");

  // Rust 那边：开关设置页面不再记已读；记已读的命令只给本地工具栏
  const rust = readFileSync(path.join(REPO_ROOT, "src-tauri/src/toolbar.rs"), "utf8");
  const toggle = rust.slice(rust.indexOf("pub async fn toggle_settings"), rust.indexOf("fn hint_script"));
  assert.doesNotMatch(toggle, /mark_seen\(/);
  const remoteCaps = ["src-tauri/capabilities/default.json", "src-tauri/capabilities/practice-marks.json", "src-tauri/capabilities/dev/loopback.json"]
    .map((file) => readFileSync(path.join(REPO_ROOT, file), "utf8"));
  assert.ok(remoteCaps.every((text) => !text.includes("allow-mark-update-seen")));
  assert.match(readFileSync(path.join(REPO_ROOT, "src-tauri/capabilities/toolbar.json"), "utf8"), /allow-mark-update-seen/);
});

test("上次那页只记在这次运行里：因为有新版停在「关于」、没切页就关掉的，看过之后再打开照样停在「关于」；切到别的页再关的，下次停在那一页", async () => {
  const env = await bootSettings({ newer: "0.2.0" });
  assert.equal(env.settingsCurrent(), "about");
  env.settingsBack().click();
  await settle();
  assert.equal(env.view.unseen, false, "前提：关掉时记下看过了");
  await env.setOpen(false);
  await env.setOpen(true);
  assert.equal(env.settingsCurrent(), "about", "打开时停的那一页也算上次那页");
  assert.ok(!dotShown(env, "about"));

  const moved = await bootSettings({ newer: "0.2.0" });
  moved.settingsNav("review").click();
  await moved.setOpen(false);
  moved.view.unseen = false;
  await moved.setOpen(true);
  assert.equal(moved.settingsCurrent(), "review");

  const unseen = await bootSettings({ newer: "0.2.0" });
  unseen.settingsNav("review").click();
  await unseen.setOpen(false);
  await unseen.setOpen(true);
  assert.equal(unseen.settingsCurrent(), "about", "新版还没看过：再打开仍先停在「关于」");
});

/* 把按钮上显示出来的键位文字，按"用户读标签、照着自己按"的方式翻成事件。
 * 只做字形 → 事件字段的映射，不复制生产代码的匹配逻辑。 */
const MOD_GLYPHS = ["⌘", "⌃", "⌥", "⇧", "Ctrl", "Alt", "Shift"];
const MOD_FIELDS = {
  "⌘": "metaKey",
  "⌃": "ctrlKey",
  "⌥": "altKey",
  "⇧": "shiftKey",
  Ctrl: "ctrlKey",
  Alt: "altKey",
  Shift: "shiftKey",
};
const KEY_EVENTS = {
  "[": { code: "BracketLeft", key: "[" },
  "]": { code: "BracketRight", key: "]" },
  R: { code: "KeyR", key: "r" },
  B: { code: "KeyB", key: "b" },
  "←": { code: "ArrowLeft", key: "ArrowLeft" },
  "→": { code: "ArrowRight", key: "ArrowRight" },
};

function pressLabel(env, label) {
  const event = {};
  let rest = label ?? "";
  for (;;) {
    const glyph = MOD_GLYPHS.find((candidate) => rest.startsWith(candidate));
    if (!glyph) break;
    event[MOD_FIELDS[glyph]] = true;
    rest = rest.slice(glyph.length).replace(/^\+/, "");
  }
  const keyEvent = KEY_EVENTS[rest];
  assert.ok(keyEvent, `认不出这个键位提示：${label}`);
  return press(env, { ...keyEvent, ...event });
}

test("本地工具栏显示的键位与实际动作一致，站点共用同一份绑定", async () => {
  for (const platform of ["MacIntel", "Win32"]) {
    const env = await bootToolbar({ platform });
    for (const action of ["back", "forward", "reload", "catalog"]) {
      const event = pressLabel(env, env.hintText(env.toolbarButton(action)));
      assert.equal(event.defaultPrevented, true);
      assert.deepEqual(env.calls.at(-1), { command:"toolbar_action", args:{action} });
    }
    pressLabel(env, env.hintText(env.toolbarToggle()));
    assert.equal(env.calls.at(-1).command, "toggle_toolbar");
  }
});

test("Rust 让工具栏提示一句（标记没保存上）：展开时在状态位、收起时在细条上都看得见，过一会儿自己撤掉", async () => {
  const text = "标记没保存上：这份练习的标记太多了（最多 500 处）";
  const env = await bootToolbar();
  env.window.__fenbiShowError(text);
  assert.equal(env.document.querySelector(".fenbi-toolbar-status").textContent, text);
  assert.equal(env.document.querySelector(".fenbi-toolbar-status").getAttribute("data-kind"), "error");
  env.advance(8000);
  assert.equal(env.document.querySelector(".fenbi-toolbar-status").textContent, "");

  const collapsed = await bootToolbar({ invoke: () => Promise.resolve([1, true]) });
  collapsed.window.__fenbiShowError(text);
  assert.match(collapsed.toolbarToggle().textContent, /标记没保存上/);
  const label = collapsed.document.querySelector(".fenbi-toolbar-toggle-label");
  assert.equal(label.getAttribute("data-kind"), "error", "收起时报错的把手文字是红的");
  collapsed.advance(8000);
  assert.equal(label.textContent, "展开");
  assert.equal(label.getAttribute("data-kind"), "hint");

  // Rust 那边写盘失败时就是调这个入口（marks.rs 的 notify_toolbar，脚本在 js_calls.rs）
  const rust = readFileSync(path.join(REPO_ROOT, "src-tauri/src/js_calls.rs"), "utf8");
  assert.match(rust, /call\("__fenbiShowError"/);
});

test("粉笔页面操作的回应（page_hint）：只认 HINTS 里的几种，按当前键位拼文案，过一会儿自己撤掉", async () => {
  const env = await bootToolbar();
  const status = () => env.document.querySelector(".fenbi-toolbar-status");
  env.window.__fenbiShowHint("questionCleared", 3);
  assert.equal(status().textContent, "已清除本题 3 处标记，按 ⌘Z 撤销");
  assert.equal(status().getAttribute("data-kind"), "notice");
  env.advance(3000);
  assert.equal(status().textContent, "");

  env.window.__fenbiShowHint("toString", 0);
  env.window.__fenbiShowHint("<b>伪造</b>", 0);
  assert.equal(status().textContent, "", "不认识的 kind（含原型链上的名字）什么都不画");

  const win = await bootToolbar({ platform: "Win32" });
  win.window.__fenbiShowHint("marksHidden", 0);
  assert.equal(win.document.querySelector(".fenbi-toolbar-status").textContent, "划词标记已隐藏，按 V 显示");

  const collapsed = await bootToolbar({ invoke: () => Promise.resolve([1, true]) });
  collapsed.window.__fenbiShowHint("marksShown", 0);
  assert.equal(collapsed.document.querySelector(".fenbi-toolbar-toggle-label").textContent, "划词标记已显示", "收起时回应写在把手上");
});

test("换笔颜色的回应前面画一个那种颜色的小圆点（颜色按用户设置）", async () => {
  const custom = structuredClone(DEFAULT_SETTINGS);
  custom.highlight.colors = ["#111111", "#ab12cd", "#333333"];
  const env = await bootToolbar({
    invoke(command) {
      if (command === "toolbar_state") return Promise.resolve([1, false, false, false]);
      if (command === "feature_settings") return Promise.resolve([structuredClone(custom), structuredClone(DEFAULT_SETTINGS), structuredClone(SETTINGS_RULES)]);
      return Promise.resolve(null);
    },
  });
  await settle();
  env.window.__fenbiShowHint("penColor", 1);
  const status = env.document.querySelector(".fenbi-toolbar-status");
  const swatch = status.children.find((child) => child.className === "fenbi-toolbar-swatch");
  assert.ok(swatch, "有色点");
  assert.equal(swatch.style.background, "#ab12cd");
  assert.equal(swatch.getAttribute("aria-hidden"), "true");
  assert.equal(status.textContent, "之后标记用第 2 种颜色");
  env.window.__fenbiShowHint("marksShown", 0);
  assert.ok(!status.children.some((child) => child.className === "fenbi-toolbar-swatch"), "别的回应没有色点");
});

test("设置里改了工具栏快捷键：按钮上的提示和工具栏里按键都按新键位；存下新设置后提示立即跟着变", async () => {
  const custom = structuredClone(DEFAULT_SETTINGS);
  custom.shortcuts.keys.back = { mac: "Alt+ArrowLeft", win: "Ctrl+ArrowLeft" };
  let current = custom;
  const env = await bootToolbar({
    invoke(command, args) {
      if (command === "toolbar_state") return Promise.resolve([1, false, false, false]);
      if (command === "feature_settings") return Promise.resolve([structuredClone(current), structuredClone(DEFAULT_SETTINGS), structuredClone(SETTINGS_RULES)]);
      return Promise.resolve(null);
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.hintText(env.toolbarButton("back")), "⌥←");
  assert.equal(press(env, { code: "BracketLeft", key: "[", metaKey: true }).defaultPrevented, false, "旧键不再拦");
  const event = press(env, { code: "ArrowLeft", key: "ArrowLeft", altKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(env.calls.at(-1), { command: "toolbar_action", args: { action: "back" } });
});

test("目录进练习、交卷进解析以及浏览器前进后退，立即更新提示；同类页面切换不通知", async () => {
  let revision = 0;
  let practice = false;
  const toolbar = await bootToolbar({
    invoke(command) {
      if (command === "toolbar_state") return Promise.resolve([revision, false, false, false, practice]);
      if (command === "feature_settings") return Promise.resolve([DEFAULT_SETTINGS, DEFAULT_SETTINGS, SETTINGS_RULES]);
      return Promise.resolve(null);
    },
  });
  const calls = [];
  const page = await boot({
    url: "https://spa.fenbi.com/tiku",
    // WKWebView 可能暴露 navigation 却不为站点的 pushState 发 currententrychange。
    preload: "window.navigation = new EventTarget();",
    invoke(command, args, { location }) {
      if (command === "practice_page_changed") {
        calls.push(location.pathname);
        assert.equal(args, undefined);
        practice = ["/ti/exam/exercise/123", "/ti/memorize/123"].includes(location.pathname);
        revision++;
        toolbar.window.__fenbiApplyToolbarState([revision, false, false, false, practice]);
        return Promise.resolve();
      }
      return Promise.resolve([0, "pending"]);
    },
  });
  const back = () => toolbar.toolbarButton("back").getAttribute("title");
  assert.equal(back(), "返回上一页 (⌘[)");
  toolbar.toolbarButton("back").dispatch("mouseenter");
  toolbar.window.__fenbiShowHint("collected", 0);
  page.history.pushState(null, "", "/ti/exam/exercise/123");
  await settle();
  assert.equal(back(), "返回上一页");
  assert.equal(toolbar.document.querySelector(".fenbi-toolbar-status").textContent, "已点本题的收藏");
  toolbar.advance(3000);
  assert.equal(toolbar.document.querySelector(".fenbi-toolbar-status").textContent, "返回上一页");
  page.history.replaceState(null, "", "/ti/memorize/123");
  page.history.pushState(null, "", "/ti/exam/solution/123");
  await settle();
  assert.equal(back(), "返回上一页 (⌘[)");
  page.history.back();
  assert.equal(calls.length, 2, "popstate 监听中原生 URL 仍可能停在解析页");
  page.advance(0);
  await settle();
  assert.equal(back(), "返回上一页");
  page.history.forward();
  page.advance(0);
  await settle();
  assert.equal(back(), "返回上一页 (⌘[)");
  page.history.replaceState(null, "", "/ti/exam/report/123");
  assert.deepEqual(calls, ["/ti/exam/exercise/123", "/ti/exam/solution/123", "/ti/memorize/123", "/ti/exam/solution/123"]);
});

test("5 类键位提示随页面、开关和实际绑定切换，未保存提醒在每种组合都可见", async () => {
  const messages = [
    ["marksHidden", 0, "划词标记已隐藏", "，按 V 显示"],
    ["questionCleared", 3, "已清除本题 3 处标记", "，按 ⌘Z 撤销"],
    ["collected", 0, "已点本题的收藏", "，再按 S 撤回"],
    ["flagged", 0, "已点本题的标记", "，再按 M 撤回"],
    ["solutionToggled", 1, "已展开这道题的解析", "，再按 E 收起"],
    ["solutionToggled", 0, "已收起这道题的解析", "，再按 E 展开"],
    ["hoverQuestion", 0, "先把鼠标移到要操作的题目上", ""],
    ["leaveBlocked", 0, "笔记还没保存，先保存或取消再离开", ""],
    ["leaveConfirm", 0, "笔记还没保存，再点一次就离开本页", ""],
  ];
  for (const practice of [true, false]) {
    for (const hide of [true, false]) {
      for (const unbound of [true, false]) {
        const saved = structuredClone(DEFAULT_SETTINGS);
        saved.shortcuts.hidePracticeKeyHints = hide;
        if (unbound) {
          for (const pair of Object.values(saved.shortcuts.keys)) pair.mac = "";
        }
        const env = await bootToolbar({ invoke(command) {
          return Promise.resolve(command === "toolbar_state"
            ? [1, false, false, false, practice] : [saved, DEFAULT_SETTINGS, SETTINGS_RULES]);
        } });
        const status = env.document.querySelector(".fenbi-toolbar-status");
        for (const [kind, value, text, suffix] of messages) {
          env.window.__fenbiShowHint(kind, value);
          assert.equal(status.textContent, text + (unbound || (practice && hide) ? "" : suffix), kind);
        }
      }
    }
  }
});

test("做题时每个按钮的悬停、焦点和读屏名称均省略键位，包括有新版的展开把手", async () => {
  for (const platform of ["MacIntel", "Win32"]) {
    let collapsed = false;
    const env = await bootToolbar({ platform, invoke(command) {
      return Promise.resolve(command === "toolbar_state"
        ? [collapsed ? 2 : 1, collapsed, true, false, true] : [DEFAULT_SETTINGS, DEFAULT_SETTINGS, SETTINGS_RULES]);
    } });
    const status = env.document.querySelector(".fenbi-toolbar-status");
    const buttons = [
      [env.toolbarButton("back"), "返回上一页"], [env.toolbarButton("forward"), "前进"],
      [env.toolbarButton("reload"), "刷新"], [env.toolbarButton("catalog"), "回题库"],
      [env.toolbarSettings(), "设置"], [env.toolbarToggle(), "收起工具栏"],
    ];
    for (const [button, name] of buttons) {
      assert.equal(button.getAttribute("title"), name);
      assert.equal(button.getAttribute("aria-label"), name);
      for (const event of ["mouseenter", "focus"]) {
        button.dispatch(event);
        assert.equal(status.textContent, name);
      }
    }
    collapsed = true;
    await env.refreshToolbar();
    assert.equal(env.toolbarToggle().getAttribute("aria-label"), "展开工具栏（有新版）");
    assert.equal(env.toolbarToggle().getAttribute("title"), "展开工具栏（有新版）");
    env.window.__fenbiShowHint("flagged", 0);
    assert.equal(env.toolbarToggle().textContent, "已点本题的标记");
  }
});
