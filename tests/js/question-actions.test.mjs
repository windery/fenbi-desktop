/* 题目快捷键、Esc 关弹层、答案展开方式、按钮键位提示（question-actions.js）：执行真实脚本，断言点了哪个站点按钮、按键拦没拦、注入了什么样式。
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

/* 题目定位（shortcuts.locate，ADR 0010）：默认设置是「鼠标」。下面的用例大多讲「当前题」，默认按 BASE（选了「当前题」）跑；
   讲「鼠标」的用例显式用 DEFAULT_SETTINGS 或 MOUSE。 */
const BASE = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, locate: "current" } };

function withShortcuts(changes, keys = {}) {
  const all = structuredClone(BASE.shortcuts.keys);
  for (const [id, key] of Object.entries(keys)) all[id] = { mac: key, win: key };
  return { ...BASE, shortcuts: { ...BASE.shortcuts, ...changes, keys: all } };
}
const withExpand = (expand) => ({ ...BASE, solution: { expand } });
const MOUSE = withShortcuts({ locate: "mouse" });

/** 跑 question-actions.js 的页面；默认已经收到 Rust 推来的设置。 */
async function bootPage({ url = EXERCISE, settings = BASE, pushed = true, platform } = {}) {
  const env = await boot({ url, html: "", questionActions: true, settings, platform, invoke: () => Promise.resolve(null) });
  env.window.innerHeight = 800;
  if (pushed) env.applySettings(settings);
  return env;
}

/** 一道题：标题右边一排工具（默认 标记 / 草稿 / 收藏），解析页再带解析（折叠箭头、笔记框）。 */
function question(env, { tools = ["mark", "draft", "collect"], solution = null, note = false } = {}) {
  const ti = env.element("app-ti");
  // 默认从顶栏下面一道接一道往下排（每道 500 高，间隔 20）：第 1 道是按滚动判断的当前题；测试要别的位置自己改 rect
  const index = (env.questionCount = (env.questionCount ?? 0) + 1) - 1;
  ti.rect = { top: 80 + index * 520, bottom: 580 + index * 520 };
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

/** 用户点了 target（题里的字、按钮，或题外的留白）：真点的才算（isTrusted）。 */
function pick(env, target, trusted = true) {
  env.window.dispatch("pointerdown", { isTrusted: trusted, target, button: 0 });
  env.window.dispatch("click", { isTrusted: trusted, target, button: 0 });
}

/** 题目画出来之后，定时扫描把当前题标识画上（开着「标出当前题」时，按键只认用户已经看到标识的那道）。 */
const ready = (env) => env.advance(400);

/** 焦点环现在画在哪几道题上（带 data-fenbi-current 的是 "on"）。 */
const boxes = (qs) => qs.map((q) => (q.ti.getAttribute("data-fenbi-current") === null ? null : "on"));

const collapsed = (button) => /toggle-btn-active/.test(button.className);

/* ── 当前题（WP-165 / WP-179）：没点过题时按滚动判断，点了就是那道；题目快捷键都以它为准，页面上标出它 ── */

/** 解析页三道题：第 1 道只剩一条边露在顶栏（72）下面，第 2 道是按滚动判断的当前题，第 3 道在下面。 */
function readingPage(env) {
  const qs = [0, 1, 2].map(() => question(env, { solution: "expanded", note: true }));
  qs[0].ti.rect = { top: -600, bottom: 100 };
  qs[1].ti.rect = { top: 110, bottom: 700 };
  qs[2].ti.rect = { top: 720, bottom: 1300 };
  for (const q of qs) q.buttons.toggle.rect = { top: q.ti.rect.bottom - 40, bottom: q.ti.rect.bottom - 20 };
  return qs;
}

test("WP-165 收藏 S / 草稿 D / 粉笔的标记 M / 解析 E / 笔记 N：没点过题时作用在按滚动判断的当前题；鼠标停在别的题上不算", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  env.hover(300, 750, qs[2].text);
  env.hover(310, 760, qs[2].text);
  for (const [key, tool] of [[S, "collect"], [D, "draft"], [M, "mark"], [E, "toggle"]]) {
    ready(env);
    assert.equal(press(env, key).defaultPrevented, true, tool);
    assert.equal(qs[1].buttons[tool].clicks, 1, tool);
    assert.equal(qs[0].buttons[tool].clicks + qs[2].buttons[tool].clicks, 0, `${tool}：别的题不动`);
  }
  env.focus(env.document.body);
  press(env, N);
  env.advance(200);
  assert.equal(env.document.activeElement, qs[1].buttons.note);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), ["collected", "flagged"], "箭头在视口里，展开收起看得见，不另外提示");
  assert.deepEqual(env.network, [], "不联网");
});

test("ADR 0009 点了某道题：当前题就是那道；用户自己滚动（滚轮、触摸、拖滚动条、翻页键）或点题目外面，回到按滚动判断", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  pick(env, qs[2].buttons.collect); // 点在题里的任何地方都算
  assert.deepEqual(boxes(qs), [null, null, "on"], "点了焦点环当场挪过去");
  press(env, D);
  assert.equal(qs[2].buttons.draft.clicks, 1);
  // 在点过的这道题里按下鼠标、还没松开：焦点环不挪走（不然按下和松开之间会闪到别的题上）
  env.window.dispatch("pointerdown", { isTrusted: true, target: qs[2].text, button: 0 });
  env.advance(20);
  assert.deepEqual(boxes(qs), [null, null, "on"], "按在题里不算滚动");
  env.window.dispatch("click", { isTrusted: true, target: qs[2].text, button: 0 });
  // 滚轮：点选作废，回到按滚动判断的第 2 道（页面没动也一样，用户动了滚轮就算）
  env.window.dispatch("wheel", { isTrusted: true });
  env.advance(20);
  assert.deepEqual(boxes(qs), [null, "on", null], "滚轮作废点选");
  press(env, D);
  assert.equal(qs[1].buttons.draft.clicks, 1);
  // 触摸滑动、按在题外（拖滚动条）、翻页键同样作废
  for (const [scroll, name] of [
    [() => env.window.dispatch("touchmove", { isTrusted: true }), "触摸"],
    [() => env.window.dispatch("pointerdown", { isTrusted: true, target: env.document.body, button: 0 }), "拖滚动条"],
    [() => press(env, { code: "PageDown", key: "PageDown" }), "翻页键"],
  ]) {
    pick(env, qs[2].text);
    assert.deepEqual(boxes(qs), [null, null, "on"]);
    scroll();
    env.advance(20);
    assert.deepEqual(boxes(qs), [null, "on", null], `${name}作废点选`);
  }
  // 点题目外面：焦点环当场回到按滚动判断
  pick(env, qs[2].text);
  pick(env, env.document.body);
  assert.deepEqual(boxes(qs), [null, "on", null]);
  press(env, S);
  assert.equal(qs[1].buttons.collect.clicks, 1);
});

test("WP-171 / WP-173 #1 标着的那道刚滚出屏幕、被站点换掉，标识还没挪：第一下只把标识挪到新的当前题、不收藏不清标记；看到标识再按才作用", async () => {
  for (const change of ["滚出屏幕", "被换掉"]) {
    const env = await bootPage({ url: SOLUTION });
    const qs = readingPage(env);
    ready(env);
    assert.deepEqual(boxes(qs), [null, "on", null]);
    if (change === "滚出屏幕") {
      qs[1].ti.rect = { top: -600, bottom: 60 };
      qs[2].ti.rect = { top: 80, bottom: 660 };
    } else {
      env.remove(qs[1].ti);
      qs[2].ti.rect = { top: 80, bottom: 660 };
    }
    assert.equal(press(env, S).defaultPrevented, false, `${change}：这一下不拦`);
    assert.equal(press(env, M).defaultPrevented, true, `${change}：标识已经挪到新题上，这一下照常`);
    assert.equal(qs[2].buttons.collect.clicks + qs[1].buttons.collect.clicks, 0, `${change}：新标识出来之前不收藏`);
    assert.equal(qs[2].buttons.mark.clicks, 1);
    assert.equal(boxes(qs)[2], "on", `${change}：标识挪到了新的当前题`);
    assert.deepEqual(env.calls.map(({ args }) => args.kind), ["flagged"], "第一下不提示");
  }
  // 清本题（划词经 __fenbiCurrentQuestion 拿目标）同样：标识还没挪时拿不到题
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  qs[1].ti.rect = { top: -600, bottom: 60 };
  qs[2].ti.rect = { top: 80, bottom: 660 };
  assert.equal(env.window.__fenbiCurrentQuestion(), null, "这一下不清");
  assert.ok(env.window.__fenbiCurrentQuestion() === qs[2].ti, "标识挪到位后再按才清第 3 道");
});

test("WP-173 #2 站点 SPA 换页、上一页的题还挂在页面上：一道都不点、不画当前题标识；新题画出来后只认新题（旧的还没卸下也不认）", async () => {
  const env = await bootPage({ url: SOLUTION });
  const old = readingPage(env);
  ready(env);
  pick(env, old[2].text);
  env.history.pushState(null, "", "/ti/exam/solution/other");
  for (const key of [S, M, D]) assert.equal(press(env, key).defaultPrevented, false);
  assert.equal(old.reduce((n, q) => n + q.buttons.collect.clicks + q.buttons.mark.clicks + q.buttons.draft.clicks, 0), 0, "上一页的题一道都不点");
  assert.deepEqual(boxes(old), [null, null, null], "上一页的题不画标识");
  const fresh = question(env, { solution: "expanded" });
  fresh.ti.rect = { top: 90, bottom: 600 };
  ready(env);
  assert.equal(fresh.ti.getAttribute("data-fenbi-current"), "");
  press(env, S);
  assert.equal(fresh.buttons.collect.clicks, 1, "新页的当前题");
  assert.equal(old.reduce((n, q) => n + q.buttons.collect.clicks, 0), 0);
  // 上一页的题一直不卸下（站点复用节点，推测不常见）：最多等 3 秒就照常认
  const stay = await bootPage({ url: SOLUTION });
  const leftover = readingPage(stay);
  ready(stay);
  press(stay, S);
  stay.history.pushState(null, "", "/ti/exam/solution/next");
  assert.equal(press(stay, S).defaultPrevented, false);
  assert.equal(leftover[1].buttons.collect.clicks, 1, "换页前那一下照常，换页后不再点");
  stay.advance(3100);
  ready(stay); // 到期后下一次定时扫描把焦点环画到旧题上，看到焦点环再按
  assert.equal(press(stay, S).defaultPrevented, true);
});

test("WP-173 #3 触屏从题上开始滑动（按下了、没有完成点击）不算点选，照旧跟着滚动；真点了才定住", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  env.window.dispatch("pointerdown", { isTrusted: true, target: qs[1].text, button: 0, pointerType: "touch" });
  env.window.dispatch("touchmove", { isTrusted: true });
  env.window.dispatch("pointercancel", { isTrusted: true, target: qs[1].text });
  qs[1].ti.rect = { top: -400, bottom: 190 };
  qs[2].ti.rect = { top: 210, bottom: 790 };
  env.window.dispatch("scroll", {});
  env.advance(20);
  assert.deepEqual(boxes(qs), [null, null, "on"], "滑动后标识跟着滚动");
  press(env, S);
  assert.equal(qs[2].buttons.collect.clicks, 1);
  assert.equal(qs[1].buttons.collect.clicks, 0);
  pick(env, qs[1].text);
  press(env, M);
  assert.equal(qs[1].buttons.mark.clicks, 1, "真点了才定住");
  // 右键（不是主键）不算点选
  env.window.dispatch("click", { isTrusted: true, target: qs[2].text, button: 2 });
  assert.deepEqual(boxes(qs), [null, "on", null]);
});

test("WP-173 建议：站点脚本去掉了当前题标识属性，这一下不写，先把标识恢复", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  qs[1].ti.removeAttribute("data-fenbi-current");
  assert.equal(press(env, S).defaultPrevented, false);
  assert.equal(qs[1].buttons.collect.clicks, 0);
  assert.equal(boxes(qs)[1], "on", "标识恢复了");
  assert.equal(press(env, S).defaultPrevented, true);
});

test("WP-165 页面脚本造的点击（isTrusted 为 false）挪不动当前题", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  pick(env, qs[2].text, false);
  press(env, D);
  assert.equal(qs[1].buttons.draft.clicks, 1);
  assert.equal(qs[2].buttons.draft.clicks, 0);
});

test("ADR 0009 焦点环：粉笔标准蓝的 1px 淡线贴着卡片边、层级 111，不铺底色、不碰吸顶标题栏、没有动画；只看题目快捷键总开关，旧设置里的开关和颜色不认", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  // 解析页一题一张白卡：第 2 道包在卡片里（卡片比题目上大 12、下大 16，左右对齐）；第 3 道不在卡片里（像材料题）
  const body = env.document.body;
  const card = env.element("div", "questions-single-container");
  body.removeChild(card);
  body.insertBefore(card, qs[1].ti);
  body.removeChild(qs[1].ti);
  card.appendChild(qs[1].ti);
  card.rect = { top: 110 - 12, bottom: 700 + 16 };
  const IN_CARD = ["-12px", "0", "-16px", "0"];
  const OWN_EDGES = ["0", "0", "0", "0"];
  env.advance(400); // 题目画出来不发滚动事件：定时看一眼时把焦点环画上
  assert.deepEqual(boxes(qs), [null, "on", null]);
  const style = () => env.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions");
  /** 样式里某条规则的声明：{ 属性: 值 }。 */
  const rule = (selector) => {
    const css = style().textContent;
    const at = css.indexOf(selector + " {");
    assert.ok(at >= 0, `样式里要有 ${selector}`);
    const body = css.slice(at + selector.length + 2, css.indexOf("}", at));
    return Object.fromEntries(
      body.split(";").map((s) => s.trim()).filter(Boolean).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]),
    );
  };
  const assertRing = (label, edges) => {
    assert.equal(rule("app-ti")["scroll-margin-top"], "72px", `${label}：上一题 / 下一题滚过去不被顶栏挡住`);
    assert.equal(rule("app-ti[data-fenbi-current]").position, "relative", `${label}：只在当前题上设定位上下文`);
    const ring = rule("app-ti[data-fenbi-current]::before");
    assert.deepEqual(
      [ring.content, ring.position, ring.top, ring.right, ring.bottom, ring.left, ring["pointer-events"]],
      ['""', "absolute", ...edges, "none"],
      `${label}：伪元素绝对定位，四边贴着卡片边（不在卡片里就贴题目自己的边），不占布局、不拦点击`,
    );
    assert.equal(ring["z-index"], "111", `${label}：压过粉笔吸顶标题栏（110），低于题目弹窗（120）`);
    assert.equal(ring["border-radius"], "8px", `${label}：圆角 8px`);
    assert.equal(
      ring["box-shadow"],
      "inset 0 0 0 1px rgba(60, 124, 252, 0.25)",
      `${label}：粉笔标准蓝 #3c7cfc 的 1px 淡线，没有柔光`,
    );
    assert.equal(ring.background, undefined, `${label}：不铺底色，卡片保持白`);
    assert.equal(ring["background-color"], undefined, `${label}：不铺底色，卡片保持白`);
    const css = style().textContent;
    assert.doesNotMatch(css, /transition|animation/, `${label}：没有动画`);
    assert.doesNotMatch(css, /::after/, `${label}：不占用 app-ti::after（粉笔的题间分隔线）`);
    assert.doesNotMatch(css, /title\.sticky/, `${label}：不改粉笔的吸顶标题栏`);
    assert.doesNotMatch(css, /color-mix|:has\(|\boutline\b|\binset\s*:/, `${label}：兼容 macOS 10.15 老内核`);
  };
  assertRing("题在卡片里", IN_CARD);

  // 滚动：焦点环跟着走（下一帧画），换到不在卡片里的那道就贴它自己的边；点了某道当场挪过去
  qs[1].ti.rect = { top: -400, bottom: 190 };
  card.rect = { top: -400 - 12, bottom: 190 + 16 };
  qs[2].ti.rect = { top: 210, bottom: 790 };
  env.window.dispatch("scroll", {});
  env.advance(20);
  assert.deepEqual(boxes(qs), [null, null, "on"]);
  assertRing("题不在卡片里", OWN_EDGES);
  pick(env, qs[1].text);
  assert.deepEqual(boxes(qs), [null, "on", null]);

  // 0.3.1 的设置还带着「标出当前题」关着和别的颜色：页面不认，照样画标准蓝的焦点环
  env.applySettings(withShortcuts({ currentBox: false, currentColor: "#7048e8" }));
  assert.deepEqual(boxes(qs), [null, "on", null]);
  assertRing("旧设置字段", IN_CARD);

  // 关掉题目快捷键：属性清掉，样式里只剩 scroll-margin-top；重开后焦点环回来
  env.applySettings(withShortcuts({ question: false }));
  assert.deepEqual(boxes(qs), [null, null, null]);
  assert.equal(style().textContent, "app-ti { scroll-margin-top: 72px; }", "关掉后不留任何焦点环样式");
  env.applySettings(withShortcuts({ question: true }));
  assert.deepEqual(boxes(qs), [null, "on", null]);
  assertRing("重开", IN_CARD);

  // 启动时就关着题目快捷键：不注入任何样式
  const offEnv = await bootPage({ url: SOLUTION, settings: withShortcuts({ question: false }) });
  const offQs = readingPage(offEnv);
  offEnv.advance(400);
  assert.deepEqual(boxes(offQs), [null, null, null]);
  assert.equal(offEnv.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions"), undefined, "关着启动时不注入样式");
});

test("WP-165 当前题：顶上那道露出至少一半（长题按半屏）才算", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = [0, 1].map(() => question(env, { solution: "expanded" }));
  const wheel = () => env.window.dispatch("wheel", { isTrusted: true }); // 用户自己滚了一下，快捷键留下的那道作废
  const frame = () => { env.window.dispatch("scroll", {}); env.advance(20); }; // 滚过去之后下一帧标识挪到位
  qs[0].ti.rect = { top: -900, bottom: 600 };
  qs[1].ti.rect = { top: 620, bottom: 900 };
  ready(env);
  press(env, D);
  assert.equal(qs[0].buttons.draft.clicks, 1, "长题露出超过半屏");
  wheel();
  qs[0].ti.rect = { top: 40, bottom: 240 };
  qs[1].ti.rect = { top: 260, bottom: 600 };
  frame();
  press(env, D);
  assert.equal(qs[0].buttons.draft.clicks, 2, "短题开头被顶栏挡住一点，还露着大半");
  wheel();
  qs[0].ti.rect = { top: -60, bottom: 120 };
  frame();
  press(env, D);
  assert.equal(qs[1].buttons.draft.clicks, 1, "上一道只剩一小截：算下一道");
});

test("WP-165 / WP-169 #3 按了再按能收回：读长题到一半按 E 收起，把这道题的开头滚回顶上，标识和下一次 E 都还在它身上；下一道不动", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = [0, 1].map(() => question(env, { solution: "expanded" }));
  qs[0].ti.rect = { top: -300, bottom: 700 };
  qs[1].ti.rect = { top: 720, bottom: 1200 };
  qs[0].buttons.toggle.rect = { top: -150, bottom: -130 };
  env.advance(400);
  press(env, E);
  assert.equal(collapsed(qs[0].buttons.toggle), true);
  assert.deepEqual(qs[0].ti.scrolledIntoView, { block: "start", behavior: "auto" }, "收起后开头滚回顶上");
  // 收起后这道整个缩到顶栏上面（开头没滚回去的话就看不见了）；滚回去之后它在顶上
  qs[0].ti.rect = { top: 72, bottom: 400 };
  qs[1].ti.rect = { top: 420, bottom: 900 };
  qs[0].buttons.toggle.rect = { top: 300, bottom: 320 };
  env.window.dispatch("scroll", {});
  env.advance(20);
  assert.deepEqual(boxes(qs), ["on", null], "标识还在这道");
  press(env, E);
  assert.equal(collapsed(qs[0].buttons.toggle), false, "再按收回");
  assert.equal(qs[1].buttons.toggle.clicks, 0, "下一道的解析不动");
  assert.deepEqual(env.calls.map(({ args }) => args), [{ kind: "solutionToggled", value: 0 }], "第一次箭头在屏幕外，回一句已收起");
  // 用户自己滚动后按滚动判断
  for (const scroll of ["wheel", "PageDown"]) {
    press(env, D);
    if (scroll === "wheel") env.window.dispatch("wheel", { isTrusted: true });
    else press(env, { code: "PageDown", key: "PageDown" });
    qs[0].ti.rect = { top: -300, bottom: 60 };
    qs[1].ti.rect = { top: 80, bottom: 560 };
    env.advance(20);
    const before = qs[1].buttons.draft.clicks;
    press(env, D);
    assert.equal(qs[1].buttons.draft.clicks, before + 1, `${scroll} 之后按滚动判断`);
    qs[0].ti.rect = { top: 72, bottom: 400 };
    qs[1].ti.rect = { top: 420, bottom: 900 };
    env.window.dispatch("wheel", { isTrusted: true });
    env.advance(20);
  }
});

test("WP-169 #1 标识和按键永远是同一道：滚动或站点重排后标识还没来得及挪（下一帧 / 下一次定时扫描），按键和清本题都按标着的那道，不落到另一题", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  env.advance(400);
  assert.deepEqual(boxes(qs), [null, "on", null]);
  for (const change of ["scroll", "relayout"]) {
    // 跨过半题：按滚动判断已经是第 3 道，但标识还在第 2 道（还露着一截）
    qs[1].ti.rect = { top: -100, bottom: 200 };
    qs[2].ti.rect = { top: 220, bottom: 800 };
    if (change === "scroll") env.window.dispatch("scroll", {});
    const before = qs[1].buttons.collect.clicks;
    press(env, S);
    assert.equal(qs[1].buttons.collect.clicks, before + 1, `${change}：收藏点的是标着的第 2 道`);
    assert.equal(qs[2].buttons.collect.clicks, 0, `${change}：第 3 道不动`);
    assert.equal(env.window.__fenbiCurrentQuestion(), qs[1].ti, `${change}：清本题也认标着的`);
    // 换回原位，下一轮
    env.window.dispatch("wheel", { isTrusted: true });
    qs[1].ti.rect = { top: 110, bottom: 700 };
    qs[2].ti.rect = { top: 720, bottom: 1300 };
    env.advance(400);
  }
  // 标识挪过去之后，按键跟着到新的那道
  qs[1].ti.rect = { top: -100, bottom: 200 };
  qs[2].ti.rect = { top: 220, bottom: 800 };
  env.window.dispatch("scroll", {});
  env.advance(20);
  assert.deepEqual(boxes(qs), [null, null, "on"]);
  press(env, S);
  assert.equal(qs[2].buttons.collect.clicks, 1);
});

test("WP-169 #2 翻题平滑滚动途中，翻到的那道还没进屏幕：收藏等单题动作不动、不拦、不提示；滚进来之后照常", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = [0, 1, 2].map(() => question(env, { solution: "expanded" }));
  qs[0].ti.rect = { top: 80, bottom: 600 };
  qs[1].ti.rect = { top: 900, bottom: 1400 };
  qs[2].ti.rect = { top: 1420, bottom: 1900 };
  press(env, J);
  assert.deepEqual(boxes(qs), [null, "on", null], "标识先挪到翻到的那道");
  assert.equal(press(env, S).defaultPrevented, false, "还在屏幕外");
  assert.equal(qs[1].buttons.collect.clicks + qs[0].buttons.collect.clicks, 0);
  assert.deepEqual(env.calls, [], "不提示");
  qs[0].ti.rect = { top: -500, bottom: 20 };
  qs[1].ti.rect = { top: 120, bottom: 620 };
  assert.equal(press(env, S).defaultPrevented, true, "滚进来了");
  assert.equal(qs[1].buttons.collect.clicks, 1);
});

test("WP-169 建议：页面脚本造的滚轮、触摸事件清不掉快捷键留下的那道；从第 3 道连按 K 时上一按还在滚，接着往上数", async () => {
  for (const trusted of [false, true]) {
    const env = await bootPage({ url: SOLUTION });
    const qs = [0, 1].map(() => question(env, { solution: "expanded" }));
    qs[0].ti.rect = { top: -300, bottom: 700 };
    qs[1].ti.rect = { top: 720, bottom: 1200 };
    ready(env);
    press(env, D); // 第 1 道成为快捷键留下的那道
    // 第 1 道只剩一截还看得见，按滚动判断会是第 2 道
    qs[0].ti.rect = { top: -500, bottom: 100 };
    qs[1].ti.rect = { top: 120, bottom: 600 };
    env.window.dispatch("wheel", { isTrusted: trusted });
    env.window.dispatch("touchmove", { isTrusted: trusted });
    env.window.dispatch("scroll", {});
    env.advance(20);
    assert.deepEqual(boxes(qs), trusted ? [null, "on"] : ["on", null], trusted ? "真滚动：标识跟着走" : "合成的滚轮、触摸不算用户滚动：标识留在原题");
  }

  const up = await bootPage();
  const three = [0, 1, 2].map(() => question(up));
  three[0].ti.rect = { top: -1100, bottom: -560 };
  three[1].ti.rect = { top: -540, bottom: 40 };
  three[2].ti.rect = { top: 72, bottom: 600 };
  const steps = [];
  three.forEach((q, i) => { q.ti.scrollIntoView = () => steps.push(i); });
  ready(up);
  press(up, K); // 往第 2 道滚，途中它的开头还在顶栏上面
  three[1].ti.rect = { top: -300, bottom: 280 };
  press(up, K);
  assert.deepEqual(steps, [1, 0], "第二下接着数到第 1 道，不是再回第 2 道开头");
});

test("WP-165 找不到当前题（题还没画出来、都在视口外）：不点、不拦，提示屏幕上没有可操作的题目", async () => {
  const env = await bootPage({ url: SOLUTION });
  const q = question(env, { solution: "expanded", note: true });
  q.ti.rect = { top: 900, bottom: 1400 };
  assert.equal(press(env, E).defaultPrevented, false, "在视口下面");
  q.ti.rect = { top: -900, bottom: 60 };
  assert.equal(press(env, D).defaultPrevented, false, "整个滚到顶栏后面了");
  assert.equal(press(env, S).defaultPrevented, false);
  assert.equal(q.buttons.toggle.clicks + q.buttons.draft.clicks + q.buttons.collect.clicks, 0);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), Array(3).fill("noQuestion"));
  assert.equal(q.ti.getAttribute("data-fenbi-current"), null, "没有当前题就不画标识");
});

test("WP-165 这道题上没有那个按钮（没开「标记」的练习、做题页没有笔记框）：不点、不拦", async () => {
  const env = await bootPage();
  const q = question(env, { tools: ["draft", "collect"] });
  ready(env);
  assert.equal(press(env, M).defaultPrevented, false);
  assert.equal(press(env, N).defaultPrevented, false);
  assert.deepEqual(env.calls, []);
  assert.equal(press(env, S).defaultPrevented, true);
  assert.equal(q.buttons.collect.clicks, 1);
});

test("WP-165 「清除本题标记」也认当前题：window.__fenbiCurrentQuestion 给划词用，做题快捷键关着时是 undefined，页面脚本改写不了", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  const current = env.window.__fenbiCurrentQuestion;
  assert.ok(current() === qs[1].ti);
  pick(env, qs[2].text);
  assert.ok(current() === qs[2].ti);
  try {
    env.window.__fenbiCurrentQuestion = () => qs[0].ti;
  } catch {
    // 严格模式下给只读属性赋值会抛错，页面脚本同样改不了
  }
  assert.ok(env.window.__fenbiCurrentQuestion === current, "不可改写");
  env.applySettings(withShortcuts({ question: false }));
  assert.equal(current(), undefined);
});

/* ── 题目定位「鼠标」（默认，ADR 0010）：单题动作作用在鼠标指着的那道，页面上什么都不画；K / J 和「当前题」一样按滚动判断 ── */

const questionStyle = (env) => env.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions");

test("ADR 0010 默认题目定位是「鼠标」：S / D / M / E / N 作用在鼠标指着的那道（指着题号那一行也算）；页面上不加属性、不画焦点环", async () => {
  assert.equal(DEFAULT_SETTINGS.shortcuts.locate, "mouse", "默认设置（Rust 生成）是鼠标");
  const env = await bootPage({ url: SOLUTION, settings: DEFAULT_SETTINGS });
  const qs = readingPage(env);
  ready(env);
  env.hover(300, 750, qs[2].text);
  for (const [key, tool] of [[S, "collect"], [D, "draft"], [M, "mark"], [E, "toggle"]]) {
    assert.equal(press(env, key).defaultPrevented, true, tool);
    assert.equal(qs[2].buttons[tool].clicks, 1, `${tool}：指着的第 3 道`);
    assert.equal(qs[0].buttons[tool].clicks + qs[1].buttons[tool].clicks, 0, `${tool}：按滚动判断的第 2 道不动`);
  }
  env.hover(300, 120, qs[1].buttons.collect.parentElement); // 题号右边那一排工具所在的标题行
  press(env, S);
  assert.equal(qs[1].buttons.collect.clicks, 1, "指着标题行也算这道");
  env.hover(300, 760, qs[2].text);
  env.focus(env.document.body);
  press(env, N);
  env.advance(200);
  assert.equal(env.document.activeElement, qs[2].buttons.note, "笔记也是指着的那道");
  assert.deepEqual(boxes(qs), [null, null, null], "不加 data-fenbi-current");
  const style = questionStyle(env);
  assert.ok(!style || !/::before/.test(style.textContent), "不画焦点环");
  assert.deepEqual(env.network, [], "不联网");
});

test("ADR 0010 「鼠标」下没指着题：不点、不拦，提示先把鼠标移到题上；鼠标离开粉笔页面、窗口失焦后忘掉指针；页面脚本造的鼠标移动不算", async () => {
  const env = await bootPage({ url: SOLUTION, settings: MOUSE });
  const qs = readingPage(env);
  ready(env);
  const kinds = () => env.calls.map(({ args }) => args.kind);
  assert.equal(press(env, S).defaultPrevented, false, "还没动过鼠标");
  env.hover(500, 500, env.document.body);
  assert.equal(press(env, S).defaultPrevented, false, "指着题目外面");
  env.hover(300, 300, qs[1].text);
  assert.equal(press(env, S).defaultPrevented, true);
  env.leave();
  assert.equal(press(env, S).defaultPrevented, false, "移到工具栏 / 窗口外");
  env.hover(300, 300, qs[1].text);
  env.blur();
  assert.equal(press(env, S).defaultPrevented, false, "窗口失焦");
  env.hover(300, 300, qs[1].text, false);
  assert.equal(press(env, S).defaultPrevented, false, "造的 mousemove 不认");
  assert.equal(qs[1].buttons.collect.clicks, 1, "只有指着时那一下");
  assert.deepEqual(kinds(), ["hoverQuestion", "hoverQuestion", "collected", "hoverQuestion", "hoverQuestion", "hoverQuestion"]);
});

test("ADR 0010 「鼠标」下 K / J 按滚动判断、不看鼠标，点题也不改变从哪道数；翻题时不画焦点环", async () => {
  const env = await bootPage({ url: SOLUTION, settings: MOUSE });
  const qs = readingPage(env);
  ready(env);
  env.hover(300, 90, qs[0].text); // 鼠标停在只剩一条边的第 1 道上
  pick(env, qs[0].text); // 「当前题」下点了就从这道数；「鼠标」下不算
  press(env, J);
  assert.ok(qs[2].ti.scrolledIntoView, "从按滚动判断的第 2 道往后一道");
  assert.equal(qs[1].ti.scrolledIntoView, undefined);
  env.advance(1100);
  assert.deepEqual(boxes(qs), [null, null, null], "不画焦点环");
  assert.match(questionStyle(env).textContent, /scroll-margin-top: 72px/, "题号滚过去不被顶栏挡住");

  const env2 = await bootPage({ url: SOLUTION, settings: MOUSE });
  const qs2 = readingPage(env2);
  ready(env2);
  env2.hover(300, 750, qs2[2].text);
  press(env2, K);
  assert.ok(qs2[0].ti.scrolledIntoView, "从第 2 道往前一道，不看指着的第 3 道");
  assert.equal(qs2[1].ti.scrolledIntoView, undefined);
});

test("ADR 0010 「鼠标」下读长题到一半按 E 收起：开头滚回顶上；再按 E 作用在鼠标底下那道", async () => {
  const env = await bootPage({ url: SOLUTION, settings: MOUSE });
  const qs = [0, 1].map(() => question(env, { solution: "expanded" }));
  qs[0].ti.rect = { top: -300, bottom: 700 };
  qs[1].ti.rect = { top: 720, bottom: 1200 };
  qs[0].buttons.toggle.rect = { top: -150, bottom: -130 };
  ready(env);
  env.hover(300, 600, qs[0].text);
  press(env, E);
  assert.equal(collapsed(qs[0].buttons.toggle), true);
  assert.deepEqual(qs[0].ti.scrolledIntoView, { block: "start", behavior: "auto" }, "收起后开头滚回顶上");
  assert.deepEqual(env.calls.map(({ args }) => args), [{ kind: "solutionToggled", value: 0 }], "箭头在屏幕外，回一句已收起");
  // 收起、滚回之后，鼠标原地不动，底下换成了第 2 道
  qs[0].ti.rect = { top: 72, bottom: 400 };
  qs[1].ti.rect = { top: 420, bottom: 900 };
  env.hover(300, 600, qs[1].text);
  press(env, E);
  assert.equal(collapsed(qs[1].buttons.toggle), true, "作用在鼠标底下的第 2 道");
  assert.equal(collapsed(qs[0].buttons.toggle), true, "第 1 道不再动");
});

test("ADR 0010 设置里切换题目定位：选「当前题」焦点环当场出现，换回「鼠标」当场撤掉；清除本题标记跟着换", async () => {
  const env = await bootPage({ url: SOLUTION, settings: MOUSE });
  const qs = readingPage(env);
  ready(env);
  env.hover(300, 750, qs[2].text);
  assert.equal(env.window.__fenbiCurrentQuestion(), qs[2].ti, "「鼠标」下清本题清指着的那道");
  assert.deepEqual(boxes(qs), [null, null, null]);
  env.applySettings(BASE);
  assert.deepEqual(boxes(qs), [null, "on", null], "选「当前题」当场画上");
  assert.match(questionStyle(env).textContent, /::before/);
  assert.equal(env.window.__fenbiCurrentQuestion(), qs[1].ti, "「当前题」下清标着的那道");
  env.applySettings(MOUSE);
  assert.deepEqual(boxes(qs), [null, null, null], "换回「鼠标」当场撤掉");
  assert.ok(!/::before/.test(questionStyle(env).textContent));
  env.leave();
  assert.equal(env.window.__fenbiCurrentQuestion(), null, "鼠标离开后清本题不动");
});

test("打字时、焦点在站点弹层里、有弹层开着、输入法组字、按住自动重复、带修饰键：题目快捷键一律不触发", async () => {
  const env = await bootPage();
  const q = question(env);
  ready(env);
  pick(env, q.text);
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
  pick(env, q.text);
  assert.equal(press(env, S).defaultPrevented, false);
  env.applySettings(withShortcuts({}, { collect: "Shift+KeyF" }));
  assert.equal(press(env, S).defaultPrevented, false);
  assert.equal(press(env, { code: "KeyF", key: "F", shiftKey: true }).defaultPrevented, true);
  assert.equal(q.buttons.collect.clicks, 1);
});

test("收到这个文档的第一次设置推送之前不处理（整页重载后不按旧设置点按钮）", async () => {
  const env = await bootPage({ pushed: false });
  const q = question(env);
  pick(env, q.text);
  assert.equal(press(env, S).defaultPrevented, false);
  env.applySettings(BASE);
  assert.equal(press(env, S).defaultPrevented, true);
});

test("只在 spa.fenbi.com 上：别的粉笔页面、站外页面一个键都不拦", async () => {
  for (const url of ["https://www.fenbi.com/spa/tiku/guide/catalog", "https://example.com/ti/exam/exercise/1"]) {
    const env = await bootPage({ url });
    const q = question(env);
    pick(env, q.text);
    assert.equal(press(env, S).defaultPrevented, false, url);
    assert.equal(q.buttons.collect.clicks, 0, url);
  }
});

test("写笔记 N（解析页）：点这道题的笔记框进入编辑、把焦点放进去；解析折叠着先展开再点", async () => {
  const env = await bootPage({ url: SOLUTION });
  const open = question(env, { solution: "expanded", note: true });
  const folded = question(env, { solution: "collapsed", note: true });
  ready(env);
  pick(env, open.text);
  assert.equal(press(env, N).defaultPrevented, true);
  assert.equal(open.buttons.note.clicks, 1);
  assert.equal(env.document.activeElement, open.buttons.note);

  assert.equal(press(env, { ...N, target: open.buttons.note }).defaultPrevented, false, "焦点在笔记框里时 N 是在打字");
  env.focus(env.document.body);
  pick(env, folded.text);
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
  ready(env);
  pick(env, q.text);
  assert.equal(press(env, E).defaultPrevented, true);
  assert.equal(collapsed(q.buttons.toggle), false);
  press(env, E);
  assert.equal(collapsed(q.buttons.toggle), true);
});

test("上一题 K / 下一题 J：从当前题往前 / 往后一道滚到顶上，并把它定为当前题（标识跟着走）；到头了不动、不拦；当前题的开头滚过去了，上一题先回到它开头", async () => {
  const env = await bootPage();
  const qs = [question(env), question(env), question(env)];
  // 顶栏 72 高：第 1 题已经滚过去，第 2 题在视口顶上
  qs[0].ti.rect = { top: -500, bottom: 40 };
  qs[1].ti.rect = { top: 80, bottom: 600 };
  qs[2].ti.rect = { top: 620, bottom: 1200 };
  assert.equal(press(env, J).defaultPrevented, true);
  assert.deepEqual(qs[2].ti.scrolledIntoView, { block: "start", behavior: "smooth" });
  assert.deepEqual(boxes(qs), [null, null, "on"], "标识立刻挪到翻到的那道");
  // 滚到位了：第 3 题在顶上
  qs[0].ti.rect = { top: -1060, bottom: -520 };
  qs[1].ti.rect = { top: -500, bottom: 52 };
  qs[2].ti.rect = { top: 72, bottom: 652 };
  env.advance(500);
  assert.equal(press(env, K).defaultPrevented, true);
  assert.equal(qs[1].ti.scrolledIntoView.block, "start");
  const gap = env.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions");
  assert.match(gap.textContent, /app-ti \{ scroll-margin-top: 72px; \}/, "滚过去后题号不被顶栏挡住");

  // 用户自己滚到第 2 题中间（开头已滚过顶栏）：上一题先回到第 2 题开头
  env.window.dispatch("wheel", { isTrusted: true });
  qs[1].ti.rect = { top: -100, bottom: 500 };
  qs[2].ti.rect = { top: 520, bottom: 1100 };
  qs[1].ti.scrolledIntoView = undefined;
  press(env, K);
  assert.equal(qs[1].ti.scrolledIntoView.block, "start");

  // 到最后一题了：下一题不动、不拦
  env.window.dispatch("wheel", { isTrusted: true });
  qs[0].ti.rect = { top: -1500, bottom: -900 };
  qs[1].ti.rect = { top: -900, bottom: -300 };
  qs[2].ti.rect = { top: 80, bottom: 600 };
  qs[2].ti.scrolledIntoView = undefined;
  assert.equal(press(env, J).defaultPrevented, false);
  assert.equal(qs[2].ti.scrolledIntoView, undefined);
  assert.deepEqual(env.calls.map(({ args }) => args.kind), ["lastQuestion"]);
});

test("上一题 / 下一题从点选的那道接着数", async () => {
  const env = await bootPage();
  const qs = [question(env), question(env)];
  ready(env);
  pick(env, qs[1].text);
  qs[0].ti.scrollIntoView = () => assert.fail("不该回到第 1 道");
  assert.equal(press(env, J).defaultPrevented, false, "点选的是最后一道");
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

test("滚轮、触摸、点在题目外（拖滚动条）、翻页键，或翻到的那道一直没滚进屏幕：下一步按实际滚动位置算", async () => {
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
    if (interrupt === "timeout") env.advance(1100);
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

test("Esc 固定：站点自己已经处理了（放大图的 Esc，preventDefault）不重复关；带修饰键的 Esc 不管；做题快捷键关着、旧设置里存着关掉的开关，照样关", async () => {
  const env = await bootPage();
  const close = env.element("div", "close", env.element("div", "image-preview-operations", env.element("app-image-preview")));
  press(env, { ...ESC, defaultPrevented: true });
  assert.equal(close.clicks, 0);

  assert.equal(press(env, { ...ESC, shiftKey: true }).defaultPrevented, false);
  assert.equal(close.clicks, 0);

  env.applySettings(withShortcuts({ question: false, escape: false }));
  assert.equal(press(env, ESC).defaultPrevented, true);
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
  ready(env);
  pick(env, q.text);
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
  ready(env);
  env.hover(20, 100, q.text);
  pick(env, q.text);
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
        pick(env, qs[1].text);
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

/* ── 按钮键位提示（ADR 0005 补充，2026-12-08）：鼠标停在题目快捷键对应的按钮上时，悬停说明后面跟一个小按键框 ──
   收藏、草稿、标记本题：粉笔悬停时在 body 下插 div.tooltip（2026-12-08 真实解析页），用 body:has(<按钮>:hover) > .tooltip::before 画。
   解析折叠箭头、答题卡：粉笔没有说明，包装层在按钮自己（答题卡是外层）的伪元素上照粉笔的样子补一个。
   提示只靠单独一条 <style data-fenbi-wrapper="key-hints">。测试环境不算样式，这里读出样式里的规则来断言。 */

const keyHintStyle = (env) => env.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "key-hints");

/** key-hints 样式里的淡入：系统没开「减少动态效果」时才有 @keyframes。 */
const FADE_IN = /@media \(prefers-reduced-motion: no-preference\) \{ @keyframes ([\w-]+) \{ from \{ opacity: 0; \} \} \}/;

/** key-hints 样式拆成普通规则（不含淡入那段 @media）：{ selectors: [...], body: "声明原文" }。 */
function hintRules(env) {
  const css = (keyHintStyle(env)?.textContent ?? "").replace(FADE_IN, "");
  return css.split("}").map((s) => s.trim()).filter(Boolean).map((chunk) => {
    const at = chunk.indexOf("{");
    return { selectors: chunk.slice(0, at).split(",").map((s) => s.trim()), body: chunk.slice(at + 1) };
  });
}

/** CSS 字符串字面量 → 文字（只处理反斜杠转义）。 */
const cssText = (literal) => literal.slice(1, -1).replace(/\\(.)/g, "$1");

/** 鼠标停在哪个按钮上、说明后面跟什么键：{ collect: { scope, key } …}；scope 是按钮所在的那道题的选择器。 */
function hintKeys(env) {
  const out = {};
  for (const rule of hintRules(env)) {
    const content = /content:\s*("(?:[^"\\]|\\.)*")/.exec(rule.body);
    if (!content) continue;
    for (const selector of rule.selectors) {
      const m = /^body:has\((\S+) \.title-right \.(collect|draft|mark):hover\) > \.tooltip::before$/.exec(selector);
      if (m) out[m[2]] = { scope: m[1], key: cssText(content[1]) };
    }
  }
  return out;
}

const ARROW_TIP = /^(\S+) app-result-common \.result-common-container:has\(> \.toggle-btn:hover\) > \.toggle-btn(\.toggle-btn-active)?::(before|after)$/;
const CARD_TIP = /^app-answer-card \.answer-card-content:has\(> \.answer-card-tag:hover\)::(before|after)$/;

/** 补出来的说明：{ solution: { scope, expanded, collapsed, key }, answerCard: { label, key } }。
    说明框（::before）里写着动作名和键（键只是占位，撑出按键框的位置），按键框（::after）盖在那个键上。 */
function hintTips(env) {
  const out = {};
  for (const rule of hintRules(env)) {
    const content = /content:\s*("(?:[^"\\]|\\.)*")/.exec(rule.body);
    if (!content) continue;
    const text = cssText(content[1]);
    for (const selector of rule.selectors) {
      const arrow = ARROW_TIP.exec(selector);
      if (arrow) (out.solution ??= { scope: arrow[1] })[arrow[3] === "after" ? "key" : arrow[2] ? "collapsed" : "expanded"] = text;
      const card = CARD_TIP.exec(selector);
      if (card) (out.answerCard ??= {})[card[1] === "after" ? "key" : "label"] = text;
    }
  }
  return out;
}

/** 某条规则的声明：{ 属性: 值 }（值里不含分号）。 */
function hintDeclarations(env, selector) {
  const rule = hintRules(env).find((r) => r.selectors.includes(selector));
  assert.ok(rule, `样式里要有 ${selector}`);
  return Object.fromEntries(rule.body.split(";").map((d) => d.trim()).filter(Boolean)
    .map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]));
}

/** 某条规则 0.2 秒淡入（和粉笔的说明一样），动画只在系统没开「减少动态效果」时有定义（DESIGN.md）。 */
function assertFadeIn(env, decls, label) {
  const name = /^([\w-]+)\s+0\.2s/.exec(decls.animation ?? "")?.[1];
  assert.ok(name, `${label}：0.2 秒淡入`);
  assert.equal(FADE_IN.exec(keyHintStyle(env).textContent)?.[1], name, `${label}：开了「减少动态效果」时直接出现`);
}

test("按钮键位提示：默认设置下鼠标停在收藏 / 草稿 / 标记本题上，粉笔说明后面跟 S / D / M；每个选择器都带 :has()，老内核整条丢掉；粉笔的元素只动说明框的排法", async () => {
  for (const platform of ["MacIntel", "Win32"]) {
    const env = await bootPage({ url: SOLUTION, settings: DEFAULT_SETTINGS, platform });
    readingPage(env);
    ready(env);
    assert.deepEqual(
      hintKeys(env),
      { collect: { scope: "app-ti", key: "S" }, draft: { scope: "app-ti", key: "D" }, mark: { scope: "app-ti", key: "M" } },
      `${platform}：题目定位是「鼠标」，每道题的按钮都带键`,
    );
    const rules = hintRules(env);
    for (const rule of rules) {
      for (const selector of rule.selectors) {
        assert.match(selector, /:has\(/, `${platform}：${selector} 带 :has()`);
        assert.match(selector, /(> \.tooltip|::before|::after)$/, `${platform}：只画伪元素、只改粉笔说明框的排法 ${selector}`);
      }
    }
    const box = rules.find((rule) => rule.selectors.every((s) => s.endsWith("> .tooltip")));
    assert.ok(box, `${platform}：说明框排成一行`);
    assert.match(box.body, /display:\s*flex/);
    assert.match(box.body, /flex-direction:\s*row-reverse/, `${platform}：::before 排到说明文字后面`);
    assert.deepEqual(env.network, [], "不联网");
  }
});

test("按钮键位提示：改了键，说明跟着变，写法和设置页面一样（mac ⇧S、Windows / Linux Shift+S）；设置推过来当场重写", async () => {
  /** 默认设置改几个键，mac 和 Windows 可以填不同的键（withShortcuts 两边填一样的）。 */
  const withPlatformKeys = (changes) => {
    const all = structuredClone(DEFAULT_SETTINGS.shortcuts.keys);
    Object.assign(all, changes);
    return { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, keys: all } };
  };
  const changed = withPlatformKeys({
    collect: { mac: "Shift+KeyS", win: "Shift+KeyS" },
    flag: { mac: "Backslash", win: "Alt+KeyF" },
    solution: { mac: "Shift+KeyE", win: "Shift+KeyE" },
    answerCard: { mac: "KeyQ", win: "Alt+KeyQ" },
  });
  for (const [platform, collect, mark, solution, card] of [["MacIntel", "⇧S", "\\", "⇧E", "Q"], ["Win32", "Shift+S", "Alt+F", "Shift+E", "Alt+Q"]]) {
    const env = await bootPage({ url: SOLUTION, settings: DEFAULT_SETTINGS, platform });
    readingPage(env);
    ready(env);
    assert.equal(hintKeys(env).collect.key, "S");
    env.applySettings(changed); // 设置页面保存后 Rust 推过来
    const now = hintKeys(env);
    assert.deepEqual([now.collect.key, now.draft.key, now.mark.key], [collect, "D", mark], platform);
    const tips = hintTips(env);
    assert.deepEqual(
      [tips.solution.expanded, tips.solution.collapsed, tips.solution.key, tips.answerCard.label, tips.answerCard.key],
      [`收起解析\u2003${solution}`, `展开解析\u2003${solution}`, solution, `答题卡\u2003${card}`, card],
      `${platform}：补出来的说明里占位的键和按键框一起变`,
    );
  }
});

test("按钮键位提示：键是「未设置」的动作，它的按钮不带键（粉笔有说明的照原样，补的说明不补）；五个都未设置就一条规则都不留", async () => {
  const env = await bootPage({ url: SOLUTION, settings: withShortcuts({ locate: "mouse" }, { draft: "", solution: "" }) });
  readingPage(env);
  ready(env);
  assert.deepEqual(Object.keys(hintKeys(env)).sort(), ["collect", "mark"]);
  assert.deepEqual(Object.keys(hintTips(env)), ["answerCard"], "箭头不补说明");
  assert.doesNotMatch(keyHintStyle(env).textContent, /未设置|\.draft|toggle-btn/, "草稿的说明照粉笔原样");
  env.applySettings(withShortcuts({ locate: "mouse" }, { draft: "", collect: "", flag: "", solution: "", answerCard: "" }));
  assert.equal(keyHintStyle(env).textContent, "", "说明框也不改成一行");
});

test("按钮键位提示：关掉做题快捷键，样式清空、说明照粉笔原样；重开就回来；关着启动、收到设置推送之前都不插样式", async () => {
  const env = await bootPage({ url: SOLUTION, settings: MOUSE });
  readingPage(env);
  ready(env);
  const all = (e) => [...Object.keys(hintKeys(e)), ...Object.keys(hintTips(e))].sort();
  const FIVE = ["answerCard", "collect", "draft", "mark", "solution"];
  assert.deepEqual(all(env), FIVE);
  env.applySettings(withShortcuts({ locate: "mouse", question: false }));
  assert.equal(keyHintStyle(env).textContent, "");
  env.applySettings(MOUSE);
  assert.deepEqual(all(env), FIVE, "重开");

  const off = await bootPage({ url: SOLUTION, settings: withShortcuts({ locate: "mouse", question: false }) });
  readingPage(off);
  ready(off);
  assert.equal(keyHintStyle(off), undefined, "关着启动时不插");
  const early = await bootPage({ url: SOLUTION, settings: MOUSE, pushed: false });
  readingPage(early);
  ready(early);
  assert.equal(keyHintStyle(early), undefined, "按键还不管用时不提示键");
  early.applySettings(MOUSE);
  assert.deepEqual(all(early), FIVE, "收到推送就画");
});

test("按钮键位提示：题目定位选「当前题」时只有焦点环那道题的按钮带键（按键只作用在那道），解析折叠箭头也是；换回「鼠标」每道都带", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  assert.deepEqual(boxes(qs), [null, "on", null]);
  const scopes = () => [...new Set([...Object.values(hintKeys(env)), hintTips(env).solution].map(({ scope }) => scope))];
  assert.deepEqual(scopes(), ["app-ti[data-fenbi-current]"]);
  assert.equal(Object.keys(hintKeys(env)).length, 3);
  assert.ok(hintTips(env).answerCard, "答题卡只有一张，照样带键");
  env.applySettings(MOUSE);
  assert.deepEqual(scopes(), ["app-ti"]);
});

test("按钮键位提示：解析折叠箭头补一个说明，跟着状态写——展开着「收起解析」、折叠着「展开解析」，后面跟 E；往左弹、淡入", async () => {
  for (const platform of ["MacIntel", "Win32"]) {
    const env = await bootPage({ url: SOLUTION, settings: DEFAULT_SETTINGS, platform });
    readingPage(env);
    ready(env);
    assert.deepEqual(
      hintTips(env).solution,
      { scope: "app-ti", expanded: "收起解析\u2003E", collapsed: "展开解析\u2003E", key: "E" },
      `${platform}：题目定位是「鼠标」，每道题的箭头都带键`,
    );
  }
  const env = await bootPage({ url: SOLUTION, settings: DEFAULT_SETTINGS });
  readingPage(env);
  ready(env);
  const host = "app-ti app-result-common .result-common-container:has(> .toggle-btn:hover) > .toggle-btn";
  const tip = hintDeclarations(env, host + "::before");
  assert.equal(tip.position, "absolute");
  assert.equal(tip["pointer-events"], "none", "说明不挡鼠标");
  // 往左弹：解析折叠后粉笔把箭头所在那一块缩到 60px 高、裁掉超出的，箭头下面只剩 9px，往下弹会被裁掉
  assert.equal(tip.right, "calc(100% + 5px)", "在箭头左边，小三角的尖离箭头 5px");
  assert.equal(tip.top, "4px", "和 28px 高的箭头图标上下居中（说明框 20px 高）");
  assert.match(tip["border-right"], /^5px solid transparent$/, "小三角画在透明的右边框里");
  assert.match(tip.background, /^conic-gradient\(from 225deg at 100% 50%, #f1f4ff /, "小三角朝右，指着箭头");
  assert.match(tip.background, /, #f1f4ff padding-box$/, "粉笔说明的底色");
  assert.equal(tip.color, "#5e6d8c", "粉笔说明的字色");
  assert.equal(tip["z-index"], "160", "粉笔说明的层级");
  assertFadeIn(env, tip, "说明框");
  const key = hintDeclarations(env, host + "::after");
  assert.equal(key.background, "#f1f4ff", "按键框铺说明的底色，盖住框里占位的键");
  assert.equal(key.border, "1px solid rgba(94, 109, 140, 0.35)", "和三个按钮说明里的按键框一样");
  assert.equal(key.right, "calc(100% + 17px)", "按键框让过小三角 5px，右边离说明框 7px，和三个按钮的说明一样");
  assert.equal(key.top, "6px", "和说明的字在同一行");
  assert.equal(key["pointer-events"], "none");
  assertFadeIn(env, key, "按键框");
});

test("按钮键位提示：答题卡补一个说明「答题卡 A」，往上弹、贴着标签露出来的部分；不分题目定位（答题卡只有一个）", async () => {
  for (const settings of [DEFAULT_SETTINGS, BASE]) {
    const env = await bootPage({ url: SOLUTION, settings });
    readingPage(env);
    ready(env);
    assert.deepEqual(hintTips(env).answerCard, { label: "答题卡\u2003A", key: "A" }, settings.shortcuts.locate);
  }
  const env = await bootPage({ url: SOLUTION, settings: DEFAULT_SETTINGS });
  readingPage(env);
  ready(env);
  const host = "app-answer-card .answer-card-content:has(> .answer-card-tag:hover)";
  const tip = hintDeclarations(env, host + "::before");
  assert.equal(tip.position, "absolute");
  assert.equal(tip["pointer-events"], "none");
  assert.match(tip.bottom, /^calc\(100% \+ \d+px\)$/, "在答题卡上方（答题卡贴着窗口底边）");
  assert.match(tip["border-bottom"], /transparent/, "小三角画在透明的下边框里，朝下");
  assert.match(tip.background, /^conic-gradient\(from -45deg at 50% 100%, #f1f4ff /, "小三角朝下，指着标签");
  assert.match(tip.background, /, #f1f4ff padding-box$/, "粉笔说明的底色");
  assertFadeIn(env, tip, "说明框");
  const key = hintDeclarations(env, host + "::after");
  assert.equal(key.background, "#f1f4ff");
  assertFadeIn(env, key, "按键框");
});

test("question-actions.js：IPC 只许 page_hint，不碰存储", () => {
  const read = (file) => readFileSync(path.join(REPO_ROOT, file), "utf8");
  const source = read("page/question-actions.js");
  // 唯一的 IPC 是经页面运行时往工具栏报一句话（runtime.hint 只发 page_hint，page-runtime.test.mjs 锁住），自己不直接调 invoke
  assert.deepEqual(Array.from(source.matchAll(/\.invoke\(([^,)]*)/g), (m) => m[1]), []);
  assert.match(source, /runtime\.hint\b/);
  for (const forbidden of ["localStorage", "sessionStorage", "fetch(", "XMLHttpRequest", "innerHTML", "textContent ="]) {
    if (forbidden === "textContent =") {
      assert.equal((source.match(/textContent =/g) || []).length, 0, "样式经页面运行时写");
      assert.deepEqual(
        Array.from(source.matchAll(/runtime\.style\(([^,)]*)/g), (m) => m[1]),
        ['"question-actions"', '"key-hints"'],
        "写进页面的只有两条样式：scroll-margin 和焦点环那条、按钮键位提示那条",
      );
      continue;
    }
    assert.ok(!source.includes(forbidden), `question-actions.js 不该用 ${forbidden}`);
  }
});
