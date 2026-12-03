/* 设置页面（模态对话框，侧栏分四页：划词标记 / 解析页 / 快捷键 / 关于）里除「关于」外的三页：
   运行真实 toolbar.js + feature-settings.js，断言控件、变灰与显隐、提示、焦点和发给 Rust 的命令。
   「关于」页和开关设置页面在 toolbar.test.mjs。样子（间距、颜色、开关的拨钮）按 DESIGN.md 在真实应用里核对。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { bootToolbar, DEFAULT_SETTINGS, fixture, press } from "../support/boot.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

const settle = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => structuredClone(value);
/** 两个 DOM 节点是不是同一个。不用 assert.equal：失败时它会把整棵替身 DOM 展开打印，慢到像卡死。 */
const same = (actual, expected, message) => assert.ok(actual === expected, message);
const descendants = (root) => (root?.children ?? []).flatMap((child) => (child.nodeType === 1 ? [child, ...descendants(child)] : []));

/** 自己或祖先带 hidden：用户看不见。 */
const hidden = (node) => {
  for (let at = node; at && at.getAttribute; at = at.parentNode) if (at.getAttribute("hidden") !== null) return true;
  return false;
};
/** 控件变灰、点不了：自己带 disabled，或在带 disabled 的 <fieldset> 里（浏览器把整组一起禁用）。 */
const greyedOut = (control) => {
  for (let at = control; at && at.getAttribute; at = at.parentNode) {
    if ((at === control || at.tagName === "FIELDSET") && at.getAttribute("disabled") !== null) return true;
  }
  return false;
};
/** 色块现在显示的颜色。 */
const swatch = (node) => node.style.getPropertyValue("--c");

/**
 * 设置页面开着的工具栏。`save` 决定 Rust 怎么答保存（默认原样存下）；
 * `summary(args)` 是 marks_summary 的回答 [练习份数, 标记处数, 会过期的份数]（默认本机没存标记）。
 * Rust 那边的开关设置页面照真实的来：收到 toggle_settings 就切换、再叫工具栏重读（toolbar.rs）。
 */
async function bootFeatures({
  current = DEFAULT_SETTINGS,
  save,
  clear,
  summary = () => [0, 0, 0],
  platform = "MacIntel",
  highlights,
  innerWidth,
} = {}) {
  const saved = [];
  const view = { open: true, revision: 1 };
  let env = null;
  env = await bootToolbar({
    platform,
    highlights,
    preload: innerWidth ? `window.innerWidth = ${innerWidth};` : "",
    invoke(command, args) {
      if (command === "toolbar_state") return Promise.resolve([view.revision, false, false, view.open]);
      if (command === "settings_info") return Promise.resolve(["0.1.4", null]);
      if (command === "feature_settings") return Promise.resolve([clone(typeof current === "function" ? current() : current), clone(DEFAULT_SETTINGS)]);
      if (command === "save_feature_settings") {
        saved.push(clone(args.settings));
        return save ? save(args.settings) : Promise.resolve(clone(args.settings));
      }
      if (command === "clear_practice_marks") return clear ? clear() : Promise.resolve(null);
      if (command === "marks_summary") return Promise.resolve(summary(args));
      if (command === "toggle_settings") {
        view.open = !view.open;
        view.revision++;
        Promise.resolve().then(() => env.refreshToolbar());
      }
      return Promise.resolve(null);
    },
  });
  await settle();

  const all = (selector) => env.document.querySelectorAll(selector);
  const within = (root, selector) => descendants(root).filter((node) => node.matches(selector));
  const one = (root, selector) => root?.querySelector(selector) ?? null;
  const rowOf = (name) => all(".fenbi-row").find((row) => one(row, ".fenbi-row-name")?.textContent === name) ?? null;
  const keyRow = (id) => all(".fenbi-kb-row").find((li) => li.getAttribute("data-id") === id) ?? null;
  const cap = (id) => all(".fenbi-keycap").find((node) => node.getAttribute("data-fenbi-key") === id) ?? null;
  /* 提示位：紧跟在它说的那一行（那一块）后面的第一个。 */
  const slotAfter = (anchor) => all(".fenbi-note-slot").find((slot) => anchor.compareDocumentPosition(slot) & 4) ?? null;
  const readNote = (slot) => {
    const line = slot?.children[0];
    if (!line) return null;
    const buttons = one(line, ".fenbi-note-btns")?.children ?? [];
    return {
      kind: line.getAttribute("data-kind"),
      text: one(line, ".fenbi-note-text").textContent,
      line,
      buttons: buttons.map((node) => node.textContent),
      button: (text) => buttons.find((node) => node.textContent === text) ?? null,
    };
  };
  const anchors = {
    mark: () => rowOf("保存"),
    clear: () => all(".fenbi-clear-row")[0],
    review: () => rowOf("窗口多宽时分栏"),
    keys: () => all(".fenbi-kb-tools")[0],
  };
  const radios = (name) => within(rowOf(name), "input");

  Object.assign(env, {
    saved,
    view,
    all,
    within,
    one,
    rowOf,
    keyRow,
    cap,
    sent: (command) => env.calls.filter((call) => call.command === command),
    go: (page) => env.settingsNav(page).click(),
    /** 某处的提示（mark / clear / review / keys），空着为 null。 */
    note: (where) => readNote(slotAfter(anchors[where]())),
    /** 某一行快捷键下面的提示。 */
    keyNote: (id) => readNote(slotAfter(keyRow(id))),
    /** 分段选项（原生单选）：选中的值、[值, 文字]、用户点了某一项（同组别的跟着取消，再发 change）。 */
    checkedOf: (name) => radios(name).find((input) => input.checked)?.value ?? null,
    optionsOf: (name) => radios(name).map((input) => [input.value, input.parentNode.textContent]),
    pick(name, value) {
      const inputs = radios(name);
      const chosen = inputs.find((input) => input.value === value);
      for (const input of inputs) input.checked = input === chosen;
      chosen.dispatch("change");
    },
    keyReset: (id) => one(keyRow(id), ".fenbi-kb-reset"),
    /** 一行快捷键变灰没有：行带 fenbi-kb-off 和 data-off、键位按钮 disabled，三样一致。 */
    keyState(id) {
      const li = keyRow(id);
      const flags = [/\bfenbi-kb-off\b/.test(li.className), li.getAttribute("data-off") !== null, cap(id).getAttribute("disabled") !== null];
      if (flags.every(Boolean)) return "灰";
      return flags.some(Boolean) ? `不一致 ${flags}` : "亮";
    },
    /** 点键位开始录入，再按一下键。 */
    record(id, keyDown) {
      cap(id).click();
      return press(env, keyDown);
    },
    /** 快捷键页上现在看得见的行（名称）。 */
    visibleKeyRows: () => all(".fenbi-kb-row").filter((li) => !hidden(li)).map((li) => one(li, ".fenbi-kb-name").textContent),
    /** 读屏播报区最后念的那句（播报晚 30ms 写进去）。 */
    heard() {
      env.advance(30);
      return all(".fenbi-sr")[0].textContent;
    },
    /** 粉笔页面经快捷键入口开关设置页面：Rust 切换、叫工具栏重读。 */
    async toggleFromSite() {
      view.open = !view.open;
      view.revision++;
      await env.refreshToolbar();
      await settle();
    },
    /** 在设置页面里按 Esc（没有别的东西要先退时就是关设置页面）。 */
    async pressEscape(target) {
      const event = press(env, { code: "Escape", key: "Escape", target });
      await settle();
      return event;
    },
  });
  /* 每次现找：关掉再打开后是新画的一份。 */
  const getters = {
    markOn: () => all(".fenbi-page-mark .fenbi-page-head .fenbi-switch")[0],
    review: () => one(rowOf("在解析页显示"), ".fenbi-switch"),
    splitOn: () => one(rowOf("左右分栏"), ".fenbi-switch"),
    questionOn: () => all(".fenbi-question-on")[0],
    wells: () => all(".fenbi-well"),
    resetColors: () => all(".fenbi-reset-colors")[0],
    palette: () => all(".fenbi-palette")[0],
    chips: () => within(all(".fenbi-palette")[0], ".fenbi-chip"),
    custom: () => all(".fenbi-pal-custom")[0],
    picker: () => all(".fenbi-pal-input")[0],
    ratio: () => all(".fenbi-range")[0],
    ratioValue: () => all(".fenbi-ratio-value")[0],
    width: () => all(".fenbi-number")[0],
    widthUp: () => all(".fenbi-step-up")[0],
    widthDown: () => all(".fenbi-step-down")[0],
    widthNow: () => all(".fenbi-width-now")[0],
    clearRow: () => all(".fenbi-clear-row")[0],
    clearName: () => one(all(".fenbi-clear-row")[0], ".fenbi-row-name"),
    clearButton: () => all(".fenbi-clear")[0],
    query: () => all(".fenbi-search-input")[0],
    lookup: () => all(".fenbi-kb-lookup")[0],
    resetAll: () => all(".fenbi-kb-reset-all")[0],
    kbEmpty: () => all(".fenbi-kb-empty")[0],
  };
  for (const [name, get] of Object.entries(getters)) Object.defineProperty(env, name, { get });
  return env;
}

function changeTo(control, value) {
  if (typeof value === "boolean") control.checked = value;
  else control.value = value;
  control.dispatch("change");
}

/** 在文本框里打字（浏览器每打一个字发 input），还没离开框。 */
function typeInto(control, value) {
  control.value = value;
  control.dispatch("input");
}

const withHighlight = (changes, base = DEFAULT_SETTINGS) => ({ ...base, highlight: { ...base.highlight, ...changes } });
const withShortcuts = (changes, base = DEFAULT_SETTINGS) => ({ ...base, shortcuts: { ...base.shortcuts, ...changes } });
const withSplit = (changes, base = DEFAULT_SETTINGS) => ({ ...base, split: { ...base.split, ...changes } });
/** 默认设置上改几个快捷键：值是 { mac, win }，或一个字符串（两个平台一样）。 */
function withKeys(changes, base = DEFAULT_SETTINGS) {
  const keys = clone(base.shortcuts.keys);
  for (const [id, value] of Object.entries(changes)) keys[id] = typeof value === "string" ? { mac: value, win: value } : value;
  return { ...base, shortcuts: { ...base.shortcuts, keys } };
}

const SPLIT_ON = withSplit({ enabled: true });
const QUESTION_KEYS = ["collect", "note", "draft", "flag", "solution", "prev", "next", "answerCard"];
const HIGHLIGHT_KEYS = ["toggleMarks", "nextColor", "markKey", "clearQuestion", "undoMark"];
const TOOLBAR_KEYS = ["back", "forward", "reload", "catalog", "toggle", "settings"];
const MARK_ROWS = ["标记方式", "标记配色", "在解析页显示", "保存"];
const ESC = { code: "Escape", key: "Escape" };

/* ── 侧栏与页面 ─────────────────────────────────────── */

test("打开设置页面：侧栏四页，第一次停在「划词标记」、键盘焦点在这一项上；只读设置、数一次标记，不保存", async () => {
  const env = await bootFeatures();
  assert.deepEqual(env.all(".fenbi-nav-item").map((item) => [item.getAttribute("data-page"), item.textContent]), [
    ["mark", "划词标记"],
    ["review", "解析页"],
    ["keys", "快捷键"],
    ["about", "关于"],
  ]);
  assert.equal(env.settingsCurrent(), "mark");
  assert.ok(!hidden(env.settingsSection("mark")));
  for (const page of ["review", "keys", "about"]) assert.ok(hidden(env.settingsSection(page)), `${page} 这一页藏着`);
  same(env.document.activeElement, env.settingsNav("mark"), "showModal 把焦点交给当前这一页的侧栏项");
  assert.equal(env.sent("feature_settings").length, 1, "工具栏启动时读过一次，打开设置页面不再读");
  assert.deepEqual(env.sent("marks_summary"), [{ command: "marks_summary", args: undefined }], "打开时数一次本机存的标记");
  assert.deepEqual(env.saved, [], "只是打开不保存");
});

test("点侧栏切页：只显示那一页、aria-current 跟着走；关掉再打开停在上次那页，焦点在它的侧栏项上；重启应用后从第一页开始", async () => {
  const env = await bootFeatures();
  env.go("review");
  assert.equal(env.settingsCurrent(), "review");
  assert.ok(!hidden(env.settingsSection("review")));
  assert.ok(hidden(env.settingsSection("mark")));
  env.go("keys");
  assert.equal(env.settingsCurrent(), "keys");
  assert.ok(!hidden(env.settingsSection("keys")) && hidden(env.settingsSection("review")));

  await env.pressEscape();
  assert.equal(env.settingsPage(), null, "前提：Esc 关掉了");
  await env.toggleFromSite();
  assert.equal(env.settingsCurrent(), "keys", "重开停在上次那页");
  assert.ok(!hidden(env.settingsSection("keys")));
  same(env.document.activeElement, env.settingsNav("keys"));

  const restarted = await bootFeatures();
  assert.equal(restarted.settingsCurrent(), "mark", "只记在这次运行里");
});

test("切页时收起颜色弹层、结束录键和按键查找", async () => {
  const env = await bootFeatures();
  env.wells[0].click();
  assert.ok(!hidden(env.palette), "前提：颜色弹层开着");
  env.go("review");
  assert.ok(hidden(env.palette));
  assert.equal(env.palette.popoverOpen, false);

  env.go("keys");
  env.cap("back").click();
  assert.equal(env.cap("back").getAttribute("aria-pressed"), "true", "前提：正在录");
  env.go("mark");
  env.go("keys");
  assert.equal(env.cap("back").getAttribute("aria-pressed"), "false");
  assert.equal(env.cap("back").textContent, "⌘[");

  env.lookup.click();
  assert.equal(env.lookup.textContent, "按下要查的键…", "前提：正在等用户按要查的键");
  env.go("mark");
  env.go("keys");
  assert.equal(env.lookup.textContent, "按键查找");
  assert.equal(env.lookup.getAttribute("aria-pressed"), "false");
});

test("默认值：每一页的控件都画对", async () => {
  const env = await bootFeatures();
  assert.equal(env.markOn.checked, true);
  assert.equal(env.markOn.getAttribute("role"), "switch");
  assert.deepEqual(env.optionsOf("标记方式"), [["release", "松手就标"], ["key", "按 H 标"]]);
  assert.equal(env.checkedOf("标记方式"), "release");
  assert.deepEqual(env.wells.map(swatch), DEFAULT_SETTINGS.highlight.colors);
  assert.deepEqual(env.wells.map((well) => well.textContent), ["1", "2", "3"], "色块上标出第几种");
  assert.deepEqual(env.wells.map((well) => well.getAttribute("aria-label")), [
    "第 1 种颜色，现在是橙。点一下更换",
    "第 2 种颜色，现在是绿。点一下更换",
    "第 3 种颜色，现在是粉。点一下更换",
  ]);
  assert.ok(hidden(env.resetColors), "默认颜色时「恢复默认」不出现");
  assert.equal(env.review.checked, true, "在解析页显示默认开");
  assert.deepEqual(env.optionsOf("保存"), [["off", "不保存"], ["7", "7 天"], ["30", "30 天"], ["90", "90 天"], ["0", "永久"]]);
  assert.equal(env.checkedOf("保存"), "0", "标记默认永久保存");
  assert.equal(env.clearName.textContent, "没有已存的标记");

  env.go("review");
  assert.deepEqual(env.optionsOf("解析展开方式"), [["site", "跟随粉笔"], ["expand", "全部展开"], ["collapse", "全部折叠"]]);
  assert.equal(env.checkedOf("解析展开方式"), "site");
  assert.equal(env.splitOn.checked, false, "分栏默认关");
  assert.equal(env.ratio.value, "64");
  assert.equal(env.ratioValue.textContent, "64%");
  assert.deepEqual(["min", "max", "step"].map((name) => env.ratio.getAttribute(name)), ["30", "70", "1"], "64 这类不是 5 的倍数的值也能选");
  assert.equal(env.width.value, "1280");
  assert.equal(env.width.getAttribute("type"), "text");
  assert.equal(env.width.getAttribute("inputmode"), "numeric");

  env.go("keys");
  assert.equal(env.questionOn.checked, true);
  assert.equal(env.query.value, "");
  assert.ok(hidden(env.resetAll), "没改过键时「全部恢复默认」不出现");
  assert.deepEqual(env.saved, []);
});

test("每个控件都有名字（读屏）：指向它那一行的名称或页标题，开关、搜索框、色块、键位、恢复默认各有说明", async () => {
  const env = await bootFeatures({ innerWidth: 1440, current: SPLIT_ON });
  const byId = (id) => descendants(env.document.documentElement).find((node) => node.getAttribute("id") === id);
  const nameOf = (node) => byId(node.getAttribute("aria-labelledby"))?.textContent ?? null;
  const seg = (row) => env.one(env.rowOf(row), ".fenbi-seg");
  assert.equal(nameOf(env.settingsPage()), "设置");
  for (const [page, title] of [["mark", "划词标记"], ["review", "解析页"], ["keys", "快捷键"], ["about", "关于"]]) {
    assert.equal(nameOf(env.settingsSection(page)), title, page);
  }
  for (const [control, name] of [
    [env.markOn, "划词标记"],
    [seg("标记方式"), "标记方式"],
    [env.all(".fenbi-wells")[0], "标记配色"],
    [env.review, "在解析页显示"],
    [seg("保存"), "保存"],
    [seg("解析展开方式"), "解析展开方式"],
    [env.splitOn, "左右分栏"],
    [env.ratio, "左栏宽度"],
    [env.width, "窗口多宽时分栏"],
    [env.all(".fenbi-quiet-hints")[0], "做题时隐藏快捷键提示"],
  ]) {
    assert.equal(nameOf(control), name, name);
  }
  assert.equal(seg("保存").getAttribute("role"), "radiogroup");
  for (const control of [env.review, env.splitOn, env.ratio, env.width, env.all(".fenbi-quiet-hints")[0]]) {
    assert.equal(byId(control.getAttribute("aria-labelledby")).getAttribute("for"), control.getAttribute("id"), "点名称就是点控件");
  }
  assert.equal(env.questionOn.getAttribute("aria-label"), "做题快捷键");
  assert.equal(env.query.getAttribute("aria-label"), "按名称搜索快捷键");
  assert.equal(env.query.getAttribute("placeholder"), "搜索快捷键名称");
  assert.equal(env.lookup.getAttribute("aria-label"), "按一下键，查它现在是哪个动作的快捷键");
  assert.equal(env.widthUp.getAttribute("aria-label"), "增加 20 像素");
  assert.equal(env.widthDown.getAttribute("aria-label"), "减少 20 像素");
  assert.equal(env.widthNow.getAttribute("aria-label"), "设为当前窗口宽度 1440 像素");
  assert.equal(env.cap("collect").getAttribute("aria-label"), "「收藏」的快捷键，现在是 S。点一下重新设置");
  assert.equal(env.cap("catalog").getAttribute("aria-label"), "「回题库」的快捷键，现在是 Shift Command [。点一下重新设置");
  assert.equal(env.keyReset("back").getAttribute("aria-label"), "「后退」恢复默认键 Command [");
  assert.equal(env.keyReset("back").getAttribute("title"), "默认是 ⌘[");

  const changed = await bootFeatures({ current: withKeys({ collect: "Shift+KeyS" }) });
  assert.equal(changed.cap("collect").getAttribute("aria-label"), "「收藏」的快捷键，现在是 Shift S，已改过。点一下重新设置");
});

test("快捷键页分三节，表里只有快捷键：做题（8 个题目键）、划词标记（5 个键 + 右键删除、⇧右键换色两行只读）、通用（工具栏 6 个 + 关闭弹窗）", async () => {
  const sections = (env) => env.all(".fenbi-kb-sec").map((section) => [
    section.querySelector("h3").textContent,
    env.within(section, ".fenbi-kb-row").map((li) => [env.one(li, ".fenbi-kb-name").textContent, env.one(li, ".fenbi-keycap")?.textContent ?? (env.one(li, ".fenbi-switch") ? "开关" : env.one(li, ".fenbi-seg") ? "分段" : "色块")]),
  ]);
  const env = await bootFeatures();
  env.go("keys");
  assert.deepEqual(sections(env), [
    ["做题", [["收藏", "S"], ["写笔记", "N"], ["草稿", "D"], ["标记本题", "M"], ["展开 / 收起解析", "E"], ["上一题", "K"], ["下一题", "J"], ["答题卡", "A"]]],
    ["划词标记", [["显示 / 隐藏标记", "V"], ["切换颜色", "C"], ["标记选中文字", "H"], ["清除本题标记", "⇧⌫"], ["撤销标记", "⌘Z"], ["删除标记", "右键"], ["标记换色", "⇧右键"]]],
    ["通用", [["后退", "⌘["], ["前进", "⌘]"], ["刷新", "⌘R"], ["回题库", "⇧⌘["], ["工具栏", "⇧⌘B"], ["设置", "⌘,"], ["关闭弹窗", "Esc"]]],
  ]);
  const fixed = env.all(".fenbi-kb-fixed");
  assert.equal(fixed.length, 3);
  assert.ok(fixed.every((li) => env.one(li, "button") === null && env.one(li, ".fenbi-switch") === null), "鼠标那两行和「关闭弹窗」只读：没有能点的键位，也没有开关");

  const win = await bootFeatures({ platform: "Win32" });
  win.go("keys");
  const keyOf = (name) => sections(win).flatMap(([, rows]) => rows).find(([row]) => row === name)[1];
  assert.deepEqual(["后退", "回题库", "工具栏", "清除本题标记", "撤销标记", "设置", "标记换色"].map(keyOf),
    ["Alt+←", "Ctrl+Shift+[", "Ctrl+Shift+B", "Shift+Delete", "Ctrl+Z", "Ctrl+,", "Shift+右键"]);
});

test("总开关放在它管的那一块的头上：划词标记在页标题旁、做题快捷键在「做题」节标题旁；左右分栏的子项整组跟在它下面", async () => {
  const env = await bootFeatures();
  assert.equal(env.markOn.parentNode.querySelector(".fenbi-page-title").textContent, "划词标记");
  const markGroup = env.rowOf("标记方式").parentNode;
  assert.equal(markGroup.tagName, "FIELDSET");
  for (const name of MARK_ROWS) assert.ok(markGroup.contains(env.rowOf(name)), `${name} 归划词总开关管`);
  assert.ok(!markGroup.contains(env.markOn) && !markGroup.contains(env.clearRow), "总开关和「清除」不在这一组里");

  assert.equal(env.questionOn.closest(".fenbi-kb-sec-head").querySelector("h3").textContent, "做题");
  assert.equal(env.rowOf("做题快捷键"), null, "页顶没有单独一行「做题快捷键」");

  const splitRow = env.rowOf("左右分栏");
  const splitGroup = env.rowOf("左栏宽度").parentNode;
  assert.equal(splitGroup.tagName, "FIELDSET");
  same(splitGroup, env.rowOf("窗口多宽时分栏").parentNode);
  same(splitRow.parentNode.children[splitRow.parentNode.children.indexOf(splitRow) + 1], splitGroup, "子项紧跟在分栏开关下面");
  assert.ok(!splitGroup.contains(env.splitOn));
  assert.equal(env.rowOf("解析展开方式").closest("fieldset"), null, "「解析展开方式」不归分栏开关管");
});

test("每页按话题分成几张卡片：划词标记（设置 / 已存的标记）、解析页（解析展开方式 / 分栏）、快捷键（页顶的提示开关 / 三节各一张）、关于（整块）", async () => {
  const env = await bootFeatures({ summary: () => [2, 5, 0] });
  const rowNames = (card) => env.within(card, ".fenbi-row-name").map((node) => node.textContent);
  const cards = (page) => env.within(env.settingsSection(page), ".fenbi-card");
  assert.deepEqual(cards("mark").map(rowNames), [MARK_ROWS, ["本机全部练习共 5 处标记"]]);
  assert.deepEqual(cards("mark").map((card) => env.within(card, ".fenbi-note-slot").length), [1, 1], "提示紧贴着它说的那一行，在同一张卡片里");
  assert.deepEqual(cards("review").map(rowNames), [["解析展开方式"], ["左右分栏", "左栏宽度", "窗口多宽时分栏"]]);
  const keyCards = cards("keys");
  assert.deepEqual(keyCards.map((card) => card.querySelector("h3")?.textContent ?? rowNames(card)), [
    ["做题时隐藏快捷键提示"],
    "做题",
    "划词标记",
    "通用",
  ]);
  assert.equal(cards("about").length, 1);
  for (const card of [...cards("mark"), ...cards("review"), ...keyCards]) {
    assert.equal(env.within(card, ".fenbi-card").length, 0, "卡片里不套卡片");
  }
});

test("「按键标」这个选项写出当前的标记键：改键后跟着变；Windows 写 Alt+J；标记键未设置时只写「按键标」", async () => {
  const env = await bootFeatures({ current: withHighlight({ mode: "key" }) });
  assert.deepEqual(env.optionsOf("标记方式")[1], ["key", "按 H 标"]);
  env.go("keys");
  env.record("markKey", { code: "KeyG", key: "g" });
  await settle();
  assert.deepEqual(env.optionsOf("标记方式")[1], ["key", "按 G 标"]);

  const win = await bootFeatures({ platform: "Win32", current: withKeys({ markKey: "Alt+KeyJ" }, withHighlight({ mode: "key" })) });
  assert.deepEqual(win.optionsOf("标记方式")[1], ["key", "按 Alt+J 标"]);
  const unset = await bootFeatures({ current: withKeys({ markKey: "" }) });
  assert.deepEqual(unset.optionsOf("标记方式")[1], ["key", "按键标"], "未设置的键不写键名");
});

/* ── 总开关关着时子项原地变灰 ─────────────────────────────── */

test("划词关掉：存进设置；标记方式、颜色、在解析页显示、保存原地变灰（不藏），快捷键页「划词标记」一节也变灰；别的不受影响，打开就恢复", async () => {
  const env = await bootFeatures();
  changeTo(env.markOn, false);
  await settle();
  assert.deepEqual(env.saved, [withHighlight({ enabled: false })]);
  for (const name of MARK_ROWS) {
    assert.ok(!hidden(env.rowOf(name)), `${name} 还看得见`);
    for (const control of env.within(env.rowOf(name), "input, button")) assert.ok(greyedOut(control), `${name} 的控件变灰`);
  }
  assert.ok(!greyedOut(env.markOn), "总开关自己能拨回来");
  assert.ok(!greyedOut(env.clearButton), "「清除」不归总开关管");

  env.go("keys");
  for (const id of HIGHLIGHT_KEYS) {
    assert.equal(env.keyState(id), "灰", id);
    assert.ok(!hidden(env.keyRow(id)), `${id} 不藏`);
  }
  const offOf = (name) => /\bfenbi-kb-off\b/.test(env.all(".fenbi-kb-fixed").find((li) => env.one(li, ".fenbi-kb-name").textContent === name).className);
  assert.ok(offOf("删除标记") && offOf("标记换色"), "右键两行也变灰");
  assert.ok(!offOf("关闭弹窗"), "Esc 不归划词管");
  for (const id of [...QUESTION_KEYS, ...TOOLBAR_KEYS]) assert.equal(env.keyState(id), "亮", id);
  env.go("review");
  assert.ok(!greyedOut(env.splitOn), "别的页不受影响");

  env.go("mark");
  changeTo(env.markOn, true);
  await settle();
  for (const name of MARK_ROWS) assert.ok(!greyedOut(env.within(env.rowOf(name), "input, button")[0]), `${name} 打开后能用`);
  env.go("keys");
  for (const id of HIGHLIGHT_KEYS.filter((id) => id !== "markKey")) assert.equal(env.keyState(id), "亮", id);
});

test("「清除全部标记…」只在本机有存档时出现，名称写出存了多少处：划词关着也能清，0 处就不出现", async () => {
  const stored = await bootFeatures({ summary: () => [2, 5, 0], current: withHighlight({ enabled: false }) });
  assert.equal(stored.clearName.textContent, "本机全部练习共 5 处标记");
  assert.ok(!hidden(stored.clearButton));
  assert.equal(stored.clearButton.textContent, "清除全部标记…");
  assert.ok(!greyedOut(stored.clearButton), "关掉功能不等于不想清");
  const empty = await bootFeatures({ summary: () => [0, 0, 0] });
  assert.equal(empty.clearName.textContent, "没有已存的标记");
  assert.ok(hidden(empty.clearButton));
});

test("「松手就标」时「标记选中文字」那一行变灰、点不进录入；换成「按键标」就能用", async () => {
  const env = await bootFeatures();
  env.go("keys");
  assert.equal(env.keyState("markKey"), "灰");
  env.cap("markKey").click();
  env.keyRow("markKey").querySelector(".fenbi-kb-line").click();
  assert.equal(env.cap("markKey").getAttribute("aria-pressed"), "false", "变灰的行点键位、点空白处都不录");
  env.go("mark");
  env.pick("标记方式", "key");
  await settle();
  assert.equal(env.saved.at(-1).highlight.mode, "key");
  env.go("keys");
  assert.equal(env.keyState("markKey"), "亮");
});

test("做题快捷键关掉：8 个题目键变灰，工具栏的键和固定的「关闭弹窗 Esc」照常亮着", async () => {
  const env = await bootFeatures();
  env.go("keys");
  changeTo(env.questionOn, false);
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.question, false);
  for (const id of QUESTION_KEYS) assert.equal(env.keyState(id), "灰", id);
  assert.ok(!greyedOut(env.questionOn), "总开关自己能拨回来");
  for (const id of TOOLBAR_KEYS) assert.equal(env.keyState(id), "亮", id);
  const esc = env.all(".fenbi-kb-fixed").find((li) => env.one(li, ".fenbi-kb-name").textContent === "关闭弹窗");
  assert.ok(!/\bfenbi-kb-off\b/.test(esc.className));
});

test("ADR 0010 题目定位（写作「快捷键作用于」）：「做题」一节的第一行，两段「鼠标指着的题｜当前题」，默认鼠标，选了存进 shortcuts.locate；做题快捷键关着时两段点不了、ⓘ 照样能看；跟着「做题」节显示和藏起；ⓘ 悬停、聚焦、点击都打开，Esc 先收它", async () => {
  const env = await bootFeatures();
  env.go("keys");
  const row = env.rowOf("快捷键作用于");
  const section = row.closest(".fenbi-kb-sec");
  assert.equal(section.querySelector("h3").textContent, "做题");
  same(section.children[section.children.indexOf(env.one(section, ".fenbi-kb-sec-head")) + 1], row, "节头下面第一行，在键位列表上面");
  const trigger = env.one(row, ".fenbi-info-btn");
  const tip = env.one(row, ".fenbi-info-tip");
  const info = env.one(row, ".fenbi-info");
  const radiosOf = () => env.within(row, "input");
  const checked = () => radiosOf().find((input) => input.checked)?.value ?? null;
  assert.deepEqual(radiosOf().map((input) => [input.value, input.parentNode.textContent]), [["mouse", "鼠标指着的题"], ["current", "当前题"]]);
  assert.equal(checked(), "mouse", "默认鼠标");
  for (const input of radiosOf()) input.checked = input.value === "current";
  radiosOf()[1].dispatch("change");
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.locate, "current");
  assert.equal(checked(), "current");

  changeTo(env.questionOn, false);
  await settle();
  assert.ok(/fenbi-row-off/.test(row.className), "整行变灰");
  assert.ok(radiosOf().every((input) => greyedOut(input)), "选项不可选");
  assert.ok(!greyedOut(trigger), "ⓘ 照样能点");
  info.dispatch("mouseenter");
  assert.ok(!hidden(tip), "ⓘ 照样能看");
  info.dispatch("mouseleave");
  changeTo(env.questionOn, true);
  await settle();
  assert.ok(radiosOf().every((input) => !greyedOut(input)));
  assert.ok(!/fenbi-row-off/.test(row.className));

  typeInto(env.query, "收藏");
  assert.ok(!hidden(row), "「做题」节还在，它就在");
  typeInto(env.query, "当前题");
  assert.ok(hidden(row), "「做题」节没有结果藏起来，它跟着藏");
  assert.deepEqual(env.visibleKeyRows(), []);
  assert.ok(!hidden(env.kbEmpty));
  typeInto(env.query, "");

  assert.equal(trigger.getAttribute("aria-label"), "「快捷键作用于」的说明");
  assert.equal(tip.getAttribute("role"), "tooltip");
  assert.ok(hidden(tip), "平时收着");
  assert.match(tip.textContent, /鼠标指着的题：快捷键作用在鼠标指着的那道题/);
  assert.match(tip.textContent, /当前题：快捷键作用在正在看的那道/);
  info.dispatch("mouseenter");
  assert.ok(!hidden(tip) && trigger.getAttribute("aria-expanded") === "true", "悬停打开");
  info.dispatch("mouseleave");
  assert.ok(hidden(tip) && trigger.getAttribute("aria-expanded") === "false", "移开收起");
  trigger.click();
  assert.ok(!hidden(tip), "点击打开");
  trigger.click();
  assert.ok(!hidden(tip), "再点不关（悬停已经开着，点一下不能反把它关掉）");
  await env.pressEscape(trigger);
  assert.ok(hidden(tip), "Esc 先收说明");
  assert.equal(env.sent("toggle_settings").length, 0, "不关设置页面");
  trigger.dispatch("focus");
  assert.ok(!hidden(tip), "键盘聚焦打开");
  trigger.dispatch("blur");
  assert.ok(hidden(tip), "失焦收起");
});

test("分栏关着时左栏宽度、窗口多宽时分栏整组变灰，「用当前 …」不出现；打开就能用", async () => {
  const env = await bootFeatures({ innerWidth: 1440 });
  env.go("review");
  for (const control of [env.ratio, env.width, env.widthUp, env.widthDown]) assert.ok(greyedOut(control) && !hidden(control));
  assert.ok(hidden(env.widthNow));
  changeTo(env.splitOn, true);
  await settle();
  assert.equal(env.saved.at(-1).split.enabled, true);
  for (const control of [env.ratio, env.width, env.widthUp, env.widthDown]) assert.ok(!greyedOut(control));
  assert.ok(!hidden(env.widthNow));
});

test("当前系统不支持 CSS.highlights：划词开关变灰、关着，页上说明原因，子项和划词的键都变灰；别的功能照常", async () => {
  const env = await bootFeatures({ highlights: false });
  assert.ok(greyedOut(env.markOn));
  assert.equal(env.markOn.checked, false);
  assert.equal(env.settingsSection("mark").querySelector(".fenbi-page-sub").textContent, "当前系统的网页组件版本较低，用不了划词标记");
  for (const name of MARK_ROWS) assert.ok(greyedOut(env.within(env.rowOf(name), "input, button")[0]), name);
  env.go("keys");
  for (const id of HIGHLIGHT_KEYS) assert.equal(env.keyState(id), "灰", id);
  env.go("review");
  assert.ok(!greyedOut(env.splitOn), "别的功能照常");

  const supported = await bootFeatures();
  assert.equal(supported.settingsSection("mark").querySelector(".fenbi-page-sub"), null, "支持时不写这句");
});

/* ── 录快捷键 ─────────────────────────────────────────── */

test("录快捷键：点键位进入录入、这一行提示怎么清除和取消；按下组合键就保存（只改当前平台那份）；Esc 只取消录入、焦点回到键位", async () => {
  const env = await bootFeatures();
  env.go("keys");
  const cap = env.cap("toggleMarks");
  const hint = env.keyRow("toggleMarks").querySelector(".fenbi-kb-hint");
  assert.ok(hidden(hint), "平时不显示");
  cap.click();
  assert.equal(cap.textContent, "按下新键…");
  assert.equal(cap.getAttribute("aria-pressed"), "true");
  assert.match(env.keyRow("toggleMarks").className, /\bfenbi-kb-rec\b/);
  assert.ok(!hidden(hint));
  assert.equal(hint.textContent, "⌫ 清除 · Esc 取消");
  same(env.document.activeElement, cap);

  const esc = await env.pressEscape();
  assert.equal(esc.defaultPrevented, true);
  assert.equal(env.sent("toggle_settings").length, 0, "录入时 Esc 不关设置页面");
  assert.ok(env.settingsPage());
  assert.equal(cap.textContent, "V");
  assert.ok(hidden(hint));
  same(env.document.activeElement, cap);

  cap.click();
  assert.equal(press(env, { code: "ShiftLeft", key: "Shift", shiftKey: true }).defaultPrevented, true, "单按修饰键继续等");
  assert.equal(cap.textContent, "按下新键…");
  assert.deepEqual(env.saved, []);
  press(env, { code: "KeyM", key: "M", altKey: true, shiftKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.toggleMarks, { mac: "Alt+Shift+KeyM", win: "KeyV" });
  assert.equal(cap.textContent, "⌥⇧M");
  assert.equal(cap.getAttribute("aria-pressed"), "false");

  const win = await bootFeatures({ platform: "Win32" });
  win.go("keys");
  win.cap("back").click();
  assert.equal(win.keyRow("back").querySelector(".fenbi-kb-hint").textContent, "Backspace 清除 · Esc 取消");
});

test("点这一行的空白处等于点键位：进入录入，再点一下取消", async () => {
  const env = await bootFeatures();
  env.go("keys");
  const line = env.keyRow("draft").querySelector(".fenbi-kb-line");
  line.click();
  assert.equal(env.cap("draft").getAttribute("aria-pressed"), "true");
  line.click();
  assert.equal(env.cap("draft").getAttribute("aria-pressed"), "false");
  line.dispatch("click", { target: env.keyRow("draft").querySelector(".fenbi-kb-name") });
  assert.equal(env.cap("draft").getAttribute("aria-pressed"), "true", "点名称也算");
});

test("录入时裸按 ⌫ / Delete 把这一项设为「未设置」；带修饰键的照常录", async () => {
  for (const code of ["Backspace", "Delete"]) {
    const env = await bootFeatures();
    env.go("keys");
    env.record("draft", { code, key: code });
    await settle();
    assert.deepEqual(env.saved.at(-1).shortcuts.keys.draft, { mac: "", win: "KeyD" }, code);
    assert.equal(env.cap("draft").textContent, "未设置");
    assert.match(env.cap("draft").className, /\bfenbi-keycap-unset\b/);
    assert.equal(env.keyNote("draft"), null, "没有提示");
    assert.equal(env.heard(), "已设为未设置");
  }
  const win = await bootFeatures({ platform: "Win32" });
  win.go("keys");
  win.record("reload", { code: "Delete", key: "Delete" });
  await settle();
  assert.deepEqual(win.saved.at(-1).shortcuts.keys.reload, { mac: "Meta+KeyR", win: "" });

  const shifted = await bootFeatures();
  shifted.go("keys");
  shifted.record("draft", { code: "Delete", key: "Delete", shiftKey: true });
  await settle();
  assert.deepEqual(shifted.saved.at(-1).shortcuts.keys.draft, { mac: "Shift+Delete", win: "KeyD" });
});

test("「撤销标记」的默认键 ⌘Z / Ctrl+Z 是系统撤销键：只有它自己能录回这个键，别的动作照样拒绝", async () => {
  for (const [platform, keyDown, label] of [
    ["MacIntel", { code: "KeyZ", key: "z", metaKey: true }, "⌘Z"],
    ["Win32", { code: "KeyZ", key: "z", ctrlKey: true }, "Ctrl+Z"],
  ]) {
    const custom = await bootFeatures({ platform, current: withKeys({ undoMark: "KeyU" }) });
    custom.go("keys");
    custom.record("undoMark", keyDown);
    await settle();
    assert.equal(custom.saved.length, 1, `${platform}：撤销键能改回自己的默认`);
    assert.equal(custom.cap("undoMark").textContent, label);

    const other = await bootFeatures({ platform });
    other.go("keys");
    other.record("reload", keyDown);
    await settle();
    assert.deepEqual(other.saved, [], `${platform}：别的动作不能占系统撤销键`);
    assert.deepEqual([other.keyNote("reload").kind, other.keyNote("reload").text], ["error", `${label} 是系统快捷键`]);
  }
});

test("录快捷键：系统键、空格回车 Tab、录不了的键都拒绝，原因写在这一行下面并滚进视口；还在录入、可以直接再按一个", async () => {
  for (const [platform, keyDown, reason] of [
    ["MacIntel", { code: "KeyC", key: "c", metaKey: true }, "⌘C 是系统快捷键"],
    ["Win32", { code: "KeyV", key: "v", ctrlKey: true }, "Ctrl+V 是系统快捷键"],
    ["Win32", { code: "F4", key: "F4", altKey: true }, "Alt+F4 是系统快捷键"],
    // WP-86 #3：平台的重做键（笔记框里按重做不能变成刷新）
    ["MacIntel", { code: "KeyZ", key: "z", metaKey: true, shiftKey: true }, "⇧⌘Z 是系统快捷键"],
    ["Win32", { code: "KeyY", key: "y", ctrlKey: true }, "Ctrl+Y 是系统快捷键"],
    ["Win32", { code: "KeyZ", key: "Z", ctrlKey: true, shiftKey: true }, "Ctrl+Shift+Z 是系统快捷键"],
    ["MacIntel", { code: "Space", key: " " }, "空格、回车、Tab 不能用"],
    ["MacIntel", { code: "Enter", key: "Enter" }, "空格、回车、Tab 不能用"],
    ["Win32", { code: "Tab", key: "Tab" }, "空格、回车、Tab 不能用"],
    ["MacIntel", { code: "Home", key: "Home" }, "这个键不能用"],
    // Esc 固定是「退出当前这一层」：带修饰键也不收（单按 Esc 是取消录入）
    ["MacIntel", { code: "Escape", key: "Escape", shiftKey: true }, "Esc 留给关闭弹窗，请换一个"],
    ["Win32", { code: "Escape", key: "Escape", altKey: true }, "Esc 留给关闭弹窗，请换一个"],
  ]) {
    const env = await bootFeatures({ platform });
    env.go("keys");
    env.record("toggleMarks", keyDown);
    await settle();
    assert.deepEqual(env.saved, [], `${platform} ${keyDown.code}`);
    const note = env.keyNote("toggleMarks");
    assert.deepEqual([note.kind, note.text], ["error", reason]);
    assert.deepEqual(note.line.scrolledIntoView, { block: "nearest" }, "报错要看得见");
    assert.equal(env.cap("toggleMarks").getAttribute("aria-pressed"), "true", "被拒后还在录入，可以直接再按一个");
  }
});

test("录入被拒后再按一个能用的键：存下，报错撤掉", async () => {
  const env = await bootFeatures();
  env.go("keys");
  env.record("toggleMarks", { code: "Space", key: " " });
  assert.equal(env.keyNote("toggleMarks").kind, "error");
  press(env, { code: "KeyG", key: "g" });
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.keys.toggleMarks.mac, "KeyG");
  assert.equal(env.keyNote("toggleMarks"), null);
});

test("快捷键冲突：在这一行下面问「X 已被「Y」占用」、焦点在「改过来」；点了在同一次保存里把对方置为未设置，说一句谁变成了未设置（带撤销，12 秒后收起）", async () => {
  for (const [platform, keyDown, text, other, otherName] of [
    ["MacIntel", { code: "KeyS", key: "s" }, "S 已被「收藏」占用", "collect", "收藏"],
    ["MacIntel", { code: "BracketLeft", key: "[", metaKey: true }, "⌘[ 已被「后退」占用", "back", "后退"],
    ["Win32", { code: "KeyB", key: "B", ctrlKey: true, shiftKey: true }, "Ctrl+Shift+B 已被「工具栏」占用", "toggle", "工具栏"],
  ]) {
    const env = await bootFeatures({ platform });
    env.go("keys");
    env.record("toggleMarks", keyDown);
    await settle();
    assert.deepEqual(env.saved, [], "问之前不存");
    const asked = env.keyNote("toggleMarks");
    assert.deepEqual([asked.kind, asked.text, asked.buttons], ["ask", text, ["取消", "改过来"]]);
    assert.equal(env.cap("toggleMarks").getAttribute("aria-pressed"), "false", "录入结束，等用户选");
    same(env.document.activeElement, asked.button("改过来"), "默认焦点在「改过来」：用户刚按下的就是这个意图");
    asked.button("改过来").click();
    await settle();
    assert.equal(env.saved.length, 1, "同一次保存");
    const theKey = platform === "MacIntel" ? "mac" : "win";
    const saved = env.saved[0].shortcuts.keys;
    assert.equal(saved[other][theKey], "", "原来的变成未设置");
    assert.notEqual(saved.toggleMarks[theKey], DEFAULT_SETTINGS.shortcuts.keys.toggleMarks[theKey]);
    assert.equal(env.cap(other).textContent, "未设置");
    const done = env.keyNote("toggleMarks");
    assert.deepEqual([done.kind, done.text, done.buttons], ["done", `「${otherName}」已变成未设置`, ["撤销"]]);
    same(env.document.activeElement, env.cap("toggleMarks"));
    env.advance(12000);
    assert.equal(env.keyNote("toggleMarks"), null, "过一会儿自己收起");
  }
});

test("改绑后点「撤销」：两项在同一次保存里都恢复原样，焦点回到这一行的键位", async () => {
  const env = await bootFeatures();
  env.go("keys");
  env.record("toggleMarks", { code: "KeyS", key: "s" });
  env.keyNote("toggleMarks").button("改过来").click();
  await settle();
  env.keyNote("toggleMarks").button("撤销").click();
  await settle();
  assert.equal(env.saved.length, 2);
  assert.deepEqual(env.saved[1].shortcuts.keys, DEFAULT_SETTINGS.shortcuts.keys);
  assert.equal(env.cap("collect").textContent, "S");
  assert.equal(env.cap("toggleMarks").textContent, "V");
  assert.equal(env.keyNote("toggleMarks"), null);
  same(env.document.activeElement, env.cap("toggleMarks"));
  assert.equal(env.heard(), "已撤销");
});

test("改绑点「取消」或按 Esc：什么都不存，Esc 不关设置页面；变灰的动作（做题快捷键关着）也占着键、照样问", async () => {
  const env = await bootFeatures({ current: withShortcuts({ question: false }) });
  env.go("keys");
  assert.equal(env.keyState("collect"), "灰", "前提：收藏那一行变灰");
  env.record("toggleMarks", { code: "KeyS", key: "s" });
  await settle();
  assert.equal(env.keyNote("toggleMarks").text, "S 已被「收藏」占用");
  env.keyNote("toggleMarks").button("取消").click();
  assert.equal(env.keyNote("toggleMarks"), null);
  same(env.document.activeElement, env.cap("toggleMarks"), "取消后焦点回到键位");

  env.record("toggleMarks", { code: "KeyS", key: "s" });
  const esc = await env.pressEscape();
  assert.equal(esc.defaultPrevented, true);
  assert.equal(env.keyNote("toggleMarks"), null, "Esc 收回这一问");
  assert.equal(env.sent("toggle_settings").length, 0, "不关设置页面");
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

test("审查 PR #22 #3：草稿 D→X 未结算时把 X 改绑给标记本题，再拒绝第一笔——第二笔保存后草稿仍是 D，原因写在草稿那一行", async () => {
  const rust = judgedSaves();
  const env = await bootFeatures({ save: rust.save });
  env.go("keys");
  env.record("draft", { code: "KeyX", key: "x" });
  await settle();
  assert.equal(env.saved.length, 1);
  env.record("flag", { code: "KeyX", key: "x" });
  await settle();
  assert.equal(env.keyNote("flag").text, "X 已被「草稿」占用");
  env.keyNote("flag").button("改过来").click();
  await settle();
  assert.equal(env.saved.length, 1, "第二笔排着");

  await rust.reject("设置保存失败：磁盘满了");
  assert.equal(env.saved.length, 2);
  assert.equal(env.saved[1].shortcuts.keys.draft.mac, "KeyD", "X 已空出来：不清草稿原来的 D");
  assert.equal(env.saved[1].shortcuts.keys.flag.mac, "KeyX", "直接绑给标记本题");
  assert.deepEqual([env.keyNote("draft").kind, env.keyNote("draft").text], ["error", "设置保存失败：磁盘满了"]);
  await rust.accept();
  assert.equal(env.cap("draft").textContent, "D");
  assert.equal(env.cap("flag").textContent, "X");
});

test("审查 PR #22 #3 衍生：前一笔被 Rust 拒后，点后一笔改绑的「撤销」只退回这次改绑，不把被拒的那笔（草稿 X）又写回去；那句结果改成「已改成 X」", async () => {
  const rust = judgedSaves();
  const env = await bootFeatures({ save: rust.save });
  env.go("keys");
  env.record("draft", { code: "KeyX", key: "x" }); // 第一笔：草稿 D→X（之后被拒）
  await settle();
  env.record("flag", { code: "KeyX", key: "x" });
  env.keyNote("flag").button("改过来").click(); // 第二笔：X 改绑给标记本题
  await settle();
  await rust.reject("设置保存失败：磁盘满了");
  await rust.accept();
  assert.deepEqual([env.cap("draft").textContent, env.cap("flag").textContent], ["D", "X"], "前提：草稿仍是 D，标记本题拿到 X");
  assert.equal(env.keyNote("flag").text, "已改成 X", "草稿一直是 D，没人变成未设置");
  env.keyNote("flag").button("撤销").click();
  await settle();
  while (rust.held.length) await rust.accept();
  const keys = env.saved.at(-1).shortcuts.keys;
  assert.deepEqual([keys.draft.mac, keys.flag.mac], ["KeyD", "KeyM"], "撤销后回到改绑前真实存下的样子");
});

test("审查 PR #22 #3：重放时键换了持有者——这一笔什么都不改，在这一行重新问；确认后才清新的持有者", async () => {
  const rust = judgedSaves();
  const env = await bootFeatures({ save: rust.save });
  env.go("keys");
  env.record("draft", { code: "KeyS", key: "s" });
  env.keyNote("draft").button("改过来").click(); // 第一笔：S 从收藏改绑给草稿
  await settle();
  env.record("flag", { code: "KeyS", key: "s" });
  assert.equal(env.keyNote("flag").text, "S 已被「草稿」占用");
  env.keyNote("flag").button("改过来").click(); // 第二笔：S 从草稿改绑给标记本题
  await settle();

  await rust.reject("设置保存失败：磁盘满了");
  const second = env.saved[1].shortcuts.keys;
  assert.deepEqual([second.collect.mac, second.draft.mac, second.flag.mac], ["KeyS", "KeyD", "KeyM"], "没同意过的收藏不被清");
  assert.deepEqual([env.keyNote("draft").kind, env.keyNote("draft").text], ["error", "设置保存失败：磁盘满了"], "被拒的那笔在草稿那一行说原因");
  const reasked = env.keyNote("flag");
  assert.deepEqual([reasked.kind, reasked.text], ["ask", "S 已被「收藏」占用"], "标记本题那一行按眼下的持有者重新问");
  same(env.document.activeElement, reasked.button("改过来"));
  await rust.accept();
  env.keyNote("flag").button("改过来").click();
  await settle();
  const third = env.saved[2].shortcuts.keys;
  assert.deepEqual([third.collect.mac, third.draft.mac, third.flag.mac], ["", "KeyD", "KeyS"]);
});

test("审查 PR #22 #3：被拒的就是同一行前一笔改动时，重新问的那句把拒绝原因一并带上（报错和提问在同一个提示位）", async () => {
  const rust = judgedSaves();
  const env = await bootFeatures({ save: rust.save });
  env.go("keys");
  env.record("flag", { code: "KeyS", key: "s" });
  env.keyNote("flag").button("改过来").click(); // 第一笔：S 从收藏改绑给标记本题
  await settle();
  env.record("flag", { code: "KeyS", key: "s" }); // 第二笔：再录一次 S（眼下没人占，直接排队）
  await settle();
  assert.equal(env.saved.length, 1);

  await rust.reject("设置保存失败：磁盘满了");
  const reasked = env.keyNote("flag");
  assert.deepEqual([reasked.kind, reasked.text], ["ask", "设置保存失败：磁盘满了。S 已被「收藏」占用"]);
  assert.deepEqual(env.saved[1].shortcuts.keys, DEFAULT_SETTINGS.shortcuts.keys, "重放时不清没同意过的收藏");
});

test("审查 PR #22 建议：单项「恢复默认」撞上别的动作时问一句改绑，不直接撞存盘校验；取消不存", async () => {
  const env = await bootFeatures({ current: withKeys({ draft: "KeyS", collect: "" }) });
  env.go("keys");
  env.keyReset("collect").click();
  await settle();
  assert.deepEqual(env.saved, [], "问之前不存");
  assert.deepEqual([env.keyNote("collect").kind, env.keyNote("collect").text], ["ask", "S 已被「草稿」占用"]);
  env.keyNote("collect").button("取消").click();
  await settle();
  assert.deepEqual(env.saved, []);
  env.keyReset("collect").click();
  env.keyNote("collect").button("改过来").click();
  await settle();
  const keys = env.saved.at(-1).shortcuts.keys;
  assert.deepEqual([keys.collect.mac, keys.draft.mac], ["KeyS", ""]);
  assert.equal(env.cap("collect").textContent, "S");
});

test("「恢复默认」只在改过、且这一行没变灰时出现，放在键位左边；点了只改这一项的当前平台", async () => {
  const env = await bootFeatures({ current: withKeys({ collect: { mac: "Shift+KeyS", win: "Alt+KeyS" } }) });
  env.go("keys");
  assert.equal(env.cap("collect").textContent, "⇧S");
  assert.ok(hidden(env.keyReset("draft")), "没改过的那项不出现");
  assert.ok(!hidden(env.keyReset("collect")));
  assert.equal(env.keyReset("collect").getAttribute("title"), "默认是 S");
  const line = env.keyReset("collect").parentNode;
  assert.ok(line.children.indexOf(env.keyReset("collect")) < line.children.indexOf(env.cap("collect")), "恢复默认在左、键位贴右");
  env.keyReset("collect").click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.collect, { mac: "KeyS", win: "Alt+KeyS" }, "Windows 那份不动");
  assert.equal(env.cap("collect").textContent, "S");
  assert.ok(hidden(env.keyReset("collect")));

  const off = await bootFeatures({ current: withKeys({ collect: "Shift+KeyS" }, withShortcuts({ question: false })) });
  off.go("keys");
  assert.ok(hidden(off.keyReset("collect")), "变灰的行不出「恢复默认」");
});

test("「全部恢复默认」：有改动才出现；先问「把改过的 N 个键恢复默认？」、焦点在「取消」；确认才恢复，说「已恢复 N 个」并可撤销", async () => {
  const fresh = await bootFeatures();
  fresh.go("keys");
  assert.ok(hidden(fresh.resetAll), "没改过不出现");

  const changed = withKeys({ collect: "Shift+KeyS", back: "Alt+ArrowLeft" });
  const env = await bootFeatures({ current: changed });
  env.go("keys");
  assert.ok(!hidden(env.resetAll));
  assert.equal(env.resetAll.textContent, "全部恢复默认");
  env.resetAll.click();
  const asked = env.note("keys");
  assert.deepEqual([asked.kind, asked.text, asked.buttons], ["ask", "把改过的 2 个键恢复默认？", ["取消", "恢复"]]);
  same(env.document.activeElement, asked.button("取消"), "清设置的默认焦点在「取消」");
  assert.match(asked.button("恢复").className, /fenbi-btn-danger/, "危险样式，和蓝色主按钮区分");
  asked.button("取消").click();
  await settle();
  assert.deepEqual(env.saved, []);
  assert.equal(env.note("keys"), null);
  same(env.document.activeElement, env.resetAll, "取消后焦点回到按钮");

  env.resetAll.click();
  env.note("keys").button("恢复").click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys, DEFAULT_SETTINGS.shortcuts.keys);
  assert.equal(env.cap("back").textContent, "⌘[");
  assert.ok(hidden(env.resetAll));
  const done = env.note("keys");
  assert.deepEqual([done.kind, done.text, done.buttons], ["done", "已恢复 2 个", ["撤销"]]);
  same(env.document.activeElement, env.query, "按钮藏起来了，焦点落到搜索框");

  done.button("撤销").click();
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys, changed.shortcuts.keys, "撤销：改过的键都回来");
  assert.equal(env.cap("back").textContent, "⌥←");
  assert.ok(!hidden(env.resetAll));
  same(env.document.activeElement, env.resetAll);
});

test("WP-88 风险 2：点键位开始录入不出提示、不滚动（不把刚点的行顶走）；报错和提问滚进视口，「已变成未设置」这类结果不滚", async () => {
  const env = await bootFeatures();
  env.go("keys");
  env.cap("back").click();
  assert.equal(env.keyNote("back"), null, "录入的提示在这一行里，不另起一行");
  assert.ok(env.all(".fenbi-note").every((line) => !line.scrolledIntoView));
  press(env, { code: "Space", key: " " });
  assert.deepEqual(env.keyNote("back").line.scrolledIntoView, { block: "nearest" }, "报错要看得见");

  env.record("draft", { code: "KeyS", key: "s" });
  assert.deepEqual(env.keyNote("draft").line.scrolledIntoView, { block: "nearest" }, "要用户点确认的也滚进来");
  env.keyNote("draft").button("改过来").click();
  assert.equal(env.keyNote("draft").kind, "done");
  assert.equal(env.keyNote("draft").line.scrolledIntoView, undefined, "结果不滚");
});

test("WP-86 #1 老用户升级后被旧划词键占掉的动作显示「未设置」，点开能录；工具栏提示只写名字", async () => {
  const migrated = JSON.parse(fixture("v2-settings-migrated.json"));
  const env = await bootFeatures({ current: migrated });
  env.go("keys");
  assert.equal(env.cap("collect").textContent, "未设置");
  assert.match(env.cap("collect").className, /\bfenbi-keycap-unset\b/);
  assert.equal(env.cap("toggleMarks").textContent, "S", "旧键优先");
  assert.ok(!hidden(env.keyReset("collect")), "能恢复默认");
  env.record("collect", { code: "KeyS", key: "s" });
  await settle();
  assert.deepEqual([env.keyNote("collect").kind, env.keyNote("collect").text], ["ask", "S 已被「显示 / 隐藏标记」占用"], "S 还被旧键占着：问要不要改过来");
  env.keyNote("collect").button("取消").click();
  env.record("collect", { code: "KeyS", key: "S", shiftKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.collect, { mac: "Shift+KeyS", win: "" }, "只录当前平台那份");
  assert.equal(env.cap("collect").textContent, "⇧S");

  const unsetBack = await bootFeatures({ current: withKeys({ back: "" }) });
  await unsetBack.toggleFromSite();
  assert.equal(unsetBack.settingsPage(), null, "前提：设置页面关了，工具栏按钮回来");
  assert.equal(unsetBack.hintText(unsetBack.toolbarButton("back")), null, "未设置时提示里没有键位");
  assert.equal(unsetBack.toolbarButton("back").getAttribute("aria-label"), "返回上一页");
});

test("在设置页面改了快捷键：齿轮的提示立即跟着变，关掉设置页面后工具栏按钮也是新键位", async () => {
  const env = await bootFeatures();
  env.go("keys");
  assert.equal(env.toolbarSettings().getAttribute("aria-label"), "设置 (⌘,)");
  env.record("settings", { code: "Period", key: ".", metaKey: true });
  env.record("back", { code: "ArrowLeft", key: "ArrowLeft", altKey: true });
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.back, { mac: "Alt+ArrowLeft", win: "Alt+ArrowLeft" });
  assert.equal(env.toolbarSettings().getAttribute("aria-label"), "设置 (⌘.)");
  await env.pressEscape();
  assert.equal(env.settingsPage(), null, "前提：Esc 关掉了");
  assert.equal(env.hintText(env.toolbarButton("back")), "⌥←");
});

/* ── 搜索与按键查找 ─────────────────────────────────────── */

test("搜索：按名称筛快捷键行（含右键两行和「关闭弹窗」），一行都没有的节整节藏起来；搜不到时说「没有「…」」，「清除搜索」回到全部、焦点回搜索框", async () => {
  const env = await bootFeatures();
  env.go("keys");
  const everything = env.visibleKeyRows();
  assert.equal(everything.length, 22, "19 个快捷键、2 行鼠标操作、1 行固定的 Esc");
  typeInto(env.query, "弹窗");
  assert.deepEqual(env.visibleKeyRows(), ["关闭弹窗"]);
  typeInto(env.query, "标记");
  assert.deepEqual(env.visibleKeyRows(), ["标记本题", "显示 / 隐藏标记", "标记选中文字", "清除本题标记", "撤销标记", "删除标记", "标记换色"]);
  const visibleSections = () => env.all(".fenbi-kb-sec").filter((section) => !hidden(section)).map((section) => section.querySelector("h3").textContent);
  assert.deepEqual(visibleSections(), ["做题", "划词标记"], "通用一节没有匹配，整节藏起来");
  assert.ok(hidden(env.kbEmpty));

  typeInto(env.query, "xyz");
  assert.deepEqual(env.visibleKeyRows(), []);
  assert.ok(!hidden(env.kbEmpty));
  assert.equal(env.kbEmpty.querySelector("span").textContent, "没有「xyz」");
  env.all(".fenbi-kb-clear-filter")[0].click();
  assert.equal(env.query.value, "");
  assert.deepEqual(env.visibleKeyRows(), everything);
  assert.ok(hidden(env.kbEmpty));
  same(env.document.activeElement, env.query);
  assert.deepEqual(env.saved, [], "搜索不改设置");
});

test("按键查找：点了等用户按一个键，只留用这个键的那一行，按钮上写着这个键；按下的键被吃掉、不触发它的动作；再点一下回到全部", async () => {
  const env = await bootFeatures();
  env.go("keys");
  env.lookup.click();
  assert.equal(env.lookup.textContent, "按下要查的键…");
  assert.equal(env.lookup.getAttribute("aria-pressed"), "true");
  const event = press(env, { code: "KeyB", key: "b", shiftKey: true, metaKey: true });
  assert.equal(event.defaultPrevented, true);
  assert.equal(env.sent("toggle_toolbar").length, 0, "查键时不执行这个键的动作");
  assert.deepEqual(env.visibleKeyRows(), ["工具栏"]);
  assert.equal(env.lookup.textContent, "⇧⌘B");
  assert.equal(env.lookup.getAttribute("aria-label"), "正在查 Shift Command B，点一下取消");
  same(env.document.activeElement, env.lookup);
  assert.equal(env.heard(), "Shift Command B 现在是「工具栏」的键");

  env.lookup.click();
  assert.equal(env.visibleKeyRows().length, 22);
  assert.equal(env.lookup.textContent, "按键查找");
  assert.equal(env.lookup.getAttribute("aria-pressed"), "false");

  env.lookup.click();
  press(env, { code: "KeyQ", key: "q" });
  assert.deepEqual(env.visibleKeyRows(), []);
  assert.equal(env.kbEmpty.querySelector("span").textContent, "Q 没有用到");
  assert.equal(env.heard(), "Q 现在没有分配给任何动作");

  env.lookup.click();
  env.lookup.click();
  press(env, { code: "Comma", key: ",", metaKey: true });
  await settle();
  assert.deepEqual(env.visibleKeyRows(), ["设置"]);
  assert.ok(env.settingsPage(), "查 ⌘, 不关设置页面");
  assert.equal(env.sent("toggle_settings").length, 0);
});

test("按键查找等键时：单按修饰键继续等；Esc 只取消查找、不关设置页面；点别处取消，点按钮自己不算", async () => {
  const env = await bootFeatures();
  env.go("keys");
  env.lookup.click();
  assert.equal(press(env, { code: "ShiftLeft", key: "Shift", shiftKey: true }).defaultPrevented, true);
  assert.equal(env.lookup.textContent, "按下要查的键…");
  const esc = await env.pressEscape();
  assert.equal(esc.defaultPrevented, true);
  assert.equal(env.lookup.textContent, "按键查找");
  assert.equal(env.sent("toggle_settings").length, 0);

  env.lookup.click();
  env.document.dispatch("mousedown", { target: env.lookup });
  assert.equal(env.lookup.textContent, "按下要查的键…", "点按钮自己不算点别处");
  env.document.dispatch("mousedown", { target: env.keyRow("collect") });
  assert.equal(env.lookup.textContent, "按键查找");
});

test("录快捷键时点别处就是取消录入", async () => {
  const env = await bootFeatures();
  env.go("keys");
  env.cap("draft").click();
  env.document.dispatch("mousedown", { target: env.cap("draft") });
  assert.equal(env.cap("draft").getAttribute("aria-pressed"), "true", "点这一行自己不取消");
  env.document.dispatch("mousedown", { target: env.query });
  assert.equal(env.cap("draft").getAttribute("aria-pressed"), "false");
  assert.equal(env.cap("draft").textContent, "D");
});

/* ── Esc 一层层退 ─────────────────────────────────────── */

test("Esc 一层层退（划词标记页）：先收颜色弹层（焦点回色块），再收正问着的那一问，都没有才关设置页面", async () => {
  const env = await bootFeatures({ summary: (args) => (args ? [5, 40, 3] : [5, 40, 0]) });
  env.pick("保存", "7");
  await settle();
  assert.equal(env.note("mark").kind, "ask", "前提：问着要不要改短");
  env.wells[0].click();
  assert.ok(!hidden(env.palette), "前提：颜色弹层开着");

  let esc = await env.pressEscape();
  assert.equal(esc.defaultPrevented, true);
  assert.ok(hidden(env.palette), "第一下收颜色弹层");
  same(env.document.activeElement, env.wells[0]);
  assert.equal(env.note("mark").kind, "ask", "那一问还在");

  esc = await env.pressEscape();
  assert.equal(esc.defaultPrevented, true);
  assert.equal(env.note("mark"), null, "第二下收那一问");
  assert.equal(env.checkedOf("保存"), "0", "等于点了取消：退回原值");
  assert.equal(env.sent("toggle_settings").length, 0);
  assert.ok(env.settingsPage());

  await env.pressEscape();
  assert.equal(env.sent("toggle_settings").length, 1, "第三下关设置页面");
  assert.equal(env.settingsPage(), null);
  assert.deepEqual(env.saved, []);
});

test("Esc 一层层退（快捷键页）：先收那一问，再清搜索（或按键查找的筛选），都没有才关设置页面", async () => {
  const env = await bootFeatures({ current: withKeys({ back: "Alt+ArrowLeft" }) });
  env.go("keys");
  typeInto(env.query, "后");
  env.resetAll.click();
  assert.equal(env.note("keys").kind, "ask");

  await env.pressEscape(env.query);
  assert.equal(env.note("keys"), null, "第一下收那一问");
  assert.equal(env.query.value, "后");
  await env.pressEscape(env.query);
  assert.equal(env.query.value, "", "第二下清搜索");
  assert.equal(env.visibleKeyRows().length, 22);
  assert.equal(env.sent("toggle_settings").length, 0);

  env.lookup.click();
  press(env, { code: "KeyS", key: "s" });
  assert.deepEqual(env.visibleKeyRows(), ["收藏"]);
  await env.pressEscape();
  assert.equal(env.visibleKeyRows().length, 22, "按键查找的筛选也一样先清");
  assert.equal(env.lookup.textContent, "按键查找");
  assert.equal(env.sent("toggle_settings").length, 0);

  await env.pressEscape();
  assert.equal(env.sent("toggle_settings").length, 1);
  assert.equal(env.settingsPage(), null);
  assert.deepEqual(env.saved, []);
});

test("切到别的页后，前一页上还开着的那一问不再吃掉 Esc：在当前页按一下 Esc 就关设置页面", async () => {
  const env = await bootFeatures({ current: withKeys({ back: "Alt+ArrowLeft" }) });
  env.go("keys");
  env.resetAll.click();
  assert.equal(env.note("keys").kind, "ask", "前提：快捷键页上问着");
  env.go("mark");
  await env.pressEscape();
  assert.equal(env.sent("toggle_settings").length, 1, "看得见的东西里没有要先退的，Esc 就关设置页面");
});

/* ── 划词标记页的其余几项 ─────────────────────────────────────── */

test("解析、在解析页显示：选了就存", async () => {
  const env = await bootFeatures();
  changeTo(env.review, false);
  await settle();
  assert.equal(env.saved.at(-1).highlight.review, false);
  env.go("review");
  env.pick("解析展开方式", "collapse");
  await settle();
  assert.equal(env.saved.at(-1).solution.expand, "collapse");
  assert.equal(env.checkedOf("解析展开方式"), "collapse");
});

test("颜色弹层：点色块弹出 8 种预设色 + 「自定义…」，当前色打勾、焦点在它上面；选一种就存（小写 #rrggbb）、弹层收起、焦点回色块；「恢复默认」只在改过时出现、在色块左边", async () => {
  const env = await bootFeatures();
  assert.ok(hidden(env.palette));
  env.wells[1].click();
  assert.ok(!hidden(env.palette));
  assert.equal(env.palette.popoverOpen, true, "用 popover 弹在最上层");
  assert.equal(env.palette.getAttribute("aria-label"), "第 2 种颜色");
  assert.deepEqual(env.chips.map((chip) => [chip.getAttribute("title"), chip.getAttribute("data-color")]), [
    ["橙", "#ffd8a8"], ["黄", "#fff1a6"], ["绿", "#c3f0c8"], ["青", "#b8ecea"],
    ["蓝", "#c4dcff"], ["紫", "#dfd2ff"], ["粉", "#ffc9de"], ["灰", "#e3e5ea"],
  ]);
  assert.deepEqual(env.chips.map((chip) => swatch(chip)), env.chips.map((chip) => chip.getAttribute("data-color")), "每个预设画的就是它的颜色");
  assert.deepEqual(env.chips.map((chip) => chip.getAttribute("aria-checked")), ["false", "false", "true", "false", "false", "false", "false", "false"]);
  assert.equal(env.custom.textContent, "自定义…");
  assert.equal(env.custom.getAttribute("aria-pressed"), "false");
  same(env.document.activeElement, env.chips[2], "焦点在当前色（绿）上");
  assert.deepEqual(env.saved, [], "只是打开不存");

  env.chips[4].click();
  await settle();
  assert.deepEqual(env.saved.at(-1).highlight.colors, [DEFAULT_SETTINGS.highlight.colors[0], "#c4dcff", DEFAULT_SETTINGS.highlight.colors[2]]);
  assert.ok(hidden(env.palette));
  assert.equal(env.palette.popoverOpen, false);
  same(env.document.activeElement, env.wells[1]);
  assert.equal(swatch(env.wells[1]), "#c4dcff");
  assert.equal(env.wells[1].getAttribute("aria-label"), "第 2 种颜色，现在是蓝。点一下更换");

  assert.ok(!hidden(env.resetColors));
  const ctl = env.resetColors.parentNode;
  assert.ok(ctl.children.indexOf(env.resetColors) < ctl.children.indexOf(env.wells[0].parentNode), "恢复默认在色块左边");
  env.resetColors.click();
  await settle();
  assert.deepEqual(env.saved.at(-1).highlight.colors, DEFAULT_SETTINGS.highlight.colors);
  assert.ok(hidden(env.resetColors));
  same(env.document.activeElement, env.wells[0], "按钮藏起来了，焦点落到第一个色块");
  assert.equal(env.heard(), "已恢复默认颜色");
});

test("颜色弹层「自定义…」：打开系统取色器；拖动时只换色块的样子，松手（change）才存小写 #rrggbb；之后再开弹层没有预设打勾、「自定义…」是按下状态", async () => {
  const env = await bootFeatures();
  env.wells[0].click();
  env.custom.click();
  assert.ok(hidden(env.palette), "弹层收起");
  assert.equal(env.picker.pickerShown, 1, "打开了系统取色器");
  assert.equal(env.picker.getAttribute("data-index"), "0");
  assert.equal(env.picker.value, DEFAULT_SETTINGS.highlight.colors[0], "取色器从当前颜色开始");

  env.picker.value = "#ABCDEF";
  env.picker.dispatch("input");
  assert.equal(swatch(env.wells[0]), "#abcdef", "拖动时色块跟着变");
  assert.deepEqual(env.saved, [], "拖动时不存");
  env.picker.dispatch("change");
  await settle();
  assert.deepEqual(env.saved.at(-1).highlight.colors, ["#abcdef", ...DEFAULT_SETTINGS.highlight.colors.slice(1)]);
  assert.equal(env.wells[0].getAttribute("aria-label"), "第 1 种颜色，现在是自定义。点一下更换");

  env.wells[0].click();
  assert.ok(env.chips.every((chip) => chip.getAttribute("aria-checked") === "false"));
  assert.equal(env.custom.getAttribute("aria-pressed"), "true");
  same(env.document.activeElement, env.chips[0], "没有打勾的就落在第一个");
});

test("颜色弹层：再点同一个色块收起；点弹层外面收起；方向键在预设色之间移动焦点", async () => {
  const env = await bootFeatures();
  env.wells[0].click();
  env.wells[0].click();
  assert.ok(hidden(env.palette), "再点一下收起");
  same(env.document.activeElement, env.wells[0]);

  env.wells[2].click();
  env.document.dispatch("mousedown", { target: env.chips[1] });
  assert.ok(!hidden(env.palette), "点弹层里面不收");
  env.document.dispatch("mousedown", { target: env.markOn });
  assert.ok(hidden(env.palette), "点外面收起");

  env.wells[0].click();
  same(env.document.activeElement, env.chips[0]);
  const chips = env.chips[0].parentNode;
  const move = (key) => {
    const event = { key, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; } };
    chips.dispatch("keydown", event);
    return event;
  };
  assert.equal(move("ArrowRight").defaultPrevented, true);
  same(env.document.activeElement, env.chips[1]);
  move("ArrowLeft");
  move("ArrowLeft");
  same(env.document.activeElement, env.chips[7], "到头了绕回最后一个");
  assert.deepEqual(env.saved, []);
});

test("保存：不保存 = 只关 remember（天数不动）；改长、改成永久直接存", async () => {
  const env = await bootFeatures({ current: withHighlight({ retentionDays: 30 }) });
  assert.equal(env.checkedOf("保存"), "30");
  env.pick("保存", "off");
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [false, 30]);
  assert.equal(env.checkedOf("保存"), "off");
  env.pick("保存", "0");
  await settle();
  assert.deepEqual(env.saved.at(-1), DEFAULT_SETTINGS, "选回永久时，整份默认设置连同版本号一起提交");

  const longer = await bootFeatures({ current: withHighlight({ retentionDays: 30 }) });
  longer.pick("保存", "90");
  await settle();
  assert.deepEqual([longer.saved.at(-1).highlight.remember, longer.saved.at(-1).highlight.retentionDays], [true, 90]);
  assert.equal(longer.sent("marks_summary").length, 1, "改长不删东西，不用数");
});

test("同一时间只留一问：「保存」的确认还开着时点「清除全部标记…」，「保存」那一问收起、选项退回原值；确认清除不碰别的", async () => {
  const env = await bootFeatures({ summary: (args) => (args ? [5, 40, 3] : [5, 40, 0]) });
  await settle();
  env.pick("保存", "7");
  await settle();
  assert.equal(env.note("mark").kind, "ask");
  assert.equal(env.checkedOf("保存"), "7");
  env.clearButton.click();
  assert.equal(env.note("mark"), null, "前一问收起");
  assert.equal(env.checkedOf("保存"), "0", "没确认的「7 天」退回「永久」");
  assert.equal(env.note("clear").kind, "ask");
  await env.pressEscape();
  assert.equal(env.note("clear"), null, "Esc 收的是眼前这一问");
  assert.equal(env.sent("toggle_settings").length, 0);
  assert.deepEqual(env.saved, []);
});

test("输入法组字时按 Esc（取消候选词）、回车（上屏）交给输入法：不清搜索、不关设置页面", async () => {
  const env = await bootFeatures();
  env.go("keys");
  for (const partial of [{ isComposing: true }, { keyCode: 229 }]) {
    const event = press(env, { code: "Escape", key: "Escape", target: env.query, ...partial });
    await settle();
    assert.equal(event.defaultPrevented, false, JSON.stringify(partial));
  }
  assert.equal(env.sent("toggle_settings").length, 0);
  assert.ok(env.settingsPage());
});

test("保存改短：先数；本机有存档就在「保存」下面问（哪怕眼下 0 份过期，焦点在「取消」），取消则选项退回原值；本机没存档直接存", async () => {
  const asked = [];
  const env = await bootFeatures({
    summary: (args) => {
      asked.push(args);
      return args ? [5, 40, args.retentionDays === 7 ? 3 : 0] : [5, 40, 0];
    },
  });
  env.pick("保存", "30");
  await settle();
  assert.deepEqual(asked.at(-1), { retentionDays: 30 }, "按新天数数一次");
  assert.equal(env.saved.length, 0, "本机有存档：眼下 0 份过期也先确认（深审定向复核 #2）");
  let note = env.note("mark");
  assert.deepEqual([note.kind, note.text, note.buttons], ["ask", "超过 30 天没改过的标记，下次启动时删除（现有 0 份）", ["取消", "改成 30 天"]]);
  note.button("改成 30 天").click();
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [true, 30]);
  assert.equal(env.note("mark"), null);

  const empty = await bootFeatures({ summary: () => [0, 0, 0] });
  empty.pick("保存", "7");
  await settle();
  assert.deepEqual([empty.saved.at(-1).highlight.remember, empty.saved.at(-1).highlight.retentionDays], [true, 7], "本机一份都没存：直接存");
  assert.equal(empty.note("mark"), null);

  env.pick("保存", "7");
  await settle();
  assert.equal(env.saved.length, 1, "要删东西：先不存");
  assert.equal(env.checkedOf("保存"), "7", "等确认时选项停在新选的值上");
  note = env.note("mark");
  assert.equal(note.text, "超过 7 天没改过的标记，下次启动时删除（现有 3 份）");
  same(env.document.activeElement, note.button("取消"), "会删数据的默认焦点在「取消」");
  assert.match(note.button("改成 7 天").className, /fenbi-btn-danger/);
  note.button("取消").click();
  assert.equal(env.checkedOf("保存"), "30", "取消退回原值");
  same(env.document.activeElement, env.within(env.rowOf("保存"), "input").find((input) => input.value === "30"), "焦点回到选中的那一项");
  assert.equal(env.saved.length, 1);

  env.pick("保存", "7");
  await settle();
  await env.pressEscape();
  assert.equal(env.checkedOf("保存"), "30", "Esc 同取消");
  assert.equal(env.sent("toggle_settings").length, 0);

  env.pick("保存", "7");
  await settle();
  env.note("mark").button("改成 7 天").click();
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [true, 7]);
  assert.equal(env.checkedOf("保存"), "7");
});

test("保存：从不保存改回 N 天也会按 N 天清过期的，同样先数、要确认", async () => {
  const env = await bootFeatures({
    current: withHighlight({ remember: false, retentionDays: 90 }),
    summary: (args) => (args ? [4, 9, 2] : [4, 9, 0]),
  });
  assert.equal(env.checkedOf("保存"), "off");
  env.pick("保存", "90");
  await settle();
  assert.deepEqual(env.sent("marks_summary").at(-1).args, { retentionDays: 90 });
  assert.deepEqual(env.saved, []);
  assert.equal(env.note("mark").text, "超过 90 天没改过的标记，下次启动时删除（现有 2 份）");
});

test("保存改短时没读到本机标记：在「保存」下面报错，选项退回原值，不存", async () => {
  const env = await bootFeatures({ summary: (args) => (args ? Promise.reject(new Error("读不了")) : [5, 40, 0]) });
  env.pick("保存", "7");
  await settle();
  assert.deepEqual([env.note("mark").kind, env.note("mark").text], ["error", "没读到本机标记，请重试"]);
  assert.equal(env.checkedOf("保存"), "0");
  assert.deepEqual(env.saved, []);
});

/** marks_summary 带天数的那几次先不回：由测试按顺序交付；打开时的那次照常回。 */
function heldSummaries(opened = [0, 0, 0]) {
  const held = [];
  return {
    held,
    summary: (args) => (args ? new Promise((resolve) => held.push({ args, resolve })) : opened),
  };
}

test("审查 PR #22 #2：从永久选 7 天、统计没回就改选不保存——迟到的零过期回执不发起保存，非零回执不弹旧确认", async () => {
  for (const expiring of [0, 3]) {
    const counts = heldSummaries();
    const env = await bootFeatures({ summary: counts.summary });
    env.pick("保存", "7");
    await settle();
    assert.equal(counts.held.length, 1, "改短先数");
    assert.equal(env.checkedOf("保存"), "7");
    env.pick("保存", "off");
    await settle();
    assert.deepEqual(env.saved.map((s) => [s.highlight.remember, s.highlight.retentionDays]), [[false, 0]], "不保存直接存");
    counts.held.shift().resolve([5, 40, expiring]);
    await settle();
    assert.deepEqual(env.saved.map((s) => [s.highlight.remember, s.highlight.retentionDays]), [[false, 0]], `迟到的回执（${expiring} 份过期）不发起保存`);
    assert.equal(env.note("mark"), null, "不弹旧确认");
    assert.equal(env.checkedOf("保存"), "off", "选项停在最后选的「不保存」");
  }
});

test("审查 PR #22 #2：确认还开着时改选别的，旧确认收起、点到也不存；改选另一个要删的天数，只认新那次的回执", async () => {
  const counts = heldSummaries();
  const env = await bootFeatures({ summary: counts.summary });
  env.pick("保存", "30");
  await settle();
  counts.held.shift().resolve([5, 40, 2]);
  await settle();
  assert.equal(env.note("mark").text, "超过 30 天没改过的标记，下次启动时删除（现有 2 份）");
  const stale = env.note("mark").button("改成 30 天");

  env.pick("保存", "7");
  await settle();
  assert.equal(env.note("mark"), null, "旧确认收起");
  assert.equal(env.checkedOf("保存"), "7", "选项停在新选的值，不被旧确认的取消退回");
  stale.click();
  await settle();
  assert.deepEqual(env.saved, [], "旧确认的按钮即使还被点到也不保存");
  counts.held.shift().resolve([5, 40, 4]);
  await settle();
  assert.equal(env.note("mark").text, "超过 7 天没改过的标记，下次启动时删除（现有 4 份）");
  env.note("mark").button("改成 7 天").click();
  await settle();
  assert.deepEqual(env.saved.map((s) => [s.highlight.remember, s.highlight.retentionDays]), [[true, 7]]);
});

test("PR #22 第 2 轮 #2：确认改成 30 天、那笔还没存下又选 90 天——按已存下的「永久」比，90 天也先数、先确认；30 天那笔被拒后不会不经确认就存下 90 天", async () => {
  const replies = [];
  const counts = heldSummaries();
  const env = await bootFeatures({
    summary: counts.summary,
    save: () => new Promise((resolve, reject) => replies.push({ resolve, reject })),
  });
  env.pick("保存", "30");
  await settle();
  counts.held.shift().resolve([5, 40, 2]);
  await settle();
  env.note("mark").button("改成 30 天").click();
  await settle();
  assert.equal(env.saved.length, 1, "30 天那笔发出、还没回执");

  env.pick("保存", "90");
  await settle();
  assert.equal(counts.held.length, 1, "已存下的仍是永久：90 天也要先数");
  assert.equal(env.saved.length, 1, "没确认前不发 90 天");
  replies.shift().reject("磁盘满了");
  await settle();
  assert.equal(env.saved.length, 1, "30 天那笔被拒：排在后面的也没有不经确认就发出");
  counts.held.shift().resolve([5, 40, 1]);
  await settle();
  assert.equal(env.note("mark").text, "超过 90 天没改过的标记，下次启动时删除（现有 1 份）");
  env.note("mark").button("改成 90 天").click();
  await settle();
  assert.deepEqual([env.saved.at(-1).highlight.remember, env.saved.at(-1).highlight.retentionDays], [true, 90], "确认后才存");
});

test("清除标记：先在这一行下面问「删掉后找不回」、焦点在「取消」、确认按钮写明删几处；确认只发一次清除命令，清完重数、按钮收起、焦点留在这一行", async () => {
  let counts = [3, 12, 0];
  const env = await bootFeatures({ summary: () => counts });
  assert.equal(env.clearName.textContent, "本机全部练习共 12 处标记");
  env.clearButton.click();
  let note = env.note("clear");
  assert.deepEqual([note.kind, note.text, note.buttons], ["ask", "删掉后找不回", ["取消", "删除 12 处"]]);
  same(env.document.activeElement, note.button("取消"), "默认焦点在「取消」");
  assert.match(note.button("删除 12 处").className, /fenbi-btn-danger/);
  note.button("取消").click();
  assert.equal(env.note("clear"), null);
  assert.equal(env.sent("clear_practice_marks").length, 0);
  same(env.document.activeElement, env.clearButton, "取消后焦点回到「清除全部标记…」");

  env.clearButton.click();
  counts = [0, 0, 0];
  env.note("clear").button("删除 12 处").click();
  await settle();
  assert.deepEqual(env.sent("clear_practice_marks"), [{ command: "clear_practice_marks", args: undefined }]);
  assert.equal(env.sent("marks_summary").length, 2, "清完再数一次");
  assert.equal(env.clearName.textContent, "没有已存的标记");
  assert.ok(hidden(env.clearButton));
  same(env.document.activeElement, env.clearRow, "按钮藏起来了，焦点留在这一行");
  assert.equal(env.heard(), "已清除全部标记");
});

test("清除标记失败：在这一行下面报「清除失败，请重试」，计数不变", async () => {
  const env = await bootFeatures({ summary: () => [3, 12, 0], clear: () => Promise.reject(new Error("写不了")) });
  env.clearButton.click();
  env.note("clear").button("删除 12 处").click();
  await settle();
  assert.deepEqual([env.note("clear").kind, env.note("clear").text], ["error", "清除失败，请重试"]);
  assert.equal(env.clearName.textContent, "本机全部练习共 12 处标记");
  assert.ok(!hidden(env.clearButton));
});

/* ── 解析页 ─────────────────────────────────────────── */

test("左栏宽度：拖动时数字跟着变，松手才保存", async () => {
  const env = await bootFeatures({ current: SPLIT_ON });
  env.go("review");
  env.ratio.value = "35";
  env.ratio.dispatch("input");
  assert.equal(env.ratioValue.textContent, "35%");
  assert.equal(env.ratio.getAttribute("aria-valuetext"), "左栏 35%");
  assert.deepEqual(env.saved, []);
  env.ratio.dispatch("change");
  await settle();
  assert.equal(env.saved.at(-1).split.leftPercent, 35);
});

test("窗口多宽时分栏：范围外、非整数不保存，退回原值并在下面提示（5 秒后自己收起）；范围内任意整数都保存，报错撤掉", async () => {
  const env = await bootFeatures({ current: SPLIT_ON });
  env.go("review");
  for (const bad of ["300", "1300.5", "", "abc", "2561"]) {
    typeInto(env.width, bad);
    env.width.dispatch("change");
    await settle();
    assert.deepEqual(env.saved, [], bad);
    assert.equal(env.width.value, "1280", `${bad}：退回原值`);
    const note = env.note("review");
    assert.deepEqual([note.kind, note.text], ["error", "只能填 960–2560，已退回 1280"], bad);
    assert.deepEqual(note.line.scrolledIntoView, { block: "nearest" });
  }
  env.advance(5000);
  assert.equal(env.note("review"), null, "只是纠正输入的报错，过一会儿自己收起");

  typeInto(env.width, "abc");
  env.width.dispatch("change");
  typeInto(env.width, "1333");
  env.width.dispatch("change");
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 1333);
  assert.equal(env.width.value, "1333");
  assert.equal(env.note("review"), null, "保存成功后报错撤掉");
});

test("窗口多宽时分栏的 ± 按钮：每次 20 像素、夹在 960–2560，到头的那个按钮变灰", async () => {
  const env = await bootFeatures({ current: withSplit({ enabled: true, minWidth: 980 }) });
  env.go("review");
  assert.ok(!greyedOut(env.widthDown) && !greyedOut(env.widthUp));
  env.widthDown.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 960);
  assert.equal(env.width.value, "960");
  assert.ok(greyedOut(env.widthDown), "到下限：减号变灰");
  env.widthDown.click();
  await settle();
  assert.equal(env.saved.length, 1, "变灰的按钮点了没反应");
  env.widthUp.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 980);
  assert.ok(!greyedOut(env.widthDown));

  const top = await bootFeatures({ current: withSplit({ enabled: true, minWidth: 2560 }) });
  top.go("review");
  assert.ok(greyedOut(top.widthUp), "到上限：加号变灰");
  top.widthDown.click();
  await settle();
  assert.equal(top.saved.at(-1).split.minWidth, 2540);

  const odd = await bootFeatures({ current: withSplit({ enabled: true, minWidth: 970 }) });
  odd.go("review");
  odd.widthDown.click();
  await settle();
  assert.equal(odd.saved.at(-1).split.minWidth, 960, "夹到下限，不会变成 950");
});

test("「用当前 …」：写着窗口现在多宽（夹到 960–2560），点了就填进去、焦点回宽度框；和填的一样、或拿不到窗口宽度时不出现", async () => {
  const env = await bootFeatures({ innerWidth: 1440, current: SPLIT_ON });
  env.go("review");
  assert.ok(!hidden(env.widthNow));
  assert.equal(env.widthNow.textContent, "用当前 1440");
  env.window.innerWidth = 1180;
  env.window.dispatch("resize", {});
  assert.equal(env.widthNow.textContent, "用当前 1180", "跟着窗口实时变");
  env.widthNow.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 1180);
  same(env.document.activeElement, env.width);
  assert.ok(hidden(env.widthNow), "已经是当前宽度：不出现");

  env.window.innerWidth = 800.4;
  env.window.dispatch("resize", {});
  assert.equal(env.widthNow.textContent, "用当前 960");
  env.widthNow.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 960, "夹到下限");
  env.window.innerWidth = 3000;
  env.window.dispatch("resize", {});
  env.widthNow.click();
  await settle();
  assert.equal(env.saved.at(-1).split.minWidth, 2560, "夹到上限");

  const unknown = await bootFeatures({ current: SPLIT_ON });
  unknown.go("review");
  assert.ok(hidden(unknown.widthNow), "拿不到窗口宽度时不出现");
});

test("在宽度框里改完直接按 Esc 关设置页面：合法的值照样存下；不合法的不存", async () => {
  for (const [typed, expected] of [["1500", 1500], ["12", null]]) {
    const env = await bootFeatures({ current: SPLIT_ON });
    env.go("review");
    env.width.focus();
    typeInto(env.width, typed); // 打了字，还没离开框、没触发 change
    await env.pressEscape(env.width);
    assert.equal(env.sent("toggle_settings").length, 1, "Esc 关设置页面");
    assert.equal(env.settingsPage(), null);
    assert.deepEqual(env.saved.map((s) => s.split.minWidth), expected === null ? [] : [expected], typed);
  }
});

test("审查 PR #22 #4：宽度框输入 1500 还没提交时，无关回执（标记统计、别处的保存）不刷回去；Esc 关设置页面后落盘 1500", async () => {
  const counts = heldSummaries();
  const env = await bootFeatures({ summary: counts.summary, current: withHighlight({ retentionDays: 30 }, SPLIT_ON) });
  env.pick("保存", "7"); // 发起一笔统计，回执晚到
  await settle();
  env.go("review");
  typeInto(env.width, "1500");
  counts.held.shift().resolve([0, 0, 0]); // 统计回来：本机没存标记，直接存「保存」
  await settle();
  assert.equal(env.saved.length, 1, "别处的保存照常");
  assert.equal(env.width.value, "1500", "正在输入的宽度不被回执刷回 1280");
  await env.pressEscape(env.width);
  assert.equal(env.settingsPage(), null);
  assert.equal(env.saved.at(-1).split.minWidth, 1500, "Esc 关掉时存下输入的值");
  assert.equal(env.saved.at(-1).highlight.retentionDays, 7);
});

test("宽度框提交后不再算草稿：不合法的值提交后退回原值，之后的回执照常画", async () => {
  const env = await bootFeatures({ current: SPLIT_ON });
  env.go("review");
  typeInto(env.width, "12");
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

test("第一份回执回来前连改左栏宽度和窗口多宽时分栏：按操作顺序串行保存，最终控件、保存的整份都两项俱在", async () => {
  const rust = heldSaves();
  const env = await bootFeatures({ save: rust.save, current: SPLIT_ON });
  env.go("review");
  env.ratio.value = "65";
  env.ratio.dispatch("change");
  typeInto(env.width, "1700");
  env.width.dispatch("change");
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

test("第一份回执回来前把保存改成不保存再换颜色：两项都保存，后一次不会把保存悄悄打开", async () => {
  const rust = heldSaves();
  const env = await bootFeatures({ save: rust.save });
  env.pick("保存", "off");
  env.wells[0].click();
  env.chips[7].click();
  await settle();
  assert.equal(env.checkedOf("保存"), "off");
  assert.equal(swatch(env.wells[0]), "#e3e5ea");
  await rust.releaseNext();
  await rust.releaseNext();
  const last = env.saved.at(-1).highlight;
  assert.equal(last.remember, false);
  assert.equal(last.colors[0], "#e3e5ea");
  assert.equal(env.checkedOf("保存"), "off");
  assert.equal(swatch(env.wells[0]), "#e3e5ea");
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

test("Rust 拒绝保存：控件退回保存前的值，原因写在改动那一处旁边（划词页 / 解析页 / 某一行快捷键 / 快捷键页顶上）；不是文字的错误说「设置保存失败，请重试」", async () => {
  const env = await bootFeatures({ save: () => Promise.reject("设置没有保存：磁盘满了") });
  changeTo(env.markOn, false);
  await settle();
  assert.equal(env.markOn.checked, true);
  const note = env.note("mark");
  assert.deepEqual([note.kind, note.text], ["error", "设置没有保存：磁盘满了"]);
  assert.match(note.line.className, /fenbi-note-error/);

  env.go("review");
  env.pick("解析展开方式", "expand");
  await settle();
  assert.equal(env.checkedOf("解析展开方式"), "site");
  assert.equal(env.note("review").text, "设置没有保存：磁盘满了");

  env.go("keys");
  env.record("draft", { code: "KeyX", key: "x" });
  await settle();
  assert.equal(env.cap("draft").textContent, "D");
  assert.equal(env.keyNote("draft").text, "设置没有保存：磁盘满了");
  changeTo(env.questionOn, false);
  await settle();
  assert.equal(env.questionOn.checked, true);
  assert.equal(env.note("keys").text, "设置没有保存：磁盘满了");

  const generic = await bootFeatures({ save: () => Promise.reject(new Error("内部错误")) });
  changeTo(generic.review, false);
  await settle();
  assert.equal(generic.note("mark").text, "设置保存失败，请重试");
});

test("被拒的那一处下次存成功就撤掉报错", async () => {
  let fail = true;
  const env = await bootFeatures({ save: (settings) => (fail ? Promise.reject("磁盘满了") : Promise.resolve(clone(settings))) });
  changeTo(env.markOn, false);
  await settle();
  assert.equal(env.note("mark").kind, "error");
  fail = false;
  changeTo(env.markOn, false);
  await settle();
  assert.equal(env.note("mark"), null);
  assert.equal(env.markOn.checked, false);
});

test("关掉设置页面再打开（第一份保存的回执还没回来）：重开后显示的就是队列里最新的意图，接着改不会被旧队列盖掉；最终界面、磁盘、推给页面的一致", async () => {
  // Rust 那边：磁盘上的设置、每存下一份就推给粉笔页面一次
  let disk = clone(SPLIT_ON);
  const pushed = [];
  const held = [];
  const env = await bootFeatures({
    current: () => disk,
    save: (settings) =>
      new Promise((resolve) =>
        held.push(() => {
          disk = clone(settings);
          pushed.push(clone(settings));
          resolve(clone(settings));
        })
      ),
  });
  env.go("review");
  env.ratio.value = "65";
  env.ratio.dispatch("change");
  typeInto(env.width, "1700");
  env.width.dispatch("change");
  await settle();
  assert.equal(held.length, 1, "第一份保存还在路上");

  await env.toggleFromSite();
  assert.equal(env.settingsPage(), null, "前提：设置页面关掉了");
  await env.toggleFromSite();
  assert.equal(env.ratio.value, "65", "重开后显示队列里最新的意图，不是磁盘上还没更新的那份");
  assert.equal(env.width.value, "1700");
  assert.equal(env.checkedOf("保存"), "0");

  env.go("mark");
  env.pick("保存", "off");
  await settle();
  while (held.length) {
    held.shift()();
    await settle();
  }
  const expected = [false, 65, 1700];
  const pick = (s) => [s.highlight.remember, s.split.leftPercent, s.split.minWidth];
  const shown = () => [env.checkedOf("保存") !== "off", Number(env.ratio.value), Number(env.width.value)];
  assert.deepEqual(pick(disk), expected, "磁盘上三项俱在");
  assert.deepEqual(pick(pushed.at(-1)), expected, "最后推给粉笔页面的也是这份");
  assert.deepEqual(shown(), expected, "界面一致");

  // 再关掉重开：照样是这份
  await env.toggleFromSite();
  await env.toggleFromSite();
  assert.deepEqual(shown(), expected);
});

/* ── 去掉的开关 ─────────────────────────────────────── */

test("没有「屏蔽浏览器自带按键」开关（一直屏蔽，docs/adr/0007）：设置页面里没有这句话，核对全部开关，存下的设置也不带这一项", async () => {
  const env = await bootFeatures();
  const words = descendants(env.settingsPage()).flatMap((node) => [node.ownText, node.getAttribute("aria-label"), node.getAttribute("title")]).filter(Boolean);
  assert.ok(words.every((text) => !/屏蔽|浏览器自带/.test(text)), words.find((text) => /屏蔽|浏览器自带/.test(text)));
  const byId = (id) => descendants(env.document.documentElement).find((node) => node.getAttribute("id") === id);
  const switchNames = env.all(".fenbi-switch").map((input) => input.getAttribute("aria-label") ?? byId(input.getAttribute("aria-labelledby")).textContent);
  assert.deepEqual(switchNames, ["划词标记", "在解析页显示", "左右分栏", "做题时隐藏快捷键提示", "做题快捷键"]);
  changeTo(env.review, false);
  await settle();
  assert.ok(!("blockBrowserKeys" in env.saved.at(-1).shortcuts));
  // ADR 0009：「标出当前题」开关和颜色去掉了，存下的设置也不带
  assert.ok(!("currentBox" in env.saved.at(-1).shortcuts) && !("currentColor" in env.saved.at(-1).shortcuts));
});

test("做题时隐藏快捷键提示单独放在快捷键页顶上：在搜索框上面、不在快捷键表里，做题快捷键关着时照样能拨；可以单独设置、保存；搜索和按键查找都不藏它", async () => {
  const env = await bootFeatures({ current: withShortcuts({ question: false }) });
  env.go("keys");
  const row = env.rowOf("做题时隐藏快捷键提示");
  const input = env.all(".fenbi-quiet-hints")[0];
  assert.ok(row.contains(input));
  const card = row.parentNode;
  const page = card.parentNode;
  assert.ok(/fenbi-card/.test(card.className), "自己一张卡片");
  same(page.children[page.children.indexOf(env.one(page, ".fenbi-page-head")) + 1], card, "页标题下面第一块");
  assert.ok(page.children.indexOf(card) < page.children.indexOf(env.one(page, ".fenbi-kb-tools")), "在搜索框上面");
  assert.equal(row.closest(".fenbi-kb-sec"), null, "不在快捷键表里");
  assert.ok(input.checked && !greyedOut(input));
  typeInto(env.query, "提示");
  assert.ok(!hidden(row), "搜索不藏它");
  assert.deepEqual(env.visibleKeyRows(), []);
  typeInto(env.query, "");
  changeTo(input, false);
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.hidePracticeKeyHints, false);
  assert.equal(env.saved.at(-1).shortcuts.question, false);
  await env.toggleFromSite();
  await env.toggleFromSite();
  assert.equal(env.all(".fenbi-quiet-hints")[0].checked, false);
  env.lookup.click();
  press(env, { code: "KeyE", key: "e" });
  assert.deepEqual(env.visibleKeyRows(), ["展开 / 收起解析"]);
  assert.ok(!hidden(env.rowOf("做题时隐藏快捷键提示")), "按键查找也不藏它");
});
