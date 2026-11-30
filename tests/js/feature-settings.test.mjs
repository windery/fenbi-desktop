/* 设置页面里除「版本与更新」外的几组（划词标记、解析页、题目快捷键、工具栏快捷键）：
   运行真实 toolbar.js + feature-settings.js，断言控件、显隐和发给 Rust 的命令。
   样子（间距、颜色、开关的拨钮）按 DESIGN.md 在真实应用里核对。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootToolbar, DEFAULT_SETTINGS, fixture, press } from "../support/boot.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => structuredClone(value);

/**
 * 设置页面开着的工具栏。`save` 决定 Rust 怎么答保存（默认原样存下）；
 * `summary(args)` 是 marks_summary 的回答 [练习份数, 标记处数, 会过期的份数]（默认本机没存标记）。
 */
async function bootFeatures({
  current = DEFAULT_SETTINGS,
  save,
  clear,
  summary = () => [0, 0, 0],
  platform = "MacIntel",
  toolbar = () => [1, false, false, true],
  highlights,
  innerWidth,
} = {}) {
  const saved = [];
  const env = await bootToolbar({
    platform,
    highlights,
    preload: innerWidth ? `window.innerWidth = ${innerWidth};` : "",
    invoke(command, args) {
      if (command === "toolbar_state") return Promise.resolve(toolbar());
      if (command === "settings_info") return Promise.resolve(["0.1.4", null]);
      if (command === "feature_settings") return Promise.resolve([clone(typeof current === "function" ? current() : current), clone(DEFAULT_SETTINGS)]);
      if (command === "save_feature_settings") {
        saved.push(clone(args.settings));
        return save ? save(args.settings) : Promise.resolve(clone(args.settings));
      }
      if (command === "clear_practice_marks") return clear ? clear() : Promise.resolve(null);
      if (command === "marks_summary") return Promise.resolve(summary(args));
      return Promise.resolve(null);
    },
  });
  await settle();
  const all = (selector) => env.document.querySelectorAll(selector);
  /* 名称是 name 的那一行（.fenbi-setting），和这一行里的控件。 */
  const rowOf = (name) => all(".fenbi-setting").find((line) => line.children[0].children[0].textContent === name) ?? null;
  const inRow = (name, selector) => {
    const line = rowOf(name);
    return line ? all(selector).find((node) => line.contains(node)) ?? null : null;
  };
  const key = (id) => all(".fenbi-key").find((node) => node.getAttribute("data-fenbi-key") === id);
  const reset = (id) => all(".fenbi-key-reset").find((node) => node.getAttribute("data-fenbi-key-reset") === id);
  const cardOf = (title) => all(".fenbi-settings-group").find((h) => h.textContent === title).parentNode.children[1];
  return Object.assign(env, {
    saved,
    all,
    rowOf,
    cardOf,
    key,
    reset,
    markOn: inRow("划词标记", ".fenbi-switch"),
    review: inRow("解析页显示标记", ".fenbi-switch"),
    splitOn: inRow("解析页左右分栏", ".fenbi-switch"),
    questionOn: inRow("题目快捷键", ".fenbi-switch"),
    escapeOn: inRow("按键关闭草稿、大图与弹窗", ".fenbi-switch"),
    mode: inRow("标记方式", ".fenbi-select"),
    keep: inRow("保存标记", ".fenbi-select"),
    expand: inRow("答案展开方式", ".fenbi-select"),
    colors: all(".fenbi-color"),
    resetColors: all(".fenbi-reset-colors")[0],
    ratio: all(".fenbi-range")[0],
    ratioValue: all(".fenbi-setting-value")[0],
    width: all(".fenbi-number")[0],
    fit: all(".fenbi-fit-width")[0],
    resetKeys: all(".fenbi-keys-reset")[0],
    clearButton: all(".fenbi-clear")[0],
    results: () => all(".fenbi-result"),
    lastResult: () => all(".fenbi-result").at(-1) ?? null,
    askCancel: () => all(".fenbi-ask-cancel")[0] ?? null,
    askConfirm: () => all(".fenbi-ask-confirm")[0] ?? null,
    subOf: (name) => rowOf(name).children[0].children[1]?.textContent ?? null,
    lineOf: (control) => control.closest(".fenbi-setting"),
    sent: (command) => env.calls.filter((call) => call.command === command),
  });
}

function changeTo(control, value) {
  if (typeof value === "boolean") control.checked = value;
  else control.value = value;
  control.dispatch("change");
}

const hidden = (node) => {
  for (let at = node; at && at.getAttribute; at = at.parentNode) if (at.getAttribute("hidden") !== null) return true;
  return false;
};
const disabled = (control) => control.getAttribute("disabled") !== null;
const withHighlight = (changes, base = DEFAULT_SETTINGS) => ({ ...base, highlight: { ...base.highlight, ...changes } });
const withShortcuts = (changes, base = DEFAULT_SETTINGS) => ({ ...base, shortcuts: { ...base.shortcuts, ...changes } });
/** 默认设置上改几个快捷键：值是 { mac, win }，或一个字符串（两个平台一样）。 */
function withKeys(changes, base = DEFAULT_SETTINGS) {
  const keys = clone(base.shortcuts.keys);
  for (const [id, value] of Object.entries(changes)) keys[id] = typeof value === "string" ? { mac: value, win: value } : value;
  return { ...base, shortcuts: { ...base.shortcuts, keys } };
}

const SPLIT_ON_FOR_DRAFT = { ...DEFAULT_SETTINGS, split: { ...DEFAULT_SETTINGS.split, enabled: true } };
const QUESTION_KEYS = ["collect", "note", "draft", "flag", "solution", "prev", "next", "answerCard"];
const HIGHLIGHT_KEYS = ["toggleMarks", "nextColor", "markKey", "clearQuestion", "undoMark"];

/* ── 分组与默认 ─────────────────────────────────────── */

test("分组重排：划词标记、解析页、题目快捷键、工具栏快捷键，「版本与更新」平时放最底下；打开不保存", async () => {
  const env = await bootFeatures();
  assert.deepEqual(env.all(".fenbi-settings-group").map((h) => [h.tagName, h.textContent]), [
    ["H2", "划词标记"],
    ["H2", "解析页"],
    ["H2", "题目快捷键"],
    ["H2", "工具栏快捷键"],
    ["H2", "版本与更新"],
  ]);
  assert.equal(env.sent("feature_settings").length, 1, "工具栏启动时读过一次，打开设置页面不再读");
  assert.deepEqual(env.sent("marks_summary"), [{ command: "marks_summary", args: undefined }], "打开时数一次本机存的标记");
  assert.equal(env.markOn.checked, true);
  assert.equal(env.markOn.getAttribute("role"), "switch");
  assert.equal(env.mode.value, "release");
  assert.deepEqual(env.colors.map((c) => c.value), DEFAULT_SETTINGS.highlight.colors);
  assert.equal(env.review.checked, true, "解析页显示标记默认开");
  assert.equal(env.keep.value, "0", "标记默认一直保存");
  assert.deepEqual(env.keep.children.map((o) => [o.getAttribute("value"), o.textContent]), [
    ["off", "不保存"], ["7", "保存 7 天"], ["30", "保存 30 天"], ["90", "保存 90 天"], ["0", "一直保存"],
  ]);
  assert.equal(env.subOf("保存标记"), "保存在本机，重开应用后仍在；选不保存时已存的不删");
  assert.equal(env.rowOf("记住标记"), null, "「记住标记」「标记保留时长」合成了「保存标记」");
  assert.equal(env.rowOf("标记保留时长"), null);
  assert.equal(env.splitOn.checked, false, "分栏默认关");
  assert.equal(env.ratio.value, "64");
  assert.equal(env.ratioValue.textContent, "64%");
  assert.equal(env.ratio.getAttribute("step"), "1", "64 这类不是 5 的倍数的值也能选");
  assert.equal(env.width.value, "1280");
  assert.equal(env.width.getAttribute("step"), null, "不带 step：任意整数都合法，和校验一致");
  assert.equal(env.expand.value, "site", "答案默认跟随粉笔");
  assert.deepEqual(env.expand.children.map((o) => o.textContent), ["跟随粉笔（答错的展开）", "全部展开", "全部折叠"]);
  assert.equal(env.subOf("答案展开方式"), "进入解析页时自动处理，手动点过的题不再改动");
  assert.equal(env.subOf("解析页显示标记"), "交卷后保留做题时的标记，也可接着标（仅选择题）");
  assert.equal(env.subOf("按键关闭草稿、大图与弹窗"), "在笔记框里按会退出输入，已写的字保留");
  assert.equal(env.questionOn.checked, true);
  assert.equal(env.escapeOn.checked, true);
  assert.deepEqual(env.saved, [], "只是打开不保存");
});

test("快捷键跟着它管的事放：划词的键在「划词标记」，题目和 Esc 在「题目快捷键」，返回到打开设置在「工具栏快捷键」", async () => {
  const env = await bootFeatures();
  const rows = (title) => env.all(".fenbi-key").filter((k) => env.cardOf(title).contains(k)).map((k) => [k.getAttribute("data-fenbi-key"), k.textContent]);
  assert.deepEqual(rows("划词标记"), [
    ["toggleMarks", "V"],
    ["nextColor", "C"],
    ["markKey", "H"],
    ["clearQuestion", "⇧⌫"],
    ["undoMark", "⌘Z"],
  ]);
  assert.deepEqual(rows("题目快捷键"), [
    ["collect", "S"], ["note", "N"], ["draft", "D"], ["flag", "M"], ["solution", "E"],
    ["prev", "K"], ["next", "J"], ["answerCard", "A"], ["closeLayer", "Esc"],
  ]);
  assert.deepEqual(rows("工具栏快捷键"), [
    ["back", "⌘["], ["forward", "⌘]"], ["reload", "⌘R"], ["catalog", "⌘⇧["], ["toggle", "⌘⇧B"], ["settings", "⌘,"],
  ]);
  const win = await bootFeatures({ platform: "Win32" });
  assert.equal(win.key("back").textContent, "Alt+←");
  assert.equal(win.key("catalog").textContent, "Ctrl+Shift+[");
  assert.equal(win.key("clearQuestion").textContent, "Shift+Delete");
  assert.equal(win.key("undoMark").textContent, "Ctrl+Z");
  assert.equal(win.key("settings").textContent, "Ctrl+,");
});

test("每组第一行是主行：划词标记、答案展开方式、题目快捷键；「解析页左右分栏」是附加行", async () => {
  const env = await bootFeatures();
  const main = env.all(".fenbi-setting-main").map((line) => line.children[0].children[0].textContent);
  assert.deepEqual(main, ["划词标记", "答案展开方式", "题目快捷键"]);
  assert.doesNotMatch(env.lineOf(env.splitOn).className, /fenbi-setting-main/);
  assert.equal(env.all(".fenbi-setting-help").length, 0, "单独的说明行并进了主行副文字");
});

test("每个控件都有名字（读屏）：开关、下拉框、录入框、滑块、数字框指向自己那一行的名称", async () => {
  const env = await bootFeatures();
  for (const control of [env.markOn, env.mode, env.keep, env.key("toggleMarks"), env.key("collect"), env.key("back"), env.ratio, env.width, env.expand, env.questionOn, env.escapeOn]) {
    const id = control.getAttribute("aria-labelledby");
    const label = env.all(".fenbi-setting-name").find((el) => el.getAttribute("id") === id);
    assert.ok(label, `${control.className} 没有名字`);
  }
  assert.deepEqual(env.colors.map((c) => c.getAttribute("aria-label")), ["第 1 种颜色", "第 2 种颜色", "第 3 种颜色"]);
  assert.equal(env.reset("back").getAttribute("aria-label"), "「返回上一页」恢复默认");
});

test("划词主行的副文字说清怎么标、删、换色：跟着标记方式和标记键变；mac 写 ⇧+右键，Windows 写 Shift+右键", async () => {
  const env = await bootFeatures();
  assert.equal(env.subOf("划词标记"), "在题目或选项上拖选即标记；右键删除，⇧+右键换色");
  changeTo(env.mode, "key");
  await settle();
  assert.equal(env.subOf("划词标记"), "选中文字按 H 标记；右键删除，⇧+右键换色");

  const win = await bootFeatures({ platform: "Win32", current: withKeys({ markKey: "Alt+KeyJ" }, withHighlight({ mode: "key" })) });
  assert.equal(win.subOf("划词标记"), "选中文字按 Alt+J 标记；右键删除，Shift+右键换色");
  const winRelease = await bootFeatures({ platform: "Win32" });
  assert.equal(winRelease.subOf("划词标记"), "在题目或选项上拖选即标记；右键删除，Shift+右键换色");

  const unset = await bootFeatures({ current: withKeys({ markKey: "" }, withHighlight({ mode: "key" })) });
  assert.equal(unset.subOf("划词标记"), "右键删除，⇧+右键换色（标记键未设置）", "未设置的键不写键名");
});

/* ── 总开关关着时子项收起来 ─────────────────────────────── */

test("划词关掉：存进设置；标记方式、颜色、解析页显示标记、保存标记和划词的快捷键都收起来，别的组不受影响", async () => {
  const env = await bootFeatures();
  changeTo(env.markOn, false);
  await settle();
  assert.deepEqual(env.saved, [withHighlight({ enabled: false })]);
  for (const name of ["标记方式", "颜色", "解析页显示标记", "保存标记"]) assert.ok(hidden(env.rowOf(name)), name);
  for (const id of HIGHLIGHT_KEYS) assert.ok(hidden(env.key(id)), id);
  assert.ok(!hidden(env.lineOf(env.markOn)), "总开关自己还在");
  assert.ok(!disabled(env.markOn));
  assert.ok(!hidden(env.splitOn) && !hidden(env.key("back")) && !hidden(env.key("collect")), "别的组不受影响");
  changeTo(env.markOn, true);
  await settle();
  for (const name of ["标记方式", "颜色", "解析页显示标记", "保存标记"]) assert.ok(!hidden(env.rowOf(name)), `${name} 打开后回来`);
});

test("「清除全部标记」只在本机有存档时出现：划词关着也留着，0 处就不出现", async () => {
  const stored = await bootFeatures({ summary: () => [2, 5, 0], current: withHighlight({ enabled: false }) });
  assert.ok(!hidden(stored.rowOf("清除全部标记")), "关掉功能不等于不想清");
  assert.equal(stored.subOf("清除全部标记"), "已存 2 份练习、共 5 处标记");
  const empty = await bootFeatures({ summary: () => [0, 0, 0] });
  assert.ok(hidden(empty.rowOf("清除全部标记")));
});

test("「松手即标记」时「标记文字（按键模式下）」那一行不出现；换成按键模式就出现", async () => {
  const env = await bootFeatures();
  assert.ok(hidden(env.key("markKey")));
  changeTo(env.mode, "key");
  await settle();
  assert.equal(env.saved.at(-1).highlight.mode, "key");
  assert.ok(!hidden(env.key("markKey")));
});

test("题目快捷键关掉：8 个题目键位收起来，Esc 那一项有自己的开关；Esc 关掉只收它的键位行", async () => {
  const env = await bootFeatures();
  changeTo(env.questionOn, false);
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.question, false);
  for (const id of QUESTION_KEYS) assert.ok(hidden(env.key(id)), id);
  assert.ok(!hidden(env.key("closeLayer")), "Esc 有自己的开关");
  assert.ok(!hidden(env.escapeOn));
  changeTo(env.escapeOn, false);
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.escape, false);
  assert.ok(hidden(env.key("closeLayer")));
  assert.ok(!hidden(env.escapeOn), "开关本身照样能拨回来");
});

test("分栏关着时占比、宽度两行收起来；打开就出现", async () => {
  const env = await bootFeatures();
  assert.ok(hidden(env.ratio) && hidden(env.width));
  changeTo(env.splitOn, true);
  await settle();
  assert.equal(env.saved.at(-1).split.enabled, true);
  assert.ok(!hidden(env.ratio) && !hidden(env.width));
});

test("当前系统不支持 CSS.highlights：划词主开关置灰、子项收起，副文字说明原因", async () => {
  const env = await bootFeatures({ highlights: false });
  assert.ok(disabled(env.markOn));
  assert.equal(env.markOn.checked, false);
  assert.equal(env.subOf("划词标记"), "当前系统的网页组件版本较低，暂不支持划词标记");
  for (const name of ["标记方式", "颜色", "解析页显示标记", "保存标记"]) assert.ok(hidden(env.rowOf(name)), name);
  for (const id of HIGHLIGHT_KEYS) assert.ok(hidden(env.key(id)), id);
  assert.ok(!disabled(env.splitOn), "别的功能照常");
});

/* ── 录快捷键 ─────────────────────────────────────────── */

test("录快捷键：点一下进入录入，提示怎么设为未设置；按下组合键就保存（只改当前平台那份）；Esc 只取消录入", async () => {
  const env = await bootFeatures();
  const button = env.key("toggleMarks");
  button.click();
  assert.equal(button.textContent, "请按快捷键…");
  assert.equal(button.getAttribute("aria-pressed"), "true");
  assert.equal(env.lastResult().textContent, "请按下新的快捷键，按 ⌫ 设为未设置，Esc 取消");

  const esc = press(env, { code: "Escape", key: "Escape" });
  assert.equal(esc.defaultPrevented, true);
  assert.equal(env.sent("toggle_settings").length, 0, "录入时 Esc 不关设置页面");
  assert.equal(button.textContent, "V");

  button.click();
  assert.equal(press(env, { code: "ShiftLeft", key: "Shift", shiftKey: true }).defaultPrevented, true, "单按修饰键继续等");
  assert.deepEqual(env.saved, []);
  press(env, { code: "KeyM", key: "M", altKey: true, shiftKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.toggleMarks, { mac: "Alt+Shift+KeyM", win: "KeyV" });
  assert.equal(button.textContent, "⌥⇧M");
  assert.equal(button.getAttribute("aria-pressed"), "false");

  const win = await bootFeatures({ platform: "Win32" });
  win.key("back").click();
  assert.equal(win.lastResult().textContent, "请按下新的快捷键，按 Backspace 或 Delete 设为未设置，Esc 取消");
});

test("录入时裸按 ⌫ / Delete 把这一项设为「未设置」；带修饰键的照常录", async () => {
  for (const code of ["Backspace", "Delete"]) {
    const env = await bootFeatures();
    env.key("draft").click();
    press(env, { code, key: code });
    await settle();
    assert.deepEqual(env.saved.at(-1).shortcuts.keys.draft, { mac: "", win: "KeyD" }, code);
    assert.equal(env.key("draft").textContent, "未设置");
    assert.equal(env.results().length, 0, "提示撤掉");
  }
  const win = await bootFeatures({ platform: "Win32" });
  win.key("reload").click();
  press(win, { code: "Delete", key: "Delete" });
  await settle();
  assert.deepEqual(win.saved.at(-1).shortcuts.keys.reload, { mac: "Meta+KeyR", win: "" });

  const shifted = await bootFeatures();
  shifted.key("draft").click();
  press(shifted, { code: "Delete", key: "Delete", shiftKey: true });
  await settle();
  assert.deepEqual(shifted.saved.at(-1).shortcuts.keys.draft, { mac: "Shift+Delete", win: "KeyD" });
});

test("「撤销上一步划词标记」的默认键 ⌘Z / Ctrl+Z 是系统撤销键：只有它自己能录回这个键，别的动作照样拒绝", async () => {
  for (const [platform, keyDown, label] of [
    ["MacIntel", { code: "KeyZ", key: "z", metaKey: true }, "⌘Z"],
    ["Win32", { code: "KeyZ", key: "z", ctrlKey: true }, "Ctrl+Z"],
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
    assert.equal(other.lastResult().textContent, `${label} 是系统快捷键，请换一个（Esc 取消）`);
  }
});

test("录快捷键：系统键、空格回车 Tab、录不了的键都拒绝并说原因，还在录入、可以直接再按一个", async () => {
  for (const [platform, keyDown, reason] of [
    ["MacIntel", { code: "KeyC", key: "c", metaKey: true }, "⌘C 是系统快捷键，请换一个（Esc 取消）"],
    ["Win32", { code: "KeyV", key: "v", ctrlKey: true }, "Ctrl+V 是系统快捷键，请换一个（Esc 取消）"],
    ["Win32", { code: "F4", key: "F4", altKey: true }, "Alt+F4 是系统快捷键，请换一个（Esc 取消）"],
    // WP-86 #3：平台的重做键（笔记框里按重做不能变成刷新）
    ["MacIntel", { code: "KeyZ", key: "z", metaKey: true, shiftKey: true }, "⌘⇧Z 是系统快捷键，请换一个（Esc 取消）"],
    ["Win32", { code: "KeyY", key: "y", ctrlKey: true }, "Ctrl+Y 是系统快捷键，请换一个（Esc 取消）"],
    ["Win32", { code: "KeyZ", key: "Z", ctrlKey: true, shiftKey: true }, "Ctrl+Shift+Z 是系统快捷键，请换一个（Esc 取消）"],
    ["MacIntel", { code: "Space", key: " " }, "空格、回车和 Tab 用来操作页面，请换一个键（Esc 取消）"],
    ["MacIntel", { code: "Enter", key: "Enter" }, "空格、回车和 Tab 用来操作页面，请换一个键（Esc 取消）"],
    ["Win32", { code: "Tab", key: "Tab" }, "空格、回车和 Tab 用来操作页面，请换一个键（Esc 取消）"],
    ["MacIntel", { code: "Home", key: "Home" }, "暂不支持这个键，请用字母、数字、方向键或符号键（Esc 取消）"],
  ]) {
    const env = await bootFeatures({ platform });
    env.key("toggleMarks").click();
    press(env, keyDown);
    await settle();
    assert.deepEqual(env.saved, [], `${platform} ${keyDown.code}`);
    const row = env.lastResult();
    assert.equal(row.getAttribute("data-kind"), "error");
    assert.equal(row.textContent, reason);
    assert.ok(row.scrolledIntoView, "结果行在长卡片底部，出现时要滚进视口");
    assert.equal(env.key("toggleMarks").getAttribute("aria-pressed"), "true", "被拒后还在录入，可以直接再按一个");
  }
});

test("快捷键冲突一键改绑：问一句、默认焦点在「改绑」；点了在同一次保存里把对方置为未设置、本行设成这个键", async () => {
  for (const [platform, keyDown, text, other] of [
    ["MacIntel", { code: "KeyS", key: "s" }, "S 已用于「收藏 / 取消收藏」，改绑到这里吗？原来的会变成未设置", "collect"],
    ["MacIntel", { code: "BracketLeft", key: "[", metaKey: true }, "⌘[ 已用于「返回上一页」，改绑到这里吗？原来的会变成未设置", "back"],
    ["Win32", { code: "KeyB", key: "B", ctrlKey: true, shiftKey: true }, "Ctrl+Shift+B 已用于「展开 / 收起工具栏」，改绑到这里吗？原来的会变成未设置", "toggle"],
  ]) {
    const env = await bootFeatures({ platform });
    env.key("toggleMarks").click();
    press(env, keyDown);
    await settle();
    assert.deepEqual(env.saved, [], "问之前不存");
    assert.equal(env.lastResult().textContent.replace("取消改绑", ""), text);
    assert.equal(env.key("toggleMarks").getAttribute("aria-pressed"), "false", "录入结束，等用户选");
    assert.equal(env.document.activeElement, env.askConfirm(), "默认焦点在「改绑」：用户刚按下的就是这个意图");
    assert.equal(env.askConfirm().textContent, "改绑");
    env.askConfirm().click();
    await settle();
    assert.equal(env.saved.length, 1, "同一次保存");
    const saved = env.saved[0].shortcuts.keys;
    const theKey = platform === "MacIntel" ? "mac" : "win";
    assert.equal(saved[other][theKey], "", "原来的变成未设置");
    assert.notEqual(saved.toggleMarks[theKey], DEFAULT_SETTINGS.shortcuts.keys.toggleMarks[theKey]);
    assert.equal(env.key(other).textContent, "未设置");
    assert.equal(env.results().length, 0, "存下后提示撤掉");
  }
});

test("改绑点「取消」或按 Esc：什么都不存，Esc 不关设置页面；藏起来的动作（题目快捷键关着）也照样问", async () => {
  const env = await bootFeatures({ current: withShortcuts({ question: false }) });
  assert.ok(hidden(env.key("collect")), "前提：收藏那一行藏着");
  env.key("toggleMarks").click();
  press(env, { code: "KeyS", key: "s" });
  await settle();
  assert.match(env.lastResult().textContent, /^S 已用于「收藏 \/ 取消收藏」/);
  env.askCancel().click();
  assert.equal(env.results().length, 0);

  env.key("toggleMarks").click();
  press(env, { code: "KeyS", key: "s" });
  const esc = press(env, { code: "Escape", key: "Escape" });
  assert.equal(esc.defaultPrevented, true);
  assert.equal(env.results().length, 0, "Esc 收回这一问");
  assert.equal(env.sent("toggle_settings").length, 0, "不关设置页面");
  await settle();
  assert.deepEqual(env.saved, []);
});

/** Rust 的保存先不回：测试逐笔放行（原样存下）或拒绝。 */
function judgedSaves() {
  const held = [];
  return {
    held,
    save: (settings) => new Promise((resolve, reject) => held.push({ settings, resolve, reject })),
    async accept() {
      const next = held.shift();
      next.resolve(clone(next.settings));
      await settle();
    },
    async reject(reason) {
      held.shift().reject(reason);
      await settle();
    },
  };
}

test("审查 PR #22 #3：草稿 D→X 未结算时把 X 改绑给标记本题，再拒绝第一笔——第二笔保存后草稿仍是 D", async () => {
  const rust = judgedSaves();
  const env = await bootFeatures({ save: rust.save });
  env.key("draft").click();
  press(env, { code: "KeyX", key: "x" });
  await settle();
  assert.equal(env.saved.length, 1);
  env.key("flag").click();
  press(env, { code: "KeyX", key: "x" });
  await settle();
  assert.match(env.lastResult().textContent, /^X 已用于「打开草稿」/);
  env.askConfirm().click();
  await settle();
  assert.equal(env.saved.length, 1, "第二笔排着");

  await rust.reject("设置保存失败：磁盘满了");
  assert.equal(env.saved.length, 2);
  assert.equal(env.saved[1].shortcuts.keys.draft.mac, "KeyD", "X 已空出来：不清草稿原来的 D");
  assert.equal(env.saved[1].shortcuts.keys.flag.mac, "KeyX", "直接绑给标记本题");
  await rust.accept();
  assert.equal(env.key("draft").textContent, "D");
  assert.equal(env.key("flag").textContent, "X");
});

test("审查 PR #22 #3：重放时键换了持有者——这一笔什么都不改，重新问；确认后才清新的持有者", async () => {
  const rust = judgedSaves();
  const env = await bootFeatures({ save: rust.save });
  env.key("draft").click();
  press(env, { code: "KeyS", key: "s" });
  env.askConfirm().click(); // 第一笔：S 从收藏改绑给草稿
  await settle();
  env.key("flag").click();
  press(env, { code: "KeyS", key: "s" });
  assert.match(env.lastResult().textContent, /^S 已用于「打开草稿」/);
  env.askConfirm().click(); // 第二笔：S 从草稿改绑给标记本题
  await settle();

  await rust.reject("设置保存失败：磁盘满了");
  const second = env.saved[1].shortcuts.keys;
  assert.deepEqual([second.collect.mac, second.draft.mac, second.flag.mac], ["KeyS", "KeyD", "KeyM"], "没同意过的收藏不被清");
  assert.equal(env.lastResult().textContent.replace("取消改绑", ""), "设置保存失败：磁盘满了。S 现在用于「收藏 / 取消收藏」，仍改绑到「标记本题（题号旁）」吗？原来的会变成未设置");
  assert.equal(env.document.activeElement, env.askConfirm());
  await rust.accept();
  env.askConfirm().click();
  await settle();
  const third = env.saved[2].shortcuts.keys;
  assert.deepEqual([third.collect.mac, third.draft.mac, third.flag.mac], ["", "KeyD", "KeyS"]);
});

test("审查 PR #22 建议：单项「恢复默认」撞上别的动作时问一句改绑，不直接撞存盘校验；取消不存", async () => {
  const env = await bootFeatures({ current: withKeys({ draft: "KeyS", collect: "" }) });
  env.reset("collect").click();
  await settle();
  assert.deepEqual(env.saved, [], "问之前不存");
  assert.equal(env.lastResult().textContent.replace("取消改绑", ""), "S 已用于「打开草稿」，恢复「收藏 / 取消收藏」的默认键吗？原来的会变成未设置");
  env.askCancel().click();
  await settle();
  assert.deepEqual(env.saved, []);
  env.reset("collect").click();
  env.askConfirm().click();
  await settle();
  const keys = env.saved.at(-1).shortcuts.keys;
  assert.deepEqual([keys.collect.mac, keys.draft.mac], ["KeyS", ""]);
  assert.equal(env.key("collect").textContent, "S");
});

test("「恢复默认」只在改过时出现，放在键位左边；点了只改这一项的当前平台", async () => {
  const env = await bootFeatures({ current: withKeys({ collect: { mac: "Shift+KeyS", win: "Alt+KeyS" } }) });
  assert.equal(env.key("collect").textContent, "⇧S");
  assert.ok(hidden(env.reset("draft")), "没改过的那项不出现（不是置灰）");
  assert.ok(!hidden(env.reset("collect")));
  assert.deepEqual(env.reset("collect").parentNode.children, [env.reset("collect"), env.key("collect")], "恢复默认在左、键位贴右");
  env.reset("collect").click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.collect, { mac: "KeyS", win: "Alt+KeyS" }, "Windows 那份不动");
  assert.equal(env.key("collect").textContent, "S");
  assert.ok(hidden(env.reset("collect")));
});

test("「全部快捷键恢复默认」：工具栏快捷键最后单独一行，有改动才出现；先确认、默认焦点在「取消」，确认才恢复", async () => {
  const fresh = await bootFeatures();
  assert.ok(hidden(fresh.resetKeys), "没改过不出现");

  const env = await bootFeatures({ current: withKeys({ collect: "Shift+KeyS", back: "Alt+ArrowLeft" }) });
  const card = env.cardOf("工具栏快捷键");
  const rows = card.children.filter((node) => /fenbi-setting/.test(node.className));
  assert.ok(rows.at(-1).contains(env.resetKeys), "最后一行");
  assert.ok(!hidden(env.resetKeys));
  assert.equal(env.lineOf(env.resetKeys).children[0].textContent, "已改过 2 个快捷键");
  env.resetKeys.click();
  assert.equal(env.lastResult().textContent.replace("取消确认恢复", ""), "将把所有快捷键恢复为默认");
  assert.equal(env.document.activeElement, env.askCancel(), "默认焦点在「取消」");
  assert.match(env.askConfirm().className, /fenbi-btn-danger/, "危险样式，和蓝色主按钮区分");
  env.askCancel().click();
  await settle();
  assert.deepEqual(env.saved, []);

  env.resetKeys.click();
  env.askConfirm().click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys, DEFAULT_SETTINGS.shortcuts.keys);
  assert.equal(env.key("back").textContent, "⌘[");
  assert.ok(hidden(env.resetKeys));
});

test("WP-88 风险 2：点键位开始录入时不滚动（提示行在长卡片底部也不把刚点的行顶走）；报错时才滚进视口", async () => {
  const env = await bootFeatures();
  env.key("back").click();
  const hint = env.lastResult();
  assert.equal(hint.getAttribute("data-kind"), "hint");
  assert.ok(!hint.scrolledIntoView, "只是提示，不滚");
  press(env, { code: "Space", key: " " });
  const error = env.lastResult();
  assert.equal(error.getAttribute("data-kind"), "error");
  assert.ok(error.scrolledIntoView, "报错要看得见");
});

test("WP-86 #1 老用户升级后被旧划词键占掉的动作显示「未设置」，点开能录；工具栏提示只写名字", async () => {
  const migrated = JSON.parse(fixture("v2-settings-migrated.json"));
  const env = await bootFeatures({ current: migrated });
  assert.equal(env.key("collect").textContent, "未设置");
  assert.equal(env.key("toggleMarks").textContent, "S", "旧键优先");
  assert.ok(!hidden(env.reset("collect")), "能恢复默认（和 S 撞上时 Rust 会拒并说原因）");
  env.key("collect").click();
  press(env, { code: "KeyS", key: "s" });
  await settle();
  assert.match(env.lastResult().textContent, /^S 已用于「显示 \/ 隐藏划词标记」，改绑到这里吗/, "S 还被旧键占着：问要不要改绑");
  env.askCancel().click();
  env.key("collect").click();
  press(env, { code: "KeyS", key: "S", shiftKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.collect, { mac: "Shift+KeyS", win: "" }, "只录当前平台那份");
  assert.equal(env.key("collect").textContent, "⇧S");

  let open = true;
  const unsetBack = await bootFeatures({ current: withKeys({ back: "" }), toolbar: () => [open ? 1 : 2, false, false, open] });
  open = false;
  await unsetBack.refreshToolbar();
  assert.equal(unsetBack.hintText(unsetBack.toolbarButton("back")), null, "未设置时提示里没有键位");
  assert.equal(unsetBack.toolbarButton("back").getAttribute("aria-label"), "返回上一页");
});

test("在设置页面改了快捷键：齿轮的提示立即跟着变，关掉设置页面后工具栏按钮也是新键位", async () => {
  let open = true;
  let revision = 1;
  const env = await bootFeatures({ toolbar: () => [revision, false, false, open] });
  assert.equal(env.toolbarSettings().getAttribute("aria-label"), "设置 (⌘,)");
  env.key("settings").click();
  press(env, { code: "Period", key: ".", metaKey: true });
  env.key("back").click();
  press(env, { code: "ArrowLeft", key: "ArrowLeft", altKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.back, { mac: "Alt+ArrowLeft", win: "Alt+ArrowLeft" });
  assert.equal(env.toolbarSettings().getAttribute("aria-label"), "设置 (⌘.)");
  open = false;
  revision++;
  await env.refreshToolbar();
  assert.equal(env.hintText(env.toolbarButton("back")), "⌥←");
});

/* ── 划词的其余几项 ─────────────────────────────────────── */

test("答案展开方式、解析页显示标记：选了就存", async () => {
  const env = await bootFeatures();
  changeTo(env.expand, "collapse");
  await settle();
  assert.equal(env.saved.at(-1).solution.expand, "collapse");
  changeTo(env.review, false);
  await settle();
  assert.equal(env.saved.at(-1).highlight.review, false);
});

test("改颜色：存小写 #rrggbb；「恢复默认」只在改过时出现，放在色块左边，点了换回默认颜色", async () => {
  const env = await bootFeatures();
  assert.ok(hidden(env.resetColors), "默认颜色时不出现");
  changeTo(env.colors[1], "#ABCDEF");
  await settle();
  assert.deepEqual(env.saved.at(-1).highlight.colors, [DEFAULT_SETTINGS.highlight.colors[0], "#abcdef", DEFAULT_SETTINGS.highlight.colors[2]]);
  assert.ok(!hidden(env.resetColors));
  const line = env.lineOf(env.resetColors);
  assert.ok(line.children.indexOf(env.resetColors) < line.children.indexOf(env.colors[0].parentNode), "恢复默认在左");
  env.resetColors.click();
  await settle();
  assert.deepEqual(env.saved.at(-1).highlight.colors, DEFAULT_SETTINGS.highlight.colors);
  assert.ok(hidden(env.resetColors));
});

test("保存标记：不保存 = 只关 remember（天数不动）；改长、改成一直保存直接存", async () => {
  const env = await bootFeatures({ current: withHighlight({ retentionDays: 30 }) });
  assert.equal(env.keep.value, "30");
  changeTo(env.keep, "off");
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [false, 30]);
  assert.equal(env.keep.value, "off");
  changeTo(env.keep, "0");
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [true, 0]);

  const longer = await bootFeatures({ current: withHighlight({ retentionDays: 30 }) });
  changeTo(longer.keep, "90");
  await settle();
  assert.deepEqual([longer.saved.at(-1).highlight.remember, longer.saved.at(-1).highlight.retentionDays], [true, 90]);
  assert.equal(longer.sent("marks_summary").length, 1, "改长不删东西，不用数");
});

test("保存标记改短：先数；本机有存档就确认（哪怕眼下 0 份过期，默认焦点在「取消」），取消则下拉退回原值；本机没存档直接存", async () => {
  const asked = [];
  const env = await bootFeatures({
    summary: (args) => {
      asked.push(args);
      return args ? [5, 40, args.retentionDays === 7 ? 3 : 0] : [5, 40, 0];
    },
  });
  changeTo(env.keep, "30");
  await settle();
  assert.deepEqual(asked.at(-1), { retentionDays: 30 }, "按新天数数一次");
  assert.equal(env.saved.length, 0, "本机有存档：眼下 0 份过期也先确认（深审定向复核 #2）");
  assert.equal(env.lastResult().textContent.replace("取消确认", ""), "改成保存 30 天后，超过 30 天没改过的练习标记会在启动应用时删除（现在有 0 份已超过）");
  env.askConfirm().click();
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [true, 30]);

  const empty = await bootFeatures({ summary: () => [0, 0, 0] });
  changeTo(empty.keep, "7");
  await settle();
  assert.deepEqual([empty.saved.at(-1).highlight.remember, empty.saved.at(-1).highlight.retentionDays], [true, 7], "本机一份都没存：直接存");

  changeTo(env.keep, "7");
  await settle();
  assert.equal(env.saved.length, 1, "要删东西：先不存");
  assert.equal(env.keep.value, "7", "等确认时下拉停在新选的值上");
  assert.equal(env.lastResult().textContent.replace("取消确认", ""), "改成保存 7 天后，超过 7 天没改过的练习标记会在启动应用时删除（现在有 3 份已超过）");
  assert.equal(env.document.activeElement, env.askCancel());
  assert.match(env.askConfirm().className, /fenbi-btn-danger/);
  env.askCancel().click();
  assert.equal(env.keep.value, "30", "取消退回原值");
  assert.equal(env.saved.length, 1);

  changeTo(env.keep, "7");
  await settle();
  press(env, { code: "Escape", key: "Escape" });
  assert.equal(env.keep.value, "30", "Esc 同取消");
  assert.equal(env.sent("toggle_settings").length, 0);

  changeTo(env.keep, "7");
  await settle();
  env.askConfirm().click();
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [true, 7]);
  assert.equal(env.keep.value, "7");
});

test("保存标记：从不保存改回 N 天也会按 N 天清过期的，同样先数、要确认", async () => {
  const env = await bootFeatures({
    current: withHighlight({ remember: false, retentionDays: 90 }),
    summary: (args) => (args ? [4, 9, 2] : [4, 9, 0]),
  });
  assert.equal(env.keep.value, "off");
  changeTo(env.keep, "90");
  await settle();
  assert.deepEqual(env.sent("marks_summary").at(-1).args, { retentionDays: 90 });
  assert.deepEqual(env.saved, []);
  assert.match(env.lastResult().textContent, /^改成保存 90 天后，超过 90 天没改过的练习标记会在启动应用时删除（现在有 2 份已超过）/);
});

/** marks_summary 带天数的那几次先不回：由测试按顺序交付；打开时的那次照常回。 */
function heldSummaries(opened = [0, 0, 0]) {
  const held = [];
  return {
    held,
    summary: (args) => (args ? new Promise((resolve) => held.push({ args, resolve })) : opened),
  };
}

test("审查 PR #22 #2：从一直保存选 7 天、统计没回就改选不保存——迟到的零过期回执不发起保存，非零回执不弹旧确认", async () => {
  for (const expiring of [0, 3]) {
    const counts = heldSummaries();
    const env = await bootFeatures({ summary: counts.summary });
    changeTo(env.keep, "7");
    await settle();
    assert.equal(counts.held.length, 1, "改短先数");
    assert.equal(env.keep.value, "7");
    changeTo(env.keep, "off");
    await settle();
    assert.deepEqual(env.saved.map((s) => [s.highlight.remember, s.highlight.retentionDays]), [[false, 0]], "不保存直接存");
    counts.held.shift().resolve([5, 40, expiring]);
    await settle();
    assert.deepEqual(env.saved.map((s) => [s.highlight.remember, s.highlight.retentionDays]), [[false, 0]], `迟到的回执（${expiring} 份过期）不发起保存`);
    assert.equal(env.askConfirm(), null, "不弹旧确认");
    assert.equal(env.keep.value, "off", "下拉停在最后选的「不保存」");
  }
});

test("审查 PR #22 #2：确认还开着时改选别的，旧确认收起、点不到；改选另一个要删的天数，只认新那次的回执", async () => {
  const counts = heldSummaries();
  const env = await bootFeatures({ summary: counts.summary });
  changeTo(env.keep, "30");
  await settle();
  counts.held.shift().resolve([5, 40, 2]);
  await settle();
  const stale = env.askConfirm();
  assert.match(env.lastResult().textContent, /^改成保存 30 天后，超过 30 天没改过的练习标记会在启动应用时删除（现在有 2 份已超过）/);

  changeTo(env.keep, "7");
  await settle();
  assert.equal(env.askConfirm(), null, "旧确认收起");
  assert.equal(env.keep.value, "7", "下拉停在新选的值，不被旧确认的取消退回");
  stale.click();
  await settle();
  assert.deepEqual(env.saved, [], "旧确认的按钮即使还被点到也不保存");
  counts.held.shift().resolve([5, 40, 4]);
  await settle();
  assert.match(env.lastResult().textContent, /^改成保存 7 天后，超过 7 天没改过的练习标记会在启动应用时删除（现在有 4 份已超过）/);
  env.askConfirm().click();
  await settle();
  assert.deepEqual(env.saved.map((s) => [s.highlight.remember, s.highlight.retentionDays]), [[true, 7]]);
});

test("PR #22 第 2 轮 #2：确认改成 30 天、那笔还没存下又选 90 天——按已存下的「一直保存」比，90 天也先数、先确认；30 天那笔被拒后不会不经确认就存下 90 天", async () => {
  const replies = [];
  const counts = heldSummaries();
  const env = await bootFeatures({
    summary: counts.summary,
    save: () => new Promise((resolve, reject) => replies.push({ resolve, reject })),
  });
  changeTo(env.keep, "30");
  await settle();
  counts.held.shift().resolve([5, 40, 2]);
  await settle();
  env.askConfirm().click();
  await settle();
  assert.equal(env.saved.length, 1, "30 天那笔发出、还没回执");

  changeTo(env.keep, "90");
  await settle();
  assert.equal(counts.held.length, 1, "已存下的仍是一直保存：90 天也要先数");
  assert.equal(env.saved.length, 1, "没确认前不发 90 天");
  replies.shift().reject("磁盘满了");
  await settle();
  assert.equal(env.saved.length, 1, "30 天那笔被拒：排在后面的也没有不经确认就发出");
  counts.held.shift().resolve([5, 40, 1]);
  await settle();
  assert.match(env.lastResult().textContent, /^改成保存 90 天后，超过 90 天没改过的练习标记会在启动应用时删除（现在有 1 份已超过）/);
  env.askConfirm().click();
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [true, 90], "确认后才存");
});

test("清除全部标记：显示存了多少；确认写清后果、默认焦点在「取消」、危险样式；确认只发一次清除命令，清完计数刷新、这一行收起", async () => {
  let counts = [3, 12, 0];
  const env = await bootFeatures({ summary: () => counts });
  assert.equal(env.subOf("清除全部标记"), "已存 3 份练习、共 12 处标记");
  env.clearButton.click();
  assert.equal(env.lastResult().textContent.replace("取消确认清除", ""), "将清空 3 份练习的 12 处标记，无法恢复");
  assert.equal(env.document.activeElement, env.askCancel(), "默认焦点在「取消」");
  assert.equal(env.askConfirm().textContent, "确认清除");
  assert.match(env.askConfirm().className, /fenbi-btn-danger/);
  env.askCancel().click();
  assert.equal(env.results().length, 0);
  assert.equal(env.sent("clear_practice_marks").length, 0);

  env.clearButton.click();
  counts = [0, 0, 0];
  env.askConfirm().click();
  await settle();
  assert.deepEqual(env.sent("clear_practice_marks"), [{ command: "clear_practice_marks", args: undefined }]);
  assert.equal(env.lastResult().getAttribute("data-kind"), "ok");
  assert.equal(env.lastResult().textContent, "已清除全部标记");
  assert.equal(env.sent("marks_summary").length, 2, "清完再数一次");
  assert.ok(hidden(env.rowOf("清除全部标记")));
});

/* ── 解析页 ─────────────────────────────────────────── */

test("左栏占比：拖动时数字跟着变，松手才保存", async () => {
  const env = await bootFeatures({ current: { ...DEFAULT_SETTINGS, split: { ...DEFAULT_SETTINGS.split, enabled: true } } });
  env.ratio.value = "35";
  env.ratio.dispatch("input");
  assert.equal(env.ratioValue.textContent, "35%");
  assert.deepEqual(env.saved, []);
  env.ratio.dispatch("change");
  await settle();
  assert.equal(env.saved.at(-1).split.leftPercent, 35);
});

test("分栏宽度：范围外、非整数不保存，退回原值并提示；范围内任意整数都保存", async () => {
  const env = await bootFeatures({ current: { ...DEFAULT_SETTINGS, split: { ...DEFAULT_SETTINGS.split, enabled: true } } });
  for (const bad of ["300", "1300.5", ""]) {
    changeTo(env.width, bad);
    await settle();
    assert.deepEqual(env.saved, [], bad);
    assert.equal(env.width.value, "1280");
    assert.equal(env.lastResult().textContent, "请输入 960–2560 之间的整数");
  }
  changeTo(env.width, "1333");
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 1333);
  assert.equal(env.results().length, 0, "保存成功后提示撤掉");
});

test("分栏宽度说明自己：副文字按窗口实时宽度写够不够分栏；「设为当前宽度」夹到 960–2560，已经等于时不出现", async () => {
  const env = await bootFeatures({ innerWidth: 1440, current: { ...DEFAULT_SETTINGS, split: { ...DEFAULT_SETTINGS.split, enabled: true } } });
  assert.equal(env.subOf("分栏所需窗口宽度"), "当前窗口 1440 像素，够分栏");
  env.window.innerWidth = 1180;
  env.window.dispatch("resize", {});
  assert.equal(env.subOf("分栏所需窗口宽度"), "当前窗口 1180 像素，窄于这个宽度时上下排列");
  assert.ok(!hidden(env.fit));
  env.fit.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 1180);
  assert.ok(hidden(env.fit), "已经是当前宽度：按钮不出现");
  assert.equal(env.subOf("分栏所需窗口宽度"), "当前窗口 1180 像素，够分栏");

  env.window.innerWidth = 800.4;
  env.window.dispatch("resize", {});
  env.fit.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 960, "夹到下限");
  env.window.innerWidth = 3000;
  env.window.dispatch("resize", {});
  env.fit.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 2560, "夹到上限");
});

test("在宽度框里改完直接按 Esc 关设置页面：合法的值照样存下；不合法的不存", async () => {
  for (const [typed, expected] of [["1500", 1500], ["12", null]]) {
    let open = true;
    let revision = 1;
    const env = await bootFeatures({
      toolbar: () => [revision, false, false, open],
      current: { ...DEFAULT_SETTINGS, split: { ...DEFAULT_SETTINGS.split, enabled: true } },
    });
    env.width.value = typed; // 打了字，还没离开框、没触发 change
    press(env, { code: "Escape", key: "Escape" });
    assert.equal(env.sent("toggle_settings").length, 1, "Esc 关设置页面");
    open = false;
    revision++;
    await env.refreshToolbar();
    await settle();
    assert.equal(env.settingsPage(), null);
    assert.deepEqual(env.saved.map((s) => s.split.minWidth), expected === null ? [] : [expected], typed);
  }
});

test("审查 PR #22 #4：宽度框输入 1500 还没提交时，无关回执（标记统计、别组的保存）不刷回去；Esc 关设置页面后落盘 1500", async () => {
  let open = true;
  let revision = 1;
  const counts = heldSummaries();
  const env = await bootFeatures({
    summary: counts.summary,
    toolbar: () => [revision, false, false, open],
    current: { ...SPLIT_ON_FOR_DRAFT, highlight: { ...DEFAULT_SETTINGS.highlight, retentionDays: 30 } },
  });
  changeTo(env.keep, "7"); // 发起一笔统计，回执晚到
  await settle();
  env.width.value = "1500";
  env.width.dispatch("input");
  counts.held.shift().resolve([0, 0, 0]); // 统计回来：本机没存标记，直接存「保存标记」
  await settle();
  assert.equal(env.saved.length, 1, "别组的保存照常");
  assert.equal(env.width.value, "1500", "正在输入的宽度不被回执刷回 1280");
  press(env, { code: "Escape", key: "Escape" });
  open = false;
  revision++;
  await env.refreshToolbar();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 1500, "Esc 关掉时存下输入的值");
  assert.equal(env.saved.at(-1).highlight.retentionDays, 7);
});

test("宽度框提交后不再算草稿：不合法的值提交后退回原值，之后的回执照常画", async () => {
  const env = await bootFeatures({ current: SPLIT_ON_FOR_DRAFT });
  env.width.value = "12";
  env.width.dispatch("input");
  env.width.dispatch("change");
  await settle();
  assert.equal(env.width.value, "1280");
  changeTo(env.splitOn, false);
  changeTo(env.splitOn, true);
  await settle();
  assert.equal(env.width.value, "1280");
});

/* ── 保存队列 ─────────────────────────────────────────── */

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

const SPLIT_ON = { ...DEFAULT_SETTINGS, split: { ...DEFAULT_SETTINGS.split, enabled: true } };

test("第一份回执回来前连改比例和宽度：按操作顺序串行保存，最终控件、保存的整份、推给页面的都两项俱在", async () => {
  const rust = heldSaves();
  const env = await bootFeatures({ save: rust.save, current: SPLIT_ON });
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
  assert.deepEqual([env.saved.at(-1).split.leftPercent, env.saved.at(-1).split.minWidth], [65, 1700]);
});

test("第一份回执回来前把保存标记改成不保存再改颜色：两项都保存，后一次不会把保存悄悄打开", async () => {
  const rust = heldSaves();
  const env = await bootFeatures({ save: rust.save });
  changeTo(env.keep, "off");
  changeTo(env.colors[0], "#123456");
  await settle();
  assert.equal(env.keep.value, "off");
  assert.equal(env.colors[0].value, "#123456");
  await rust.releaseNext();
  await rust.releaseNext();
  const last = env.saved.at(-1).highlight;
  assert.equal(last.remember, false);
  assert.equal(last.colors[0], "#123456");
  assert.equal(env.keep.value, "off");
  assert.equal(env.colors[0].value, "#123456");
});

test("排着队时前一份被 Rust 拒：只退回那一批，后面排着的改动照常保存", async () => {
  const held = [];
  const env = await bootFeatures({ save: (settings) => new Promise((resolve, reject) => held.push({ settings, resolve, reject })) });
  changeTo(env.markOn, false);
  changeTo(env.splitOn, true);
  await settle();
  held.shift().reject("设置保存失败：磁盘满了");
  await settle();
  assert.equal(env.markOn.checked, true, "被拒的那项退回");
  assert.equal(env.splitOn.checked, true);
  assert.deepEqual([env.saved[1].highlight.enabled, env.saved[1].split.enabled], [true, true]);
  const next = held.shift();
  next.resolve(clone(next.settings));
  await settle();
  assert.equal(env.splitOn.checked, true);
});

test("Rust 拒绝保存：说出原因，控件退回保存前的值", async () => {
  const env = await bootFeatures({ save: () => Promise.reject("设置没有保存：磁盘满了") });
  changeTo(env.markOn, false);
  await settle();
  assert.equal(env.markOn.checked, true);
  const row = env.lastResult();
  assert.equal(row.getAttribute("data-kind"), "error");
  assert.match(row.textContent, /磁盘满了/);
});

test("关掉设置页面再打开（第一份保存的回执还没回来）：重开后显示的就是队列里最新的意图，接着改不会被旧队列盖掉；最终界面、磁盘、推给页面的一致", async () => {
  // Rust 那边：磁盘上的设置、每存下一份就推给粉笔页面一次
  let disk = clone(SPLIT_ON);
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
    keep: env.all(".fenbi-select")[1],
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
  assert.equal(reopened.keep.value, "0");

  changeTo(reopened.keep, "off");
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
  assert.deepEqual([final.keep.value === "off" ? false : true, Number(final.ratio.value), Number(final.width.value)], expected, "界面一致");

  // 再关掉重开：照样是这份
  await toggleSettings(false);
  await toggleSettings(true);
  const again = controls();
  assert.deepEqual([again.keep.value === "off" ? false : true, Number(again.ratio.value), Number(again.width.value)], expected);
});

/* ── 「版本与更新」的位置 ─────────────────────────────── */

test("「版本与更新」平时在最底下；有新版时挪到最上面", async () => {
  const groups = (env) => env.document.querySelectorAll(".fenbi-settings-group").map((h) => h.textContent);
  const env = await bootFeatures();
  assert.equal(groups(env).at(-1), "版本与更新");

  let newer = null;
  const later = await bootToolbar({
    invoke(command) {
      if (command === "toolbar_state") return Promise.resolve([1, false, false, true]);
      if (command === "settings_info") return Promise.resolve(["0.1.4", newer]);
      if (command === "feature_settings") return Promise.resolve([clone(DEFAULT_SETTINGS), clone(DEFAULT_SETTINGS)]);
      if (command === "marks_summary") return Promise.resolve([0, 0, 0]);
      return Promise.resolve(null);
    },
  });
  await settle();
  assert.equal(groups(later).at(-1), "版本与更新");
  newer = "0.2.0"; // 启动时的检查这会儿才查到（Rust 灭了红点、叫工具栏重读）
  await later.refreshToolbar();
  await settle();
  assert.equal(groups(later)[0], "版本与更新");
  assert.equal(groups(later).length, 5, "挪过去，不是多画一份");
});
