/* 设置页面里「版本与更新」下面的几组（划词标记、解析页左右分栏、答案与解析、导航与划词快捷键、题目快捷键）：
   运行真实 toolbar.js + feature-settings.js，断言控件和发给 Rust 的命令。
   样子（间距、颜色、开关的拨钮）按 DESIGN.md 在真实应用里核对。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootToolbar, DEFAULT_SETTINGS, fixture, press } from "../support/boot.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => structuredClone(value);

/** 设置页面开着的工具栏。`save` 决定 Rust 怎么答保存（默认原样存下）。 */
async function bootFeatures({ current = DEFAULT_SETTINGS, save, clear, platform = "MacIntel", toolbar = () => [1, false, false, true] } = {}) {
  const saved = [];
  const env = await bootToolbar({
    platform,
    invoke(command, args) {
      if (command === "toolbar_state") return Promise.resolve(toolbar());
      if (command === "settings_info") return Promise.resolve(["0.1.4", null]);
      if (command === "feature_settings") return Promise.resolve([clone(typeof current === "function" ? current() : current), clone(DEFAULT_SETTINGS)]);
      if (command === "save_feature_settings") {
        saved.push(clone(args.settings));
        return save ? save(args.settings) : Promise.resolve(clone(args.settings));
      }
      if (command === "clear_practice_marks") return clear ? clear() : Promise.resolve(null);
      return Promise.resolve(null);
    },
  });
  await settle();
  const all = (selector) => env.document.querySelectorAll(selector);
  const [markOn, review, remember, splitOn, questionOn, escapeOn] = all(".fenbi-switch");
  const [mode, retention, expand] = all(".fenbi-select");
  const key = (id) => all(".fenbi-key").find((el) => el.getAttribute("data-fenbi-key") === id);
  const reset = (id) => all(".fenbi-key-reset").find((el) => el.getAttribute("data-fenbi-key-reset") === id);
  return Object.assign(env, {
    saved,
    all,
    markOn,
    review,
    remember,
    splitOn,
    questionOn,
    escapeOn,
    mode,
    retention,
    expand,
    key,
    reset,
    resetKeys: all(".fenbi-keys-reset")[0],
    colors: all(".fenbi-color"),
    ratio: all(".fenbi-range")[0],
    ratioValue: all(".fenbi-setting-value")[0],
    width: all(".fenbi-number")[0],
    help: all(".fenbi-setting-help")[0],
    results: () => all(".fenbi-result"),
    lineOf: (control) => (/fenbi-key-controls/.test(control.parentNode.className) ? control.parentNode.parentNode : control.parentNode),
  });
}

function changeTo(control, value) {
  if (typeof value === "boolean") control.checked = value;
  else control.value = value;
  control.dispatch("change");
}

const disabled = (control) => control.getAttribute("disabled") !== null;
const withHighlight = (changes) => ({ ...DEFAULT_SETTINGS, highlight: { ...DEFAULT_SETTINGS.highlight, ...changes } });
/** 默认设置上改几个快捷键：值是 { mac, win }，或一个字符串（两个平台一样）。 */
function withKeys(changes, base = DEFAULT_SETTINGS) {
  const keys = clone(base.shortcuts.keys);
  for (const [id, value] of Object.entries(changes)) keys[id] = typeof value === "string" ? { mac: value, win: value } : value;
  return { ...base, shortcuts: { ...base.shortcuts, keys } };
}

test("打开设置页面读一次功能设置，在「版本与更新」下面画出划词标记、分栏、答案与解析、导航与划词快捷键、题目快捷键几组", async () => {
  const env = await bootFeatures();
  assert.deepEqual(env.all(".fenbi-settings-group").map((h) => [h.tagName, h.textContent]), [
    ["H2", "版本与更新"],
    ["H2", "划词标记"],
    ["H2", "解析页左右分栏"],
    ["H2", "答案与解析"],
    ["H2", "导航与划词快捷键"],
    ["H2", "题目快捷键"],
  ]);
  assert.equal(env.calls.filter((c) => c.command === "feature_settings").length, 1, "工具栏启动时读过一次，打开设置页面不再读");
  assert.equal(env.markOn.checked, true);
  assert.equal(env.markOn.getAttribute("role"), "switch");
  assert.equal(env.mode.value, "release");
  assert.deepEqual(env.colors.map((c) => c.value), DEFAULT_SETTINGS.highlight.colors);
  assert.equal(env.review.checked, true, "解析页显示标记默认开");
  assert.equal(env.remember.checked, true);
  assert.equal(env.retention.value, "0", "标记默认永久保留");
  assert.equal(env.splitOn.checked, false, "分栏默认关");
  assert.equal(env.ratio.value, "64");
  assert.equal(env.ratioValue.textContent, "64%");
  assert.equal(env.ratio.getAttribute("step"), "1", "64 这类不是 5 的倍数的值也能选");
  assert.equal(env.width.value, "1280");
  assert.equal(env.expand.value, "site", "答案默认跟随粉笔");
  assert.deepEqual(env.expand.children.map((o) => o.textContent), ["跟随粉笔", "全部展开", "全部折叠"]);
  assert.equal(env.questionOn.checked, true);
  assert.equal(env.escapeOn.checked, true);
  assert.deepEqual(env.saved, [], "只是打开不保存");
});

test("「导航与划词快捷键」「题目快捷键」两组列出快捷键表里的每一个动作，写着当前平台的键位", async () => {
  const env = await bootFeatures();
  const rows = (title) => {
    const card = env.all(".fenbi-settings-group").find((h) => h.textContent === title).parentNode.children[1];
    return env.all(".fenbi-key").filter((k) => card.contains(k)).map((k) => [k.getAttribute("data-fenbi-key"), k.textContent]);
  };
  assert.deepEqual(rows("导航与划词快捷键"), [
    ["back", "⌘["],
    ["forward", "⌘]"],
    ["reload", "⌘R"],
    ["catalog", "⌘⇧["],
    ["toggle", "⌘⇧B"],
    ["settings", "⌘,"],
    ["toggleMarks", "V"],
    ["nextColor", "C"],
    ["markKey", "H"],
    ["clearQuestion", "⇧⌫"],
    ["undoMark", "⌘Z"],
  ]);
  assert.deepEqual(rows("题目快捷键"), [
    ["collect", "S"],
    ["note", "N"],
    ["draft", "D"],
    ["flag", "M"],
    ["solution", "E"],
    ["prev", "K"],
    ["next", "J"],
    ["answerCard", "A"],
    ["closeLayer", "Esc"],
  ]);
  const win = await bootFeatures({ platform: "Win32" });
  assert.equal(win.key("back").textContent, "Alt+←");
  assert.equal(win.key("catalog").textContent, "Ctrl+Shift+[");
  assert.equal(win.key("clearQuestion").textContent, "Shift+Delete");
  assert.equal(win.key("undoMark").textContent, "Ctrl+Z");
});

test("只有每组第一行的总开关按主行排（72px、名称加粗、不带上分隔线），「记住标记」这类开关是附加行", async () => {
  const env = await bootFeatures();
  const main = env.all(".fenbi-setting-main").map((line) => line.children[0].children[0].textContent);
  assert.deepEqual(main, ["划词标记", "解析页左右分栏", "答案展开方式", "修改快捷键", "题目快捷键"]);
  assert.doesNotMatch(env.lineOf(env.remember).className, /fenbi-setting-main/);
});

test("每个控件都有名字（读屏）：开关、下拉框、录入框、滑块、数字框指向自己那一行的名称", async () => {
  const env = await bootFeatures();
  for (const control of [env.markOn, env.mode, env.key("toggleMarks"), env.key("collect"), env.ratio, env.width, env.expand, env.questionOn, env.escapeOn]) {
    const id = control.getAttribute("aria-labelledby");
    const label = env.all(".fenbi-setting-name").find((el) => el.getAttribute("id") === id);
    assert.ok(label, `${control.className} 没有名字`);
  }
  assert.deepEqual(env.colors.map((c) => c.getAttribute("aria-label")), ["第 1 种颜色", "第 2 种颜色", "第 3 种颜色"]);
});

test("怎么用的一行（单行版）：跟着标记方式、标记键和清本题的键变；V / C 在「导航与划词快捷键」一组里不重复写", async () => {
  const env = await bootFeatures();
  assert.equal(env.help.textContent, "拖选文字松手即标；右键点标记删除、Shift+右键换色；指着题目按 ⇧⌫ 清除本题标记。");
  changeTo(env.mode, "key");
  await settle();
  assert.equal(env.help.textContent, "选中文字按 H 标记；右键点标记删除、Shift+右键换色；指着题目按 ⇧⌫ 清除本题标记。");

  const win = await bootFeatures({ platform: "Win32", current: withKeys({ markKey: "Alt+KeyJ" }, withHighlight({ mode: "key" })) });
  assert.equal(win.help.textContent, "选中文字按 Alt+J 标记；右键点标记删除、Shift+右键换色；指着题目按 Shift+Delete 清除本题标记。");

  const unset = await bootFeatures({ current: withKeys({ markKey: "", clearQuestion: "" }, withHighlight({ mode: "key" })) });
  assert.equal(unset.help.textContent, "选中文字按标记键标记（标记键未设置）；右键点标记删除、Shift+右键换色。", "未设置的键不写键名");
});

test("拨划词总开关：把整份设置交给 Rust 保存；关着时这一组别的控件都禁用", async () => {
  const env = await bootFeatures();
  changeTo(env.markOn, false);
  await settle();
  assert.deepEqual(env.saved, [withHighlight({ enabled: false })]);
  for (const control of [env.mode, env.review, env.remember, env.retention, ...env.colors]) {
    assert.ok(disabled(control), control.className);
  }
  assert.equal(env.lineOf(env.mode).getAttribute("data-disabled"), "");
  for (const id of ["toggleMarks", "nextColor", "clearQuestion"]) {
    assert.equal(env.lineOf(env.key(id)).getAttribute("data-disabled"), "", `${id}：快捷键一组里划词的几行整行变灰`);
    assert.ok(!disabled(env.key(id)), `${id}：键位照样能录（WP-88 风险 1）`);
  }
  assert.ok(!disabled(env.splitOn), "分栏那组不受影响");
  assert.ok(!disabled(env.key("back")), "工具栏的快捷键不受影响");
  assert.ok(!disabled(env.key("collect")), "题目快捷键不受影响");
});

test("标记键只在「选中后按键标记」时生效（不是时整行变灰、仍可预先改键）；保留天数只在记住标记时能改", async () => {
  const env = await bootFeatures();
  const idle = () => env.lineOf(env.key("markKey")).getAttribute("data-disabled") !== null;
  assert.ok(idle());
  assert.ok(!disabled(env.key("markKey")));
  changeTo(env.mode, "key");
  await settle();
  assert.equal(env.saved.at(-1).highlight.mode, "key");
  assert.ok(!idle());

  changeTo(env.retention, "90");
  await settle();
  assert.equal(env.saved.at(-1).highlight.retentionDays, 90);
  changeTo(env.retention, "0");
  await settle();
  assert.equal(env.saved.at(-1).highlight.retentionDays, 0, "永久 = 0");
  changeTo(env.remember, false);
  await settle();
  assert.equal(env.saved.at(-1).highlight.remember, false);
  assert.ok(disabled(env.retention));
});

test("录快捷键：点一下进入录入，按下组合键就保存（只改当前平台那份）；录入时按键不交给工具栏，Esc 只取消录入", async () => {
  const env = await bootFeatures();
  const button = env.key("toggleMarks");
  button.click();
  assert.equal(button.textContent, "请按快捷键…");
  assert.equal(button.getAttribute("aria-pressed"), "true");

  const esc = press(env, { code: "Escape", key: "Escape" });
  assert.equal(esc.defaultPrevented, true);
  assert.equal(env.calls.filter((c) => c.command === "toggle_settings").length, 0, "录入时 Esc 不关设置页面");
  assert.equal(button.textContent, "V");

  button.click();
  assert.equal(press(env, { code: "ShiftLeft", key: "Shift", shiftKey: true }).defaultPrevented, true, "单按修饰键继续等");
  assert.deepEqual(env.saved, []);
  press(env, { code: "KeyM", key: "M", altKey: true, shiftKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.toggleMarks, { mac: "Alt+Shift+KeyM", win: "KeyV" });
  assert.equal(button.textContent, "⌥⇧M");
  assert.equal(button.getAttribute("aria-pressed"), "false");
});

test("「撤销上一步划词标记」的默认键 ⌘Z / Ctrl+Z 是系统撤销键：只有它自己能录回这个键，别的动作照样拒绝", async () => {
  for (const [platform, keyDown] of [
    ["MacIntel", { code: "KeyZ", key: "z", metaKey: true }],
    ["Win32", { code: "KeyZ", key: "z", ctrlKey: true }],
  ]) {
    const custom = await bootFeatures({ platform, current: withKeys({ undoMark: "KeyU" }) });
    custom.key("undoMark").click();
    press(custom, keyDown);
    await settle();
    assert.equal(custom.saved.length, 1, `${platform}：撤销键能改回自己的默认`);

    const other = await bootFeatures({ platform });
    other.key("reload").click();
    press(other, keyDown);
    await settle();
    assert.deepEqual(other.saved, [], `${platform}：别的动作不能占系统撤销键`);
    assert.match(other.results().at(-1).textContent, /是系统常用快捷键/);
  }
});

test("录快捷键：和别的动作（含工具栏、题目快捷键）、系统常用键重复，或是录不了的键，都拒绝并说原因", async () => {
  for (const [platform, keyDown, reason] of [
    ["MacIntel", { code: "BracketLeft", key: "[", metaKey: true }, /^⌘\[ 已用于「返回上一页」，请换一个（Esc 取消）$/],
    ["Win32", { code: "KeyB", key: "B", ctrlKey: true, shiftKey: true }, /^Ctrl\+Shift\+B 已用于「展开 \/ 收起工具栏」，请换一个（Esc 取消）$/],
    ["MacIntel", { code: "KeyC", key: "c" }, /^C 已用于「切换标记颜色」，请换一个（Esc 取消）$/],
    ["MacIntel", { code: "KeyH", key: "h" }, /^H 已用于「标记文字（按键模式下）」，请换一个（Esc 取消）$/],
    ["MacIntel", { code: "KeyS", key: "s" }, /^S 已用于「收藏 \/ 取消收藏」，请换一个（Esc 取消）$/],
    ["MacIntel", { code: "KeyM", key: "m" }, /^M 已用于「标记本题（题号旁）」，请换一个（Esc 取消）$/],
    ["MacIntel", { code: "KeyC", key: "c", metaKey: true }, /^⌘C 是系统常用快捷键，请换一个（Esc 取消）$/],
    ["Win32", { code: "KeyV", key: "v", ctrlKey: true }, /^Ctrl\+V 是系统常用快捷键，请换一个（Esc 取消）$/],
    ["Win32", { code: "F4", key: "F4", altKey: true }, /^Alt\+F4 是系统常用快捷键，请换一个（Esc 取消）$/],
    // WP-86 #3：平台的重做键（笔记框里按重做不能变成刷新）
    ["MacIntel", { code: "KeyZ", key: "z", metaKey: true, shiftKey: true }, /^⌘⇧Z 是系统常用快捷键，请换一个（Esc 取消）$/],
    ["Win32", { code: "KeyY", key: "y", ctrlKey: true }, /^Ctrl\+Y 是系统常用快捷键，请换一个（Esc 取消）$/],
    ["Win32", { code: "KeyZ", key: "Z", ctrlKey: true, shiftKey: true }, /^Ctrl\+Shift\+Z 是系统常用快捷键，请换一个（Esc 取消）$/],
    ["MacIntel", { code: "Space", key: " " }, /^不支持此键，请用字母、数字、方向键、F1–F12 或常用符号（可加 ⌘ ⌥ ⌃ ⇧；Esc 取消）$/],
    ["Win32", { code: "Tab", key: "Tab" }, /^不支持此键，请用字母、数字、方向键、F1–F12 或常用符号（可加 Ctrl、Alt、Shift；Esc 取消）$/],
  ]) {
    const env = await bootFeatures({ platform });
    env.key("toggleMarks").click();
    press(env, keyDown);
    await settle();
    assert.deepEqual(env.saved, [], `${platform} ${keyDown.code}`);
    const row = env.results().at(-1);
    assert.equal(row.getAttribute("data-kind"), "error");
    assert.match(row.textContent, reason);
    assert.ok(row.scrolledIntoView, "结果行在长卡片底部，出现时要滚进视口");
    assert.equal(env.key("toggleMarks").getAttribute("aria-pressed"), "true", "被拒后还在录入，可以直接再按一个");
  }
});

test("快捷键「恢复默认」：单项恢复只改这一项的当前平台；「全部恢复默认」换回整张默认表；已经是默认时置灰", async () => {
  const env = await bootFeatures({ current: withKeys({ collect: { mac: "Shift+KeyS", win: "Alt+KeyS" }, back: { mac: "Alt+ArrowLeft", win: "Alt+ArrowLeft" } }) });
  assert.equal(env.key("collect").textContent, "⇧S");
  assert.ok(disabled(env.reset("draft")), "没改过的那项置灰");
  assert.ok(!disabled(env.reset("collect")));
  assert.ok(!disabled(env.resetKeys));
  env.reset("collect").click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.collect, { mac: "KeyS", win: "Alt+KeyS" }, "Windows 那份不动");
  assert.equal(env.key("collect").textContent, "S");
  assert.ok(disabled(env.reset("collect")));
  env.resetKeys.click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys, DEFAULT_SETTINGS.shortcuts.keys);
  assert.equal(env.key("back").textContent, "⌘[");
  assert.ok(disabled(env.resetKeys));
});

test("题目快捷键总开关、按键关闭草稿与弹窗开关：存进设置；关着时对应的几行整行变灰", async () => {
  const env = await bootFeatures();
  const idle = (id) => env.lineOf(env.key(id)).getAttribute("data-disabled") !== null;
  changeTo(env.questionOn, false);
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.question, false);
  for (const id of ["collect", "note", "draft", "flag", "solution", "prev", "next", "answerCard"]) assert.ok(idle(id), id);
  assert.ok(!idle("closeLayer"), "Esc 有自己的开关");
  changeTo(env.escapeOn, false);
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.escape, false);
  assert.ok(idle("closeLayer"));
  assert.ok(!disabled(env.escapeOn), "开关本身照样能拨回来");
});

test("WP-88 风险 1：停用的那几行只是变灰，键位录入和单项「恢复默认」照样能点，能预先改键、腾出被占的键", async () => {
  const env = await bootFeatures({ current: withKeys({ collect: "Shift+KeyS" }, { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, question: false } }) });
  assert.ok(!disabled(env.key("draft")));
  assert.ok(!disabled(env.reset("collect")), "改过的那项能恢复默认");
  env.key("draft").click();
  press(env, { code: "KeyX", key: "x" });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.draft, { mac: "KeyX", win: "KeyD" }, "题目快捷键关着也能改键");
  env.reset("collect").click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.collect, { mac: "KeyS", win: "Shift+KeyS" });
});

test("WP-88 风险 2：点键位开始录入时不滚动（提示行在长卡片底部也不把刚点的行顶走）；报错时才滚进视口", async () => {
  const env = await bootFeatures();
  env.key("back").click();
  const hint = env.results().at(-1);
  assert.equal(hint.getAttribute("data-kind"), "hint");
  assert.ok(!hint.scrolledIntoView, "只是提示，不滚");
  press(env, { code: "KeyV", key: "v" });
  const error = env.results().at(-1);
  assert.equal(error.getAttribute("data-kind"), "error");
  assert.ok(error.scrolledIntoView, "报错要看得见");
});

test("WP-86 #1 老用户升级后被旧划词键占掉的动作显示「未设置」，点开能录；横栏提示只写名字", async () => {
  const migrated = JSON.parse(fixture("v2-settings-migrated.json"));
  const env = await bootFeatures({ current: migrated });
  assert.equal(env.key("collect").textContent, "未设置");
  assert.equal(env.key("toggleMarks").textContent, "S", "旧键优先");
  assert.ok(!disabled(env.reset("collect")), "能恢复默认（和 S 撞上时 Rust 会拒并说原因）");
  env.key("collect").click();
  press(env, { code: "KeyS", key: "s" });
  await settle();
  assert.match(env.results().at(-1).textContent, /^S 已用于「显示 \/ 隐藏划词标记」/, "S 还被旧键占着");
  press(env, { code: "KeyS", key: "S", shiftKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.collect, { mac: "Shift+KeyS", win: "" }, "只录当前平台那份");
  assert.equal(env.key("collect").textContent, "⇧S");

  const unsetBack = await bootFeatures({ current: withKeys({ back: "" }) });
  assert.equal(unsetBack.hintText(unsetBack.toolbarButton("back")), null, "未设置时提示里没有键位");
  assert.equal(unsetBack.toolbarButton("back").getAttribute("aria-label"), "返回上一页");
});

test("答案展开方式、解析页显示标记：选了就存", async () => {
  const env = await bootFeatures();
  changeTo(env.expand, "collapse");
  await settle();
  assert.equal(env.saved.at(-1).solution.expand, "collapse");
  changeTo(env.review, false);
  await settle();
  assert.equal(env.saved.at(-1).highlight.review, false);
});

test("在设置页面改了工具栏快捷键：存下后横栏按钮上的提示立即换成新键位", async () => {
  const env = await bootFeatures();
  assert.equal(env.hintText(env.toolbarButton("back")), "⌘[");
  env.key("back").click();
  press(env, { code: "ArrowLeft", key: "ArrowLeft", altKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.back, { mac: "Alt+ArrowLeft", win: "Alt+ArrowLeft" });
  assert.equal(env.hintText(env.toolbarButton("back")), "⌥←");
});

test("改颜色：存小写 #rrggbb；「恢复默认」换回 Rust 给的默认颜色", async () => {
  const env = await bootFeatures({ current: withHighlight({ colors: ["#000000", "#111111", "#222222"] }) });
  changeTo(env.colors[1], "#ABCDEF");
  await settle();
  assert.deepEqual(env.saved.at(-1).highlight.colors, ["#000000", "#abcdef", "#222222"]);
  env.all(".fenbi-reset-colors")[0].click();
  await settle();
  assert.deepEqual(env.saved.at(-1).highlight.colors, DEFAULT_SETTINGS.highlight.colors);
});

test("左栏占比：拖动时数字跟着变，松手才保存", async () => {
  const env = await bootFeatures();
  env.ratio.value = "35";
  env.ratio.dispatch("input");
  assert.equal(env.ratioValue.textContent, "35%");
  assert.deepEqual(env.saved, []);
  env.ratio.dispatch("change");
  await settle();
  assert.equal(env.saved.at(-1).split.leftPercent, 35);
});

test("分栏宽度：范围外不保存、退回原值并提示；范围内保存；关掉分栏时比例和宽度禁用", async () => {
  const env = await bootFeatures();
  changeTo(env.width, "300");
  await settle();
  assert.deepEqual(env.saved, []);
  assert.equal(env.width.value, "1280");
  assert.match(env.results().at(-1).textContent, /960–2560/);

  changeTo(env.width, "1600");
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 1600);
  assert.equal(env.results().length, 0, "保存成功后提示撤掉");

  changeTo(env.splitOn, false);
  await settle();
  assert.equal(env.saved.at(-1).split.enabled, false);
  assert.ok(disabled(env.ratio) && disabled(env.width));
});

/** Rust 的保存先不回：每次保存进队，由测试按顺序放行（原样存下）。 */
function heldSaves() {
  const held = [];
  return {
    held,
    save: (settings) => new Promise((resolve) => held.push(() => resolve(clone(settings)))),
    async releaseNext() {
      held.shift()();
      await settle();
    },
  };
}

test("第一份回执回来前连改比例和宽度：按操作顺序串行保存，最终控件、保存的整份、推给页面的都两项俱在", async () => {
  const rust = heldSaves();
  const env = await bootFeatures({ save: rust.save });
  env.ratio.value = "65";
  env.ratio.dispatch("change");
  changeTo(env.width, "1700");
  await settle();
  assert.equal(env.saved.length, 1, "同一时间只有一个保存在路上");
  assert.deepEqual([env.saved[0].split.leftPercent, env.saved[0].split.minWidth], [65, 1280]);
  assert.equal(env.ratio.value, "65", "界面按最新意图画");
  assert.equal(env.width.value, "1700");

  await rust.releaseNext();
  assert.equal(env.saved.length, 2);
  assert.deepEqual([env.saved[1].split.leftPercent, env.saved[1].split.minWidth], [65, 1700], "第二份从最新意图算，不是从上次确认的快照算");
  await rust.releaseNext();
  assert.equal(env.ratio.value, "65");
  assert.equal(env.width.value, "1700");
  // Rust 每存下一份就原样推给粉笔页面：最后推出去的就是最后存下的那份
  assert.deepEqual([env.saved.at(-1).split.leftPercent, env.saved.at(-1).split.minWidth], [65, 1700]);
});

test("第一份回执回来前关掉「记住标记」再改颜色：两项都保存，后一次不会把记住标记悄悄打开", async () => {
  const rust = heldSaves();
  const env = await bootFeatures({ save: rust.save });
  changeTo(env.remember, false);
  changeTo(env.colors[0], "#123456");
  await settle();
  assert.equal(env.remember.checked, false);
  assert.equal(env.colors[0].value, "#123456");
  await rust.releaseNext();
  await rust.releaseNext();
  const last = env.saved.at(-1).highlight;
  assert.equal(last.remember, false);
  assert.equal(last.colors[0], "#123456");
  assert.equal(env.remember.checked, false);
  assert.equal(env.colors[0].value, "#123456");
});

test("排着队时前一份被 Rust 拒：只退回那一批，后面排着的改动照常保存", async () => {
  const held = [];
  const env = await bootFeatures({ save: (settings) => new Promise((resolve, reject) => held.push({ settings, resolve, reject })) });
  changeTo(env.markOn, false);
  changeTo(env.splitOn, false);
  await settle();
  held.shift().reject("设置保存失败：磁盘满了");
  await settle();
  assert.equal(env.markOn.checked, true, "被拒的那项退回");
  assert.equal(env.splitOn.checked, false);
  assert.deepEqual([env.saved[1].highlight.enabled, env.saved[1].split.enabled], [true, false]);
  const next = held.shift();
  next.resolve(clone(next.settings));
  await settle();
  assert.equal(env.splitOn.checked, false);
});

test("颜色已经是默认时「恢复默认」置灰；改过颜色才能点", async () => {
  const env = await bootFeatures();
  const reset = env.all(".fenbi-reset-colors")[0];
  assert.ok(disabled(reset));
  changeTo(env.colors[2], "#000000");
  await settle();
  assert.ok(!disabled(reset));
  reset.click();
  await settle();
  assert.ok(disabled(reset));
});

test("Rust 拒绝保存：说出原因，控件退回保存前的值", async () => {
  const env = await bootFeatures({ save: () => Promise.reject("设置没有保存：磁盘满了") });
  changeTo(env.markOn, false);
  await settle();
  assert.equal(env.markOn.checked, true);
  const row = env.results().at(-1);
  assert.equal(row.getAttribute("data-kind"), "error");
  assert.match(row.textContent, /磁盘满了/);
});

test("清除全部标记：先确认一次；取消就什么都不发，确认只发一次清除命令", async () => {
  const env = await bootFeatures();
  env.all(".fenbi-clear")[0].click();
  assert.match(env.results().at(-1).textContent, /将清空所有练习的标记，无法恢复/);
  env.all(".fenbi-clear-cancel")[0].click();
  assert.equal(env.results().length, 0);
  assert.equal(env.calls.filter((c) => c.command === "clear_practice_marks").length, 0);

  env.all(".fenbi-clear")[0].click();
  env.all(".fenbi-clear-confirm")[0].click();
  await settle();
  assert.deepEqual(env.calls.filter((c) => c.command === "clear_practice_marks"), [{ command: "clear_practice_marks", args: undefined }]);
  assert.equal(env.results().at(-1).getAttribute("data-kind"), "ok");
  assert.match(env.results().at(-1).textContent, /已清除全部标记/);
});

test("关掉设置页面再打开（第一份保存的回执还没回来）：重开后显示的就是队列里最新的意图，接着改不会被旧队列盖掉；最终界面、磁盘、推给页面的一致", async () => {
  // Rust 那边：磁盘上的设置、每存下一份就推给粉笔页面一次
  let disk = clone(DEFAULT_SETTINGS);
  const pushed = [];
  const held = [];
  let open = true;
  let revision = 1;
  const env = await bootFeatures({
    current: () => disk,
    toolbar: () => [revision, false, false, open],
    save: (settings) =>
      new Promise((resolve) =>
        held.push(() => {
          disk = clone(settings);
          pushed.push(clone(settings));
          resolve(clone(settings));
        })
      ),
  });
  const controls = () => ({
    remember: env.all(".fenbi-switch")[2],
    ratio: env.all(".fenbi-range")[0],
    width: env.all(".fenbi-number")[0],
  });
  const toggleSettings = async (next) => {
    open = next;
    revision++;
    await env.refreshToolbar();
    await settle();
  };

  controls().ratio.value = "65";
  controls().ratio.dispatch("change");
  changeTo(controls().width, "1700");
  await settle();
  assert.equal(held.length, 1, "第一份保存还在路上");

  await toggleSettings(false);
  assert.equal(env.settingsPage(), null, "前提：设置页面关掉了");
  await toggleSettings(true);
  const reopened = controls();
  assert.equal(reopened.ratio.value, "65", "重开后显示队列里最新的意图，不是磁盘上还没更新的那份");
  assert.equal(reopened.width.value, "1700");
  assert.equal(reopened.remember.checked, true);

  changeTo(reopened.remember, false);
  await settle();
  while (held.length) {
    held.shift()();
    await settle();
  }
  const expected = [false, 65, 1700];
  const pick = (s) => [s.highlight.remember, s.split.leftPercent, s.split.minWidth];
  assert.deepEqual(pick(disk), expected, "磁盘上三项俱在");
  assert.deepEqual(pick(pushed.at(-1)), expected, "最后推给粉笔页面的也是这份");
  const final = controls();
  assert.deepEqual([final.remember.checked, Number(final.ratio.value), Number(final.width.value)], expected, "界面一致");

  // 再关掉重开：照样是这份
  await toggleSettings(false);
  await toggleSettings(true);
  const again = controls();
  assert.deepEqual([again.remember.checked, Number(again.ratio.value), Number(again.width.value)], expected);
});
