/* 浏览器自带按键的兜底屏蔽（WP-126，shortcuts.js 的 nativeBlocked / guardNative）：
   粉笔页面（真实 init.js，做题页另跑 highlight.js）和工具栏 / 设置页面（真实 toolbar.js + feature-settings.js）。
   断言按键有没有被 preventDefault（拦下就不会交给 WebKit 去后退、刷新、弹打印框）、快捷键动作有没有照常执行。
   WebKit 真的会不会后退 / 弹窗只能在真实应用里核对。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boot, bootToolbar, DEFAULT_SETTINGS, press } from "../support/boot.mjs";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const clone = (value) => structuredClone(value);
const SEARCH = "/spa/tiku/guide/question/search";
const PRACTICE_URL = "https://spa.fenbi.com/ti/exam/exercise/1_3e_2k95rs8?routecs=syzc";
const OFF = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, blockBrowserKeys: false } };

function withKeys(changes, base = DEFAULT_SETTINGS) {
  const keys = clone(base.shortcuts.keys);
  for (const [id, value] of Object.entries(changes)) keys[id] = typeof value === "string" ? { mac: value, win: value } : value;
  return { ...base, shortcuts: { ...base.shortcuts, keys } };
}

const k = (code, mods = {}) => ({ code, key: code, ...mods });
const name = (key) => ["ctrlKey", "altKey", "shiftKey", "metaKey"].filter((m) => key[m]).map((m) => m.replace("Key", "")).concat(key.code).join("+");

/* 第 1 组：防误离页。编辑键（打字时放行）和强制刷新（打字时也拦）。 */
const EDIT_MAC = [k("Backspace"), k("Backspace", { shiftKey: true }), k("Backspace", { altKey: true }), k("Backspace", { metaKey: true }),
  k("ArrowLeft", { metaKey: true }), k("ArrowRight", { metaKey: true }), k("ArrowLeft", { metaKey: true, shiftKey: true }),
  k("ArrowLeft", { altKey: true }), k("ArrowRight", { altKey: true })];
const EDIT_WIN = [k("Backspace"), k("Backspace", { shiftKey: true }), k("Backspace", { ctrlKey: true })];
const RELOAD_MAC = [k("F5"), k("F5", { ctrlKey: true }), k("F5", { shiftKey: true }), k("KeyR", { metaKey: true, shiftKey: true })];
const RELOAD_WIN = [k("F5"), k("F5", { ctrlKey: true }), k("F5", { shiftKey: true }), k("KeyR", { ctrlKey: true, shiftKey: true })];
/* 第 2 组：防浏览器弹窗。 */
const POPUP_MAC = [k("KeyP", { metaKey: true }), k("KeyS", { metaKey: true }), k("KeyO", { metaKey: true }), k("F7")];
const POPUP_WIN = [k("KeyP", { ctrlKey: true }), k("KeyS", { ctrlKey: true }), k("KeyO", { ctrlKey: true }), k("KeyU", { ctrlKey: true }), k("F7")];
/* 绝不误伤：页内查找、缩放、空格翻页、剪贴板、撤销重做。 */
const KEEP_MAC = [k("KeyF", { metaKey: true }), k("Equal", { metaKey: true }), k("Minus", { metaKey: true }), k("Digit0", { metaKey: true }),
  k("Space"), k("KeyC", { metaKey: true }), k("KeyV", { metaKey: true }), k("KeyX", { metaKey: true }), k("KeyA", { metaKey: true }),
  k("KeyZ", { metaKey: true }), k("KeyZ", { metaKey: true, shiftKey: true }), k("Delete"), k("ArrowLeft"), k("ArrowRight")];
const KEEP_WIN = [k("KeyF", { ctrlKey: true }), k("Equal", { ctrlKey: true }), k("Minus", { ctrlKey: true }), k("Digit0", { ctrlKey: true }),
  k("Space"), k("KeyC", { ctrlKey: true }), k("KeyV", { ctrlKey: true }), k("KeyX", { ctrlKey: true }), k("KeyA", { ctrlKey: true }),
  k("KeyZ", { ctrlKey: true }), k("KeyY", { ctrlKey: true }), k("KeyZ", { ctrlKey: true, shiftKey: true }), k("Delete"), k("ArrowLeft"),
  k("ArrowLeft", { ctrlKey: true })];

const PLATFORMS = [
  { platform: "MacIntel", edit: EDIT_MAC, always: [...RELOAD_MAC, ...POPUP_MAC], keep: KEEP_MAC },
  { platform: "Win32", edit: EDIT_WIN, always: [...RELOAD_WIN, ...POPUP_WIN], keep: KEEP_WIN },
];

/** 粉笔页面：文档提交后 Rust 推一次当前设置。停在站内搜索页、前面有一条历史（误后退就能看出来）。 */
async function bootSite({ platform = "MacIntel", settings = DEFAULT_SETTINGS } = {}) {
  const env = await boot({ platform, settings });
  env.applySettings(settings);
  env.history.pushState({}, "", `${SEARCH}?q=x`);
  return env;
}

function stayed(env, label) {
  assert.deepEqual(env.navigations, [], label);
  assert.deepEqual(env.reloads, [], label);
  assert.equal(env.location.pathname, SEARCH, label);
}

/** 做题页：和生产一样，真实 init.js（兜底）之后再跑题目快捷键脚本 question-actions.js。 */
async function bootPractice(settings) {
  const env = await boot({ url: PRACTICE_URL, html: "", platform: "MacIntel", settings });
  env.evalScript(readFileSync(new URL("../../src-tauri/question-actions.js", import.meta.url), "utf8"));
  env.applySettings(settings);
  await env.tick();
  return env;
}

function stayedOnPractice(env, label) {
  assert.deepEqual(env.navigations, [], label);
  assert.deepEqual(env.reloads, [], label);
  assert.equal(env.location.href, PRACTICE_URL, label);
}

function field(env, kind) {
  if (kind === "contenteditable") {
    const rich = env.element("div");
    rich.isContentEditable = true;
    return rich;
  }
  const node = env.element(kind === "textarea" ? "textarea" : "input");
  if (kind !== "textarea") node.type = kind;
  return node;
}

/* ── 粉笔页面 ─────────────────────────────────────────── */

test("没在打字时：第 1 组（Backspace、⇧⌫、⌘← / ⌘→、F5 / Ctrl+F5 / ⌘⇧R）和第 2 组（打印、保存网页、打开文件、查看源码、F7）都拦下，页面不动", async () => {
  for (const { platform, edit, always } of PLATFORMS) {
    const env = await bootSite({ platform });
    for (const key of [...edit, ...always]) {
      assert.equal(press(env, key).defaultPrevented, true, `${platform} ${name(key)}`);
    }
    stayed(env, platform);
  }
});

test("焦点在单选框 / 复选框（选了答案之后）上不算打字：Backspace 照样拦", async () => {
  for (const type of ["radio", "checkbox"]) {
    const env = await bootSite();
    const option = field(env, type);
    env.focus(option);
    assert.equal(press(env, { ...k("Backspace"), target: option }).defaultPrevented, true, type);
  }
});

test("打字时（输入框、搜索框、笔记框、可编辑区域）：删字、跳行首尾、按词移动照常交给输入框；强制刷新和弹窗键照样拦", async () => {
  for (const { platform, edit, always } of PLATFORMS) {
    for (const kind of ["text", "search", "textarea", "contenteditable"]) {
      const env = await bootSite({ platform });
      const box = field(env, kind);
      env.focus(box);
      for (const key of edit) {
        assert.equal(press(env, { ...key, target: box }).defaultPrevented, false, `${platform} ${kind} ${name(key)}`);
      }
      for (const key of always) {
        assert.equal(press(env, { ...key, target: box }).defaultPrevented, true, `${platform} ${kind} ${name(key)}`);
      }
      stayed(env, `${platform} ${kind}`);
    }
  }
});

test("⌘F、缩放、空格翻页、剪贴板、撤销重做、Delete 和方向键：打不打字都不拦", async () => {
  for (const { platform, keep } of PLATFORMS) {
    const env = await bootSite({ platform });
    const box = field(env, "text");
    for (const key of keep) {
      assert.equal(press(env, key).defaultPrevented, false, `${platform} ${name(key)}`);
      env.focus(box);
      assert.equal(press(env, { ...key, target: box }).defaultPrevented, false, `${platform} 打字时 ${name(key)}`);
      env.focus(env.document.body);
    }
    stayed(env, platform);
  }
});

test("Windows / Linux 的 Alt+← / Alt+→：默认绑着返回 / 前进照常执行；设成未设置后兜底拦下（打字时也拦），不交给 WebView 去后退", async () => {
  const env = await bootSite({ platform: "Win32" });
  assert.equal(press(env, k("ArrowLeft", { altKey: true })).defaultPrevented, true);
  assert.notEqual(env.location.search, "?q=x", "用户绑定的返回照常执行");

  const unbound = await bootSite({ platform: "Win32", settings: withKeys({ back: { mac: "Meta+BracketLeft", win: "" }, forward: { mac: "Meta+BracketRight", win: "" } }) });
  for (const code of ["ArrowLeft", "ArrowRight"]) {
    assert.equal(press(unbound, k(code, { altKey: true })).defaultPrevented, true, code);
    const box = field(unbound, "text");
    unbound.focus(box);
    assert.equal(press(unbound, { ...k(code, { altKey: true }), target: box }).defaultPrevented, true, `打字时 ${code}`);
    unbound.focus(unbound.document.body);
  }
  stayed(unbound, "未绑定时不导航");
});

test("用户把被屏蔽的键绑成快捷键：先执行用户的动作（F5 刷新、裸 Backspace 返回）；绑成裸键的打字时照常删字", async () => {
  const f5 = await bootSite({ settings: withKeys({ reload: "F5" }) });
  assert.equal(press(f5, k("F5")).defaultPrevented, true);
  assert.equal(f5.reloads.length, 1, "用户绑的刷新照常执行");

  const env = await bootSite({ settings: withKeys({ back: "Backspace" }) });
  const box = field(env, "text");
  env.focus(box);
  assert.equal(press(env, { ...k("Backspace"), target: box }).defaultPrevented, false, "打字时照常删字");
  assert.equal(env.location.search, "?q=x");
  env.focus(env.document.body);
  assert.equal(press(env, k("Backspace")).defaultPrevented, true);
  assert.notEqual(env.location.search, "?q=x", "没在打字时执行用户绑的返回");
});

test("做题页：本题没有标记或鼠标不在题上时，清本题键 ⇧⌫ 也拦下，不穿透给 WebKit 前进；在笔记框里打字时 ⇧⌫ 照常删字", async () => {
  const env = await boot({ url: PRACTICE_URL, html: "", platform: "MacIntel" });
  env.evalScript(readFileSync(new URL("../../src-tauri/highlight.js", import.meta.url), "utf8"));
  env.applySettings(DEFAULT_SETTINGS);
  await env.tick();
  const question = env.element("app-ti", "question-multiple");
  env.textNode(env.element("p", "", question));
  const shiftBackspace = k("Backspace", { shiftKey: true });

  assert.equal(press(env, shiftBackspace).defaultPrevented, true, "鼠标不在题上");
  env.hover(20, 15, question);
  assert.equal(press(env, shiftBackspace).defaultPrevented, true, "本题没有标记");
  const note = field(env, "textarea");
  env.focus(note);
  assert.equal(press(env, { ...shiftBackspace, target: note }).defaultPrevented, false, "打字时删字");
  assert.deepEqual(env.navigations, []);
  assert.deepEqual(env.reloads, []);
});

test("用户把「关闭草稿、大图与弹窗」改绑到被屏蔽的键（F7 / Backspace）：兜底照拦，绑定照常执行；站点自己处理过的仍不重复关", async () => {
  for (const key of ["F7", "Backspace"]) {
    const env = await bootPractice(withKeys({ closeLayer: key }));
    const close = env.element("div", "close", env.element("div", "image-preview-operations", env.element("app-image-preview")));
    assert.equal(press(env, k(key)).defaultPrevented, true, `${key} 不交给 WebKit`);
    assert.equal(close.clicks, 1, `${key}：兜底的 preventDefault 不能让 window 冒泡阶段的关弹层跳过`);
    env.remove(close.parentNode.parentNode);
    assert.equal(press(env, k(key)).defaultPrevented, true, `${key}：没有弹层时照样拦`);
    stayedOnPractice(env, key);
  }

  // 站点在 document 冒泡阶段自己处理了（preventDefault，例如放大图的 Esc）：不重复关，兜底拦过的键也一样。
  for (const key of ["Escape", "F7"]) {
    const env = await bootPractice(withKeys({ closeLayer: key }));
    const close = env.element("div", "close", env.element("div", "image-preview-operations", env.element("app-image-preview")));
    env.document.addEventListener("keydown", (e) => { if (e.code === key) e.preventDefault(); });
    assert.equal(press(env, k(key)).defaultPrevented, true, key);
    assert.equal(close.clicks, 0, `${key}：站点处理过的不重复关`);
  }
});

test("兜底之后的按键处理器都经 handled(e) 判断「别人处理过没有」，不直接看 defaultPrevented（否则兜底会让用户绑定失效）", () => {
  const root = new URL("../../src-tauri/", import.meta.url);
  const files = ["init.js", "highlight.js", "question-actions.js", "page-settings.js", "toolbar/toolbar.js", "toolbar/feature-settings.js"];
  for (const file of files) {
    const source = readFileSync(new URL(file, root), "utf8");
    assert.doesNotMatch(source, /\.defaultPrevented\b/, `${file}：按键处理器里改用 window.__fenbiKeys.handled(e)，它不把浏览器自带按键兜底（guardNative）的 preventDefault 算作「已处理」`);
  }
});

test("设置里关掉「屏蔽浏览器自带按键」：全部放行，推来新设置立即生效；用户绑的快捷键不受影响", async () => {
  for (const { platform, edit, always } of PLATFORMS) {
    const env = await bootSite({ platform, settings: OFF });
    for (const key of [...edit, ...always]) {
      assert.equal(press(env, key).defaultPrevented, false, `${platform} ${name(key)}`);
    }
    env.applySettings(DEFAULT_SETTINGS);
    assert.equal(press(env, k("Backspace")).defaultPrevented, true, `${platform} 打开后立即拦`);
    env.applySettings(OFF);
    assert.equal(press(env, k("Backspace")).defaultPrevented, false, `${platform} 关掉后立即放行`);
  }
  const bound = await bootSite({ settings: withKeys({ reload: "F5" }, OFF) });
  assert.equal(press(bound, k("F5")).defaultPrevented, true);
  assert.equal(bound.reloads.length, 1);
});

test("页面脚本造的键盘事件（isTrusted 为 false）不拦：浏览器本来就不会拿它后退、刷新", async () => {
  const env = await bootSite();
  for (const key of [k("Backspace"), k("KeyP", { metaKey: true }), k("F5")]) {
    assert.equal(press(env, { ...key, isTrusted: false }).defaultPrevented, false, name(key));
  }
});

/* ── 工具栏 / 设置页面 ─────────────────────────────────── */

async function bootSettings({ platform = "MacIntel", current = DEFAULT_SETTINGS } = {}) {
  const saved = [];
  const env = await bootToolbar({
    platform,
    invoke(command, args) {
      if (command === "toolbar_state") return Promise.resolve([1, false, false, true]);
      if (command === "settings_info") return Promise.resolve(["0.2.0", null]);
      if (command === "feature_settings") return Promise.resolve([clone(current), clone(DEFAULT_SETTINGS)]);
      if (command === "save_feature_settings") {
        saved.push(clone(args.settings));
        return Promise.resolve(clone(args.settings));
      }
      if (command === "marks_summary") return Promise.resolve([0, 0, 0]);
      return Promise.resolve(null);
    },
  });
  await settle();
  const all = (selector) => env.document.querySelectorAll(selector);
  const rowOf = (text) => all(".fenbi-setting").find((line) => line.children[0].children[0].textContent === text) ?? null;
  return Object.assign(env, {
    saved,
    rowOf,
    key: (id) => all(".fenbi-key").find((node) => node.getAttribute("data-fenbi-key") === id),
    switchOf: (text) => all(".fenbi-switch").find((node) => rowOf(text).contains(node)),
  });
}

test("工具栏 / 设置页面也用同一份规则：没在打字时 Backspace、打印、强制刷新拦下；设置页面的数字框里删字照常", async () => {
  for (const { platform, edit, always, keep } of PLATFORMS) {
    const env = await bootSettings({ platform });
    assert.ok(env.settingsPage(), "设置页面开着");
    for (const key of [...edit, ...always]) assert.equal(press(env, key).defaultPrevented, true, `${platform} ${name(key)}`);
    for (const key of keep) assert.equal(press(env, key).defaultPrevented, false, `${platform} ${name(key)}`);
    const width = env.document.querySelectorAll(".fenbi-number")[0];
    env.focus(width);
    assert.equal(press(env, { ...k("Backspace"), target: width }).defaultPrevented, false, `${platform} 数字框里删字`);
  }
});

test("快捷键录入框不受兜底影响：录入时裸按 Backspace 设为未设置，F5、F7、Alt+← 这些被屏蔽的键也能录成自定义键", async () => {
  const env = await bootSettings();
  env.key("back").click();
  assert.equal(press(env, k("Backspace")).defaultPrevented, true);
  await settle();
  assert.deepEqual(env.saved.at(-1).shortcuts.keys.back, { mac: "", win: "Alt+ArrowLeft" });

  for (const [id, key, stored] of [["reload", k("F5"), "F5"], ["catalog", k("F7"), "F7"], ["forward", k("ArrowLeft", { altKey: true }), "Alt+ArrowLeft"]]) {
    env.key(id).click();
    press(env, key);
    await settle();
    assert.equal(env.saved.at(-1).shortcuts.keys[id].mac, stored, id);
  }
  assert.equal(env.key("reload").textContent, "F5");
});

test("设置页面「工具栏快捷键」一组里有「屏蔽浏览器自带按键」开关，默认开；关掉存进设置，工具栏 WebView 立即放行", async () => {
  const env = await bootSettings();
  const toggle = env.switchOf("屏蔽浏览器自带按键");
  assert.ok(toggle);
  assert.equal(toggle.checked, true);
  const card = env.document.querySelectorAll(".fenbi-settings-group").find((h) => h.textContent === "工具栏快捷键").parentNode.children[1];
  assert.ok(card.contains(toggle));

  toggle.checked = false;
  toggle.dispatch("change");
  await settle();
  assert.equal(env.saved.at(-1).shortcuts.blockBrowserKeys, false);
  assert.equal(press(env, k("Backspace")).defaultPrevented, false);

  const off = await bootSettings({ current: OFF });
  assert.equal(off.switchOf("屏蔽浏览器自带按键").checked, false, "存过的关读回来还是关");
});
