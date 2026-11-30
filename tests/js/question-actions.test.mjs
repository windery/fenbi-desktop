/* 题目快捷键、Esc 关弹层、答案展开方式（question-actions.js）：执行真实脚本，断言点了哪个站点按钮、按键拦没拦。
   页面结构照站点当日脚本里的组件模板（app-ti 的 .title-right 一排 li.tool、app-result-common 的 .toggle-btn、
   app-solution-note 的笔记框、app-image-preview / app-draft 的关闭按钮）；真实页面上的样子需要登录后核对。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, DEFAULT_SETTINGS, fixture, press } from "../support/boot.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EXERCISE = "https://spa.fenbi.com/ti/exam/exercise/1_3e_2k95rs8";
const SOLUTION = "https://spa.fenbi.com/ti/exam/solution/1_3e_2k95rs8";

const S = { code: "KeyS", key: "s" };
const D = { code: "KeyD", key: "d" };
const M = { code: "KeyM", key: "m" };
const N = { code: "KeyN", key: "n" };
const E = { code: "KeyE", key: "e" };
const J = { code: "KeyJ", key: "j" };
const K = { code: "KeyK", key: "k" };
const A = { code: "KeyA", key: "a" };
const ESC = { code: "Escape", key: "Escape" };

function withShortcuts(changes, keys = {}) {
  const all = structuredClone(DEFAULT_SETTINGS.shortcuts.keys);
  for (const [id, key] of Object.entries(keys)) all[id] = { mac: key, win: key };
  return { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...changes, keys: all } };
}
const withExpand = (expand) => ({ ...DEFAULT_SETTINGS, solution: { expand } });

/** 跑 question-actions.js 的页面；默认已经收到 Rust 推来的设置。 */
async function bootPage({ url = EXERCISE, settings = DEFAULT_SETTINGS, pushed = true, platform } = {}) {
  const env = await boot({ url, html: "", questionActions: true, settings, platform, invoke: () => Promise.resolve(null) });
  env.window.innerHeight = 800;
  if (pushed) env.applySettings(settings);
  return env;
}

/** 一道题：标题右边一排工具（默认 标记 / 草稿 / 收藏），解析页再带解析（折叠箭头、笔记框）。 */
function question(env, { tools = ["mark", "draft", "collect"], solution = null, note = false } = {}) {
  const ti = env.element("app-ti");
  const container = env.element("div", "ti-container", ti);
  const right = env.element("ul", "title-right", env.element("div", "title", container));
  const buttons = {};
  for (const tool of tools) buttons[tool] = env.element("li", `${tool} tool`, right);
  const content = env.element("div", "ti-content", container);
  const text = env.element("p", "", content);
  if (solution) {
    const box = env.element("div", "result-common-container", env.element("app-result-common", "", content));
    buttons.toggle = env.element("div", solution === "collapsed" ? "toggle-btn toggle-btn-active" : "toggle-btn", box);
    // 站点的替身：点一下在折叠 / 展开之间切换
    buttons.toggle.onClick = (el) => {
      el.className = /toggle-btn-active/.test(el.className) ? "toggle-btn" : "toggle-btn toggle-btn-active";
    };
    if (note) buttons.note = env.element("textarea", "solution-note-editor", env.element("app-solution-note", "", box));
  }
  return { ti, text, buttons };
}

/** 用户把鼠标挪到 (x, y)、下面是 target：真挪鼠标时坐标一路在变，至少两次 mousemove。
 *  只发一次（或原地再发）的是网页内核在滚动、切到前台时补发的，question-actions.js 不当成用户指了题。 */
function point(env, x, y, target) {
  env.hover(x - 1, y, target);
  env.hover(x, y, target);
}

const collapsed = (button) => /toggle-btn-active/.test(button.className);

/* ── 题目快捷键 ─────────────────────────────────────────── */

test("收藏 S / 草稿 D / 粉笔的标记 M：点鼠标指着的那道题自己的按钮，别的题不动；点了才拦", async () => {
  const env = await bootPage();
  const first = question(env);
  const second = question(env);
  point(env, 300, 300, second.text);
  for (const [key, tool] of [[S, "collect"], [D, "draft"], [M, "mark"]]) {
    const event = press(env, key);
    assert.equal(event.defaultPrevented, true, tool);
    assert.equal(second.buttons[tool].clicks, 1, tool);
    assert.equal(first.buttons[tool].clicks, 0, `${tool}：别的题不动`);
  }
  point(env, 300, 40, first.buttons.collect);
  press(env, S);
  assert.equal(first.buttons.collect.clicks, 1, "指着题号那一行（工具栏、吸顶的标题）也算这道题");
  assert.deepEqual(env.calls, ["collected", "flagged", "collected"].map((kind) => ({
    command: "page_hint", args: { kind, value: 0 },
  })));
  assert.deepEqual(env.network, [], "不联网");
});

test("鼠标不在任何一道题上、这道题上没有那个按钮、鼠标已经离开内容区：不点、不拦", async () => {
  const env = await bootPage();
  const q = question(env, { tools: ["draft", "collect"] });
  assert.equal(press(env, S).defaultPrevented, false, "还没动过鼠标");
  point(env, 10, 10, env.document.body);
  assert.equal(press(env, M).defaultPrevented, false);
  point(env, 300, 300, q.text);
  assert.equal(press(env, M).defaultPrevented, false, "没开「标记」的练习没有这个按钮");
  assert.equal(press(env, N).defaultPrevented, false, "做题页没有笔记框");
  for (const leave of ["mouseout", "blur"]) {
    point(env, 300, 300, q.text);
    if (leave === "mouseout") env.leave();
    else env.blur();
    assert.equal(press(env, S).defaultPrevented, false, leave);
  }
  assert.equal(q.buttons.collect.clicks, 0);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), Array(4).fill("hoverQuestion"));
});

/* ── 鼠标没指着题时：草稿 / 解析 / 笔记作用在正在读的那道题（WP-165，设置 shortcuts.followReading，默认开） ── */

/** 解析页三道题：第 1 道只剩一条边露在顶栏（72）下面，第 2 道是正在读的，第 3 道在下面。 */
function readingPage(env) {
  const qs = [0, 1, 2].map(() => question(env, { solution: "expanded", note: true }));
  qs[0].ti.rect = { top: -600, bottom: 100 };
  qs[1].ti.rect = { top: 110, bottom: 700 };
  qs[2].ti.rect = { top: 720, bottom: 1300 };
  for (const q of qs) q.buttons.toggle.rect = { top: q.ti.rect.bottom - 40, bottom: q.ti.rect.bottom - 20 };
  return qs;
}

test("WP-165 E / D / N：鼠标在窗口外或留白处时，作用在正在读的那道题；只剩一条边露着的上一道、下面那道都不动", async () => {
  for (const position of ["窗口外", "留白处", "还没动过鼠标"]) {
    const env = await bootPage({ url: SOLUTION });
    const qs = readingPage(env);
    if (position !== "还没动过鼠标") {
      point(env, 100, 200, qs[1].text);
      if (position === "窗口外") env.leave();
      else point(env, 8, 100, env.document.body);
    }
    assert.equal(press(env, E).defaultPrevented, true, position);
    assert.equal(collapsed(qs[1].buttons.toggle), true, `${position}：折起正在读的题的解析`);
    assert.equal(press(env, D).defaultPrevented, true, position);
    assert.equal(qs[1].buttons.draft.clicks, 1, position);
    env.focus(env.document.body);
    assert.equal(press(env, N).defaultPrevented, true, position);
    env.advance(200);
    assert.equal(qs[1].buttons.note.clicks, 1, position);
    assert.equal(env.document.activeElement, qs[1].buttons.note, position);
    for (const other of [qs[0], qs[2]]) {
      assert.equal(other.buttons.toggle.clicks, 0, position);
      assert.equal(other.buttons.draft.clicks, 0, position);
      assert.equal(other.buttons.note.clicks, 0, position);
    }
    assert.deepEqual(env.calls, [], `${position}：箭头在视口里看得见变化，不另外提示`);
  }
});

test("WP-165 收藏 S、标记本题 M 会改账号数据：鼠标没指着题时照旧不点、提示指向题目", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  point(env, 8, 100, env.document.body);
  assert.equal(press(env, S).defaultPrevented, false);
  assert.equal(press(env, M).defaultPrevented, false);
  assert.equal(qs[1].buttons.collect.clicks, 0);
  assert.equal(qs[1].buttons.mark.clicks, 0);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), ["hoverQuestion", "hoverQuestion"]);
});

test("WP-165 鼠标指着题时仍然作用在指着的那道，不看阅读位置", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  point(env, 300, 750, qs[2].text);
  press(env, E);
  press(env, D);
  assert.equal(collapsed(qs[2].buttons.toggle), true);
  assert.equal(qs[2].buttons.draft.clicks, 1);
  assert.equal(qs[1].buttons.toggle.clicks + qs[1].buttons.draft.clicks, 0);
});

test("WP-165 正在读的题：顶上那道露出至少一半（长题按半屏）才算；刚按 J 还在滚过去时是滚向的那道", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = [0, 1, 2].map(() => question(env, { solution: "expanded" }));
  // 第 1 道很长、开头滚过去了，但还占着上半屏以上：就是它
  qs[0].ti.rect = { top: -900, bottom: 600 };
  qs[1].ti.rect = { top: 620, bottom: 900 };
  qs[2].ti.rect = { top: 920, bottom: 1200 };
  press(env, D);
  assert.equal(qs[0].buttons.draft.clicks, 1, "长题露出超过半屏");
  const wheel = () => env.window.dispatch("wheel", { isTrusted: true }); // 用户自己滚了一下
  // 短题开头被顶栏挡住一点，还露着大半：还是它
  wheel();
  qs[0].ti.rect = { top: 40, bottom: 240 };
  qs[1].ti.rect = { top: 260, bottom: 600 };
  press(env, D);
  assert.equal(qs[0].buttons.draft.clicks, 2, "短题露着大半");
  // 露出不到一半：算下一道
  wheel();
  qs[0].ti.rect = { top: -60, bottom: 120 };
  press(env, D);
  assert.equal(qs[1].buttons.draft.clicks, 1, "上一道只剩一小截");
  // 按 J 往第 3 道滚，平滑滚动还没到位就按 D：作用在第 3 道
  wheel();
  qs[0].ti.rect = { top: -900, bottom: -300 };
  qs[1].ti.rect = { top: 80, bottom: 600 };
  qs[2].ti.rect = { top: 620, bottom: 1200 };
  press(env, J);
  qs[1].ti.rect = { top: -100, bottom: 420 }; // 滚到一半
  qs[2].ti.rect = { top: 440, bottom: 1020 };
  press(env, D);
  assert.equal(qs[2].buttons.draft.clicks, 1, "跟着刚按的 J");
  assert.equal(qs[1].buttons.draft.clicks, 1);
});

test("WP-165 鼠标停着没动、页面滚过去（J、滚轮、网页内核在原地补发 mousemove）：鼠标底下换成的那道不算指着，D / E / N 按正在读的题；再真挪一下鼠标又按指着的", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  point(env, 300, 750, qs[2].text);
  env.scroll();
  env.hover(300, 750, qs[2].text); // 内核补发：坐标没变
  press(env, D);
  assert.equal(qs[1].buttons.draft.clicks, 1, "正在读的第 2 道");
  assert.equal(qs[2].buttons.draft.clicks, 0, "鼠标底下的第 3 道不动");
  press(env, S);
  assert.equal(qs[2].buttons.collect.clicks, 1, "收藏照旧认鼠标底下的题（不改范围）");
  point(env, 310, 760, qs[2].text);
  press(env, D);
  assert.equal(qs[2].buttons.draft.clicks, 1, "真挪了鼠标：按指着的");

  // 窗口切到前台时内核补发的第一次 mousemove（之前没有指针）也不算指着
  const fresh = await bootPage({ url: SOLUTION });
  const again = readingPage(fresh);
  fresh.hover(300, 750, again[2].text);
  press(fresh, E);
  assert.equal(again[1].buttons.toggle.clicks, 1);
  assert.equal(again[2].buttons.toggle.clicks, 0);
});

test("WP-165 按了再按能收回：读长题到一半按 E 收起，页面变短、正在读的位置换成下一道，再按 E 仍是这道（展开回来）；用户自己滚动或翻题后才重新算", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = [0, 1].map(() => question(env, { solution: "expanded" }));
  qs[0].ti.rect = { top: -300, bottom: 700 }; // 长题读到一半，箭头在上面滚走了
  qs[1].ti.rect = { top: 720, bottom: 1200 };
  qs[0].buttons.toggle.rect = { top: -150, bottom: -130 };
  press(env, E);
  assert.equal(collapsed(qs[0].buttons.toggle), true);
  // 收起后第 1 道只剩一截，第 2 道顶上来
  qs[0].ti.rect = { top: -300, bottom: 100 };
  qs[1].ti.rect = { top: 120, bottom: 600 };
  press(env, E);
  assert.equal(collapsed(qs[0].buttons.toggle), false, "再按收回");
  assert.equal(qs[1].buttons.toggle.clicks, 0);
  assert.deepEqual(env.calls.map(({ args }) => args), [
    { kind: "solutionToggled", value: 0 },
    { kind: "solutionToggled", value: 1 },
  ]);
  // 用户自己滚了（滚轮）：重新按位置算，换成第 2 道
  env.window.dispatch("wheel", { isTrusted: true });
  press(env, D);
  assert.equal(qs[1].buttons.draft.clicks, 1);
  assert.equal(qs[0].buttons.draft.clicks, 0);
  // 上一次那道整个滚出屏幕：也重新算
  press(env, D);
  qs[1].ti.rect = { top: -900, bottom: -100 };
  qs[0].ti.rect = { top: -1500, bottom: -1000 };
  const third = question(env, { solution: "expanded" });
  third.ti.rect = { top: 80, bottom: 600 };
  press(env, D);
  assert.equal(third.buttons.draft.clicks, 1);
});

test("WP-165 找不到正在读的题（题还没画出来、都在视口外）：不点、不拦，提示指向题目", async () => {
  const env = await bootPage({ url: SOLUTION });
  const q = question(env, { solution: "expanded", note: true });
  assert.equal(press(env, E).defaultPrevented, false, "题还没排版（没有位置）");
  q.ti.rect = { top: 900, bottom: 1400 };
  assert.equal(press(env, E).defaultPrevented, false, "在视口下面");
  q.ti.rect = { top: -900, bottom: 60 };
  assert.equal(press(env, D).defaultPrevented, false, "整个滚到顶栏后面了");
  assert.equal(q.buttons.toggle.clicks + q.buttons.draft.clicks + q.buttons.note.clicks, 0);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), Array(3).fill("hoverQuestion"));
});

test("WP-165 按正在读的题点了解析、箭头不在视口里：工具栏回一句展开还是收起；指着题时不说", async () => {
  const env = await bootPage({ url: SOLUTION });
  const q = question(env, { solution: "collapsed" });
  q.ti.rect = { top: 72, bottom: 2000 };
  q.buttons.toggle.rect = { top: 1900, bottom: 1920 };
  press(env, E);
  press(env, E);
  assert.deepEqual(env.calls.map(({ args }) => args), [
    { kind: "solutionToggled", value: 1 },
    { kind: "solutionToggled", value: 0 },
  ]);
  point(env, 300, 300, q.text);
  press(env, E);
  assert.equal(env.calls.length, 2, "指着题时照旧不说");
});

test("WP-165 设置里关掉「鼠标没指着题时，用正在读的题」：E / D / N 只提示指向题目，即使有题目可见也不点", async () => {
  const env = await bootPage({ url: SOLUTION, settings: withShortcuts({ followReading: false }) });
  const qs = readingPage(env);
  point(env, 100, 200, qs[1].text);
  env.leave();
  for (const position of ["窗口外", "留白处"]) {
    if (position === "留白处") point(env, 8, 100, env.document.body);
    for (const key of [E, D, N]) assert.equal(press(env, key).defaultPrevented, false, position);
  }
  for (const q of qs) assert.equal(q.buttons.toggle.clicks + q.buttons.draft.clicks + q.buttons.note.clicks, 0);
  assert.equal(env.document.activeElement, env.document.body);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), Array(6).fill("hoverQuestion"));
  env.applySettings(withShortcuts({ followReading: true }));
  assert.equal(press(env, D).defaultPrevented, true, "推来新设置立即生效");
  assert.equal(qs[1].buttons.draft.clicks, 1);
});

test("打字时、焦点在站点弹层里、有弹层开着、输入法组字、按住自动重复、带修饰键：题目快捷键一律不触发", async () => {
  const env = await bootPage();
  const q = question(env);
  point(env, 300, 300, q.text);
  const field = env.element("input");
  field.type = "text";
  env.focus(field);
  assert.equal(press(env, { ...S, target: field }).defaultPrevented, false, "输入框里打字");
  const note = env.element("textarea", "solution-note-editor");
  env.focus(note);
  assert.equal(press(env, { ...S, target: note }).defaultPrevented, false, "笔记框里打字");
  const dialog = env.element("div", "ask-teacher-modal");
  const inside = env.element("button", "", dialog);
  env.focus(inside);
  assert.equal(press(env, { ...S, target: inside }).defaultPrevented, false, "焦点在弹层里");
  env.focus(env.document.body);
  const preview = env.element("app-image-preview");
  env.element("div", "close", env.element("div", "image-preview-operations", preview));
  assert.equal(press(env, S).defaultPrevented, false, "放大图开着时不去点背后的题");
  env.remove(preview);
  for (const extra of [{ isComposing: true }, { repeat: true }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
    assert.equal(press(env, { ...S, ...extra }).defaultPrevented, false, JSON.stringify(extra));
  }
  assert.equal(q.buttons.collect.clicks, 0);
  assert.equal(press(env, S).defaultPrevented, true, "都撤掉之后照常");
});

test("题目快捷键总开关关着：都不拦；设置里改了键位：新键管用、旧键不拦；推来新设置立即生效", async () => {
  const env = await bootPage({ settings: withShortcuts({ question: false }) });
  const q = question(env);
  point(env, 300, 300, q.text);
  assert.equal(press(env, S).defaultPrevented, false);
  env.applySettings(withShortcuts({}, { collect: "Shift+KeyF" }));
  assert.equal(press(env, S).defaultPrevented, false);
  assert.equal(press(env, { code: "KeyF", key: "F", shiftKey: true }).defaultPrevented, true);
  assert.equal(q.buttons.collect.clicks, 1);
});

test("收到这个文档的第一次设置推送之前不处理（整页重载后不按旧设置点按钮）", async () => {
  const env = await bootPage({ pushed: false });
  const q = question(env);
  point(env, 300, 300, q.text);
  assert.equal(press(env, S).defaultPrevented, false);
  env.applySettings(DEFAULT_SETTINGS);
  assert.equal(press(env, S).defaultPrevented, true);
});

test("只在 spa.fenbi.com 上：别的粉笔页面、站外页面一个键都不拦", async () => {
  for (const url of ["https://www.fenbi.com/spa/tiku/guide/catalog", "https://example.com/ti/exam/exercise/1"]) {
    const env = await bootPage({ url });
    const q = question(env);
    point(env, 300, 300, q.text);
    assert.equal(press(env, S).defaultPrevented, false, url);
    assert.equal(q.buttons.collect.clicks, 0, url);
  }
});

test("写笔记 N（解析页）：点这道题的笔记框进入编辑、把焦点放进去；解析折叠着先展开再点", async () => {
  const env = await bootPage({ url: SOLUTION });
  const open = question(env, { solution: "expanded", note: true });
  const folded = question(env, { solution: "collapsed", note: true });
  point(env, 300, 300, open.text);
  assert.equal(press(env, N).defaultPrevented, true);
  assert.equal(open.buttons.note.clicks, 1);
  assert.equal(env.document.activeElement, open.buttons.note);

  assert.equal(press(env, { ...N, target: open.buttons.note }).defaultPrevented, false, "焦点在笔记框里时 N 是在打字");
  env.focus(env.document.body);
  point(env, 300, 600, folded.text);
  press(env, N);
  assert.equal(collapsed(folded.buttons.toggle), false, "先展开");
  assert.equal(folded.buttons.note.clicks, 0, "等展开动画");
  env.advance(200);
  assert.equal(folded.buttons.note.clicks, 1);
  assert.equal(env.document.activeElement, folded.buttons.note);
});

test("展开 / 折叠解析 E：点这道题的折叠箭头", async () => {
  const env = await bootPage({ url: SOLUTION });
  const q = question(env, { solution: "collapsed" });
  point(env, 300, 300, q.text);
  assert.equal(press(env, E).defaultPrevented, true);
  assert.equal(collapsed(q.buttons.toggle), false);
  press(env, E);
  assert.equal(collapsed(q.buttons.toggle), true);
});

test("上一题 K / 下一题 J：以视口顶上那道题为准滚过去（不看鼠标），到头了不动、不拦；顶上那道的开头滚过去了，上一题先回到它开头", async () => {
  const env = await bootPage();
  const qs = [question(env), question(env), question(env)];
  // 顶栏 72 高：第 1 题已经滚过去，第 2 题在视口顶上
  qs[0].ti.rect = { top: -500, bottom: 40 };
  qs[1].ti.rect = { top: 80, bottom: 600 };
  qs[2].ti.rect = { top: 620, bottom: 1200 };
  point(env, 300, 700, qs[2].text);
  assert.equal(press(env, J).defaultPrevented, true);
  assert.deepEqual(qs[2].ti.scrolledIntoView, { block: "start", behavior: "smooth" });
  env.advance(500);
  assert.equal(press(env, K).defaultPrevented, true);
  assert.equal(qs[0].ti.scrolledIntoView.block, "start");
  const gap = env.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions");
  assert.match(gap.textContent, /app-ti \{ scroll-margin-top: 72px; \}/, "滚过去后题号不被顶栏挡住");

  // 在第 2 题中间（开头已滚过顶栏）：上一题先回到第 2 题开头
  qs[1].ti.rect = { top: -100, bottom: 500 };
  env.advance(500);
  qs[1].ti.scrolledIntoView = undefined;
  press(env, K);
  assert.equal(qs[1].ti.scrolledIntoView.block, "start");

  // 到最后一题了：下一题不动、不拦
  qs[0].ti.rect = { top: -1500, bottom: -900 };
  qs[1].ti.rect = { top: -900, bottom: -300 };
  qs[2].ti.rect = { top: 80, bottom: 600 };
  qs[2].ti.scrolledIntoView = undefined;
  env.advance(500);
  assert.equal(press(env, J).defaultPrevented, false);
  assert.equal(qs[2].ti.scrolledIntoView, undefined);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), ["lastQuestion"]);
});

test("平滑滚动途中 J/J/K/K 连按逐题前进和后退，到首尾才提示", async () => {
  const env = await bootPage();
  const qs = Array.from({ length: 3 }, (_, i) => {
    const q = question(env);
    q.ti.rect = { top: 72 + i * 400, bottom: 472 + i * 400 };
    return q;
  });
  const steps = [];
  qs.forEach((q, i) => { q.ti.scrollIntoView = () => steps.push(i); });
  for (const key of [J, J, J, K, K, K]) {
    press(env, key);
    env.scroll(); // 浏览器为平滑滚动派送的 scroll
    env.advance(40);
  }
  assert.deepEqual(steps, [1, 2, 1, 0]);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), ["lastQuestion", "firstQuestion"]);
});

test("滚轮、触摸、拖滚动条、翻页键或超时后，下一步按实际阅读位置算", async () => {
  for (const interrupt of ["wheel", "touchmove", "pointerdown", "PageDown", "timeout"]) {
    const env = await bootPage();
    const steps = [];
    for (let i = 0; i < 4; i++) {
      const q = question(env);
      q.ti.rect = { top: 72 + i * 400, bottom: 472 + i * 400 };
      q.ti.scrollIntoView = () => steps.push(i);
    }
    press(env, J);
    press(env, J);
    if (interrupt === "timeout") env.advance(460);
    else if (interrupt === "PageDown") press(env, { code: "PageDown", key: "PageDown" });
    else env.window.dispatch(interrupt, { isTrusted: true });
    press(env, J);
    assert.deepEqual(steps, [1, 2, 1], interrupt);
  }
});

test("翻页键绑给展开解析：做题页没有解析按钮，交还页面后 J 从实际位置翻题", async () => {
  const env = await bootPage({ settings: withShortcuts({}, { solution: "PageDown" }) });
  const steps = [];
  for (let i = 0; i < 4; i++) {
    const q = question(env);
    q.ti.rect = { top: 72 + i * 400, bottom: 472 + i * 400 };
    q.ti.scrollIntoView = () => steps.push(i);
    if (i === 0) point(env, 100, 150, q.text);
  }
  press(env, J);
  press(env, J);
  assert.equal(press(env, { code: "PageDown", key: "PageDown" }).defaultPrevented, false);
  press(env, J);
  assert.deepEqual(steps, [1, 2, 1]);
});

test("答题卡 A：点页面底部答题卡的标签（不用指着题）", async () => {
  const env = await bootPage();
  const tag = env.element("div", "answer-card-tag", env.element("div", "answer-card-content", env.element("app-answer-card")));
  assert.equal(press(env, A).defaultPrevented, true);
  assert.equal(tag.clicks, 1);
});

/* ── Esc 关弹层 ─────────────────────────────────────────── */

test("Esc：点开着的放大图、提问老师弹窗、草稿自己的关闭 / 退出按钮；什么都没开着不拦", async () => {
  const env = await bootPage();
  assert.equal(press(env, ESC).defaultPrevented, false, "没有弹层");

  const preview = env.element("app-image-preview");
  const close = env.element("div", "close", env.element("div", "image-preview-operations", preview));
  const q = question(env);
  const exit = env.element("div", "tool-item exit", env.element("div", "tools-container", env.element("app-draft", "", q.ti)));
  assert.equal(press(env, ESC).defaultPrevented, true);
  assert.equal(close.clicks, 1, "放大图在最上面，先关它");
  assert.equal(exit.clicks, 0);
  env.remove(preview);
  press(env, ESC);
  assert.equal(exit.clicks, 1, "再按关草稿");

  const teacher = env.element("button", "close-button", env.element("div", "ask-teacher-modal", env.element("app-modal-ask-teacher")));
  exit.visible = false; // 草稿退场后节点还在、看不见
  press(env, ESC);
  assert.equal(teacher.clicks, 1);
  teacher.parentNode.parentNode.visible = false;
  teacher.visible = false;
  assert.equal(press(env, ESC).defaultPrevented, false, "看不见的弹层不算开着");
});

test("Esc：站点自己已经处理了（放大图的 Esc，preventDefault）不重复关；开关关着不拦；改成别的键按新的", async () => {
  const env = await bootPage();
  const close = env.element("div", "close", env.element("div", "image-preview-operations", env.element("app-image-preview")));
  press(env, { ...ESC, defaultPrevented: true });
  assert.equal(close.clicks, 0);

  env.applySettings(withShortcuts({ escape: false }));
  assert.equal(press(env, ESC).defaultPrevented, false);
  assert.equal(close.clicks, 0);

  env.applySettings(withShortcuts({}, { closeLayer: "KeyQ" }));
  assert.equal(press(env, ESC).defaultPrevented, false);
  press(env, { code: "KeyQ", key: "q" });
  assert.equal(close.clicks, 1);
});

test("Esc 在笔记框里：让它失焦（站点失焦时内容没改就退出编辑、改了就留着保存 / 取消，不丢字）；在别的输入框里不管", async () => {
  const env = await bootPage({ url: SOLUTION });
  const q = question(env, { solution: "expanded", note: true });
  env.focus(q.buttons.note);
  assert.equal(press(env, { ...ESC, target: q.buttons.note }).defaultPrevented, true);
  assert.equal(q.buttons.note.blurred, 1);
  const field = env.element("input");
  field.type = "text";
  env.focus(field);
  env.element("div", "close", env.element("div", "image-preview-operations", env.element("app-image-preview")));
  assert.equal(press(env, { ...ESC, target: field }).defaultPrevented, false);
});

test("WP-86 #2 / WP-87 #2 页面脚本造的键盘事件（isTrusted 为 false）：题目快捷键和 Esc 都不点、不拦；用户真按的照常", async () => {
  const env = await bootPage();
  const q = question(env);
  point(env, 300, 300, q.text);
  for (const [key, tool] of [[S, "collect"], [D, "draft"], [M, "mark"]]) {
    assert.equal(press(env, { ...key, isTrusted: false }).defaultPrevented, false, tool);
    assert.equal(q.buttons[tool].clicks, 0, `${tool}：造的事件不点`);
  }
  const card = env.element("div", "answer-card-tag", env.element("app-answer-card"));
  assert.equal(press(env, { ...A, isTrusted: false }).defaultPrevented, false);
  assert.equal(card.clicks, 0);
  const close = env.element("div", "close", env.element("div", "image-preview-operations", env.element("app-image-preview")));
  assert.equal(press(env, { ...ESC, isTrusted: false }).defaultPrevented, false);
  assert.equal(close.clicks, 0, "造的 Esc 不关弹层");
  assert.equal(press(env, ESC).defaultPrevented, true);
  assert.equal(close.clicks, 1, "真按的 Esc 照常");
  env.remove(close.parentNode.parentNode);
  assert.equal(press(env, S).defaultPrevented, true);
  assert.equal(q.buttons.collect.clicks, 1, "真按的 S 照常收藏");
});

test("WP-86 #1 老用户升级（第二版把显示 / 隐藏改成了 S）：Rust 迁移后的设置里收藏是「未设置」，指着题按 S 不收藏", async () => {
  const migrated = JSON.parse(fixture("v2-settings-migrated.json"));
  const env = await bootPage({ settings: migrated });
  const q = question(env);
  point(env, 300, 300, q.text);
  assert.equal(press(env, S).defaultPrevented, false, "S 不归题目快捷键");
  assert.equal(q.buttons.collect.clicks, 0, "不收藏 / 不取消收藏");
  assert.equal(press(env, D).defaultPrevented, true, "没撞上的照常");
});

/* ── 答案展开方式 ───────────────────────────────────────── */

test("答案展开方式「跟随粉笔」（默认）：一个折叠箭头都不点", async () => {
  const env = await bootPage({ url: SOLUTION });
  const a = question(env, { solution: "collapsed" });
  const b = question(env, { solution: "expanded" });
  env.advance(2000);
  assert.equal(a.buttons.toggle.clicks + b.buttons.toggle.clicks, 0);
});

test("「全部展开」：进页面、出现新题时每道折叠着的点一次（一次只点一个）；用户自己点过、或已经处理过的不再改", async () => {
  const env = await bootPage({ url: SOLUTION, settings: withExpand("expand") });
  const a = question(env, { solution: "collapsed" });
  const b = question(env, { solution: "expanded" });
  const c = question(env, { solution: "collapsed" });
  env.advance(400);
  assert.equal(a.buttons.toggle.clicks, 1);
  assert.equal(c.buttons.toggle.clicks, 0, "一次只点一个");
  env.advance(60);
  assert.equal(c.buttons.toggle.clicks, 1);
  assert.equal(b.buttons.toggle.clicks, 0, "本来就展开的不点");
  assert.deepEqual([a, b, c].map((q) => collapsed(q.buttons.toggle)), [false, false, false]);

  // 用户自己把第 1 题折起来：之后不再改它
  a.buttons.toggle.click();
  env.window.dispatch("click", { target: a.buttons.toggle, isTrusted: true });
  env.advance(2000);
  assert.equal(collapsed(a.buttons.toggle), true);
  assert.equal(a.buttons.toggle.clicks, 2);

  // 站点画出新的一道（滚到后面、懒加载）：照样展开
  const d = question(env, { solution: "collapsed" });
  env.advance(400);
  assert.equal(collapsed(d.buttons.toggle), false);
});

test("「全部折叠」；试卷类解析点一道会连带改全部：点一次后别的已经是想要的状态，不再点（不来回翻）", async () => {
  const env = await bootPage({ url: SOLUTION, settings: withExpand("collapse") });
  const qs = [question(env, { solution: "expanded" }), question(env, { solution: "expanded" }), question(env, { solution: "expanded" })];
  // 站点替身：点任何一道，全部跟着变（toggleAllQuestionCollapse）
  for (const q of qs) {
    q.buttons.toggle.onClick = () => {
      const next = !collapsed(q.buttons.toggle);
      for (const other of qs) other.buttons.toggle.className = next ? "toggle-btn toggle-btn-active" : "toggle-btn";
    };
  }
  env.advance(2000);
  assert.deepEqual(qs.map((q) => collapsed(q.buttons.toggle)), [true, true, true]);
  assert.equal(qs.reduce((sum, q) => sum + q.buttons.toggle.clicks, 0), 1, "只点了一次");
});

test("WP-86 建议 1 试卷类折叠状态晚一拍才变（站点 250ms 后才改 class）：等这次点击的状态落地再看下一道，只点一次、最后全部是想要的", async () => {
  const env = await bootPage({ url: SOLUTION, settings: withExpand("collapse") });
  const qs = [0, 1, 2, 3].map(() => question(env, { solution: "expanded" }));
  for (const q of qs) {
    q.buttons.toggle.onClick = () => {
      const next = !collapsed(q.buttons.toggle);
      env.clock.setTimeout(() => {
        for (const other of qs) other.buttons.toggle.className = next ? "toggle-btn toggle-btn-active" : "toggle-btn";
      }, 250);
    };
  }
  env.advance(3000);
  assert.equal(qs.reduce((sum, q) => sum + q.buttons.toggle.clicks, 0), 1, "只点了一次");
  assert.deepEqual(qs.map((q) => collapsed(q.buttons.toggle)), [true, true, true, true]);
});

test("WP-86 建议 1 点了之后状态一直不变（站点没响应）：最多等一会儿就接着处理下一道，不卡死", async () => {
  const env = await bootPage({ url: SOLUTION, settings: withExpand("expand") });
  const stuck = question(env, { solution: "collapsed" });
  stuck.buttons.toggle.onClick = () => {};
  const next = question(env, { solution: "collapsed" });
  env.advance(1000);
  assert.equal(next.buttons.toggle.clicks, 0, "还在等第一道的状态");
  env.advance(2000);
  assert.equal(stuck.buttons.toggle.clicks, 1, "等不到也不重复点");
  assert.equal(next.buttons.toggle.clicks, 1);
  assert.equal(collapsed(next.buttons.toggle), false);
});

/* WP-90 建议 1：试卷类共享一个折叠状态，站点点哪道都改全组。用户先点了一道（鼠标或快捷键 E），
 * 自动扫描随后才到：跟着变了的整组都算用户点过的，不再翻回去。站点改 class 立刻或晚 500ms（晚于下一次扫描）两种。 */
for (const delay of [0, 500]) {
  for (const by of ["鼠标", "快捷键 E"]) {
    test(`WP-90 建议 1 试卷类「用户先点、自动扫描随后到」（${by}，站点${delay ? `晚 ${delay}ms` : "立刻"}改状态）：整组按用户点的留着，自动一次都不点`, async () => {
      const env = await bootPage({ url: SOLUTION, settings: withExpand("collapse") });
      // 首轮扫描前，三道题都展开着（自动要把它们折起来）；用户抢先点第二题把全组折起来……
      // 立刻改状态时换个方向：全组折着，用户点第二题把全组展开（自动这时会把第一题点回折叠）。
      const start = delay ? "expanded" : "collapsed";
      const qs = [0, 1, 2].map(() => question(env, { solution: start }));
      let folded = start === "collapsed"; // 站点替身：一个共享状态，点哪道都翻转它，再统一画出来
      const render = () => {
        for (const q of qs) q.buttons.toggle.className = folded ? "toggle-btn toggle-btn-active" : "toggle-btn";
      };
      for (const q of qs) {
        q.buttons.toggle.onClick = () => {
          folded = !folded;
          if (delay) env.clock.setTimeout(render, delay);
          else render();
        };
      }
      const target = qs[1].buttons.toggle;
      if (by === "鼠标") {
        env.window.dispatch("click", { target, isTrusted: true }); // 捕获阶段先到包装层
        target.click(); // 再到站点
      } else {
        point(env, 300, 300, qs[1].text);
        assert.equal(press(env, E).defaultPrevented, true);
      }
      const wanted = !(start === "collapsed");
      env.advance(3000);
      assert.equal(qs.reduce((sum, q) => sum + q.buttons.toggle.clicks, 0), 1, "只有用户那一下，自动一次都没点");
      assert.deepEqual(qs.map((q) => collapsed(q.buttons.toggle)), [wanted, wanted, wanted], "整组停在用户点出来的状态");

      // 之后站点画出不在这一组里的新题：照常按设置处理
      const fresh = question(env, { solution: "expanded" });
      env.advance(400);
      assert.equal(collapsed(fresh.buttons.toggle), true, "新题照常折叠");
    });
  }
}

test("设置里换了展开方式：按新的重来一遍；换回「跟随粉笔」就不再动", async () => {
  const env = await bootPage({ url: SOLUTION });
  const q = question(env, { solution: "collapsed" });
  env.applySettings(withExpand("expand"));
  env.advance(400);
  assert.equal(collapsed(q.buttons.toggle), false);
  env.applySettings(withExpand("collapse"));
  env.advance(400);
  assert.equal(collapsed(q.buttons.toggle), true);
  env.applySettings(withExpand("site"));
  q.buttons.toggle.click();
  env.advance(2000);
  assert.equal(collapsed(q.buttons.toggle), false);
  assert.equal(q.buttons.toggle.clicks, 3);
});

test("question-actions.js 的注入、热加载拷贝、语法检查都在；IPC 只许 page_hint，不碰存储", () => {
  const read = (file) => readFileSync(path.join(REPO_ROOT, file), "utf8");
  assert.match(read("src-tauri/src/lib.rs"), /load_script\(\s*"question-actions\.js",\s*include_str!\("\.\.\/question-actions\.js"\)\s*\)/);
  assert.match(read("src-tauri/build.rs"), /"question-actions\.js"/);
  assert.match(read("package.json"), /node --check src-tauri\/question-actions\.js/);
  const source = read("src-tauri/question-actions.js");
  assert.deepEqual(Array.from(source.matchAll(/\.invoke\(([^,)]*)/g), (m) => m[1]), ['"page_hint"']);
  for (const forbidden of ["localStorage", "sessionStorage", "fetch(", "XMLHttpRequest", "innerHTML", "textContent ="]) {
    if (forbidden === "textContent =") {
      assert.equal((source.match(/textContent =/g) || []).length, 1, "唯一写进页面的是那条 scroll-margin 样式");
      continue;
    }
    assert.ok(!source.includes(forbidden), `question-actions.js 不该用 ${forbidden}`);
  }
});
