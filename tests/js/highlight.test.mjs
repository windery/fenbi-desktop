/* 做题页划词标记：执行真实的 highlight.js，断言高亮登记表、事件拦没拦、存了什么、有没有联网或写站点存储。
   harness 没有渲染，看不到底色；颜色真不真、悬停下划线显不显示，按 CONTRIBUTING.md 在真实做题页核对。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { bootHighlight, DEFAULT_SETTINGS, fixture, marksBackend, practiceOfLocation, press } from "../support/boot.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MARKS = ["fenbi-mark-1", "fenbi-mark-2", "fenbi-mark-3"];
const PRACTICE = "exercise:1_3e_2k95rs8";

const H = { code: "KeyH", key: "h" };
const V = { code: "KeyV", key: "v" };
const C = { code: "KeyC", key: "c" };
const SHIFT_DELETE = { code: "Delete", key: "Delete", shiftKey: true };
const SHIFT_BACKSPACE = { code: "Backspace", key: "Backspace", shiftKey: true };
/* 清除本题标记的默认键：mac Shift+⌫（harness 默认是 mac），Windows / Linux Shift+Delete（shortcuts.js 的快捷键表）。 */
const CLEAR = SHIFT_BACKSPACE;
/* 撤销上一步划词标记、系统复制键（harness 默认是 mac）。 */
const UNDO = { code: "KeyZ", key: "z", metaKey: true };
const COPY = { code: "KeyC", key: "c", metaKey: true };

/** 默认设置上改几项划词设置。 */
function withHighlight(changes) {
  return { ...DEFAULT_SETTINGS, highlight: { ...DEFAULT_SETTINGS.highlight, ...changes } };
}
const KEY_MODE = withHighlight({ mode: "key" });

/** 默认设置上改几个快捷键（两个平台一样）。 */
function withKeys(changes, base = DEFAULT_SETTINGS) {
  const keys = { ...base.shortcuts.keys };
  for (const [id, key] of Object.entries(changes)) keys[id] = { mac: key, win: key };
  return { ...base, shortcuts: { ...base.shortcuts, keys } };
}

/** 两道题、每道题一段 20 个字的文字；返回各自的题目容器、段落和文字节点。
 * 测试里第 1 题画在 y < 90、第 2 题画在下面：右键没指定命中元素时，按 y 取那道题的段落（真浏览器里就是点中的元素）。 */
async function practicePage(overrides) {
  const env = await bootHighlight(overrides);
  const q1 = env.element("app-ti", "question-multiple");
  const q2 = env.element("app-ti", "question-multiple");
  // 解析页上题目是选择题组件（app-solution-choice）画的，划词只在它里面生效
  const review = /\/ti\/exam\/solution\//.test(env.location.pathname);
  const p1 = env.element("p", "", review ? env.element("app-solution-choice", "", q1) : q1);
  const p2 = env.element("p", "", review ? env.element("app-solution-choice", "", q2) : q2);
  const contextMenu = env.contextMenu;
  env.contextMenu = (x, y, partial = {}) => contextMenu(x, y, { target: y < 90 ? p1 : p2, ...partial });
  return { env, q1, q2, p1, p2, t1: env.textNode(p1), t2: env.textNode(p2) };
}

const writes = (env) => env.calls.filter((c) => c.command === "write_practice_marks");

/** 站点 SPA 换了一页：摘掉上一页的题目（old），画出 count 道新题，每道一段 20 个字。 */
function renderQuestions(env, old = [], count = 2) {
  for (const q of old) if (q.parentNode) env.remove(q);
  const questions = [];
  const texts = [];
  for (let i = 0; i < count; i++) {
    const q = env.element("app-ti", "question-multiple");
    questions.push(q);
    texts.push(env.textNode(env.element("p", "", q)));
  }
  return { questions, texts };
}

const at = (left, top) => [{ left, top, right: left + 50, bottom: top + 20 }];

/** 屏幕上看得见的标记：每种颜色几处。样式清空时（隐藏、关掉划词）一处都看不见，登记表里的照旧在。 */
function counts(env) {
  const style = markStyle(env);
  if (style && style.textContent === "") return MARKS.map(() => 0);
  return MARKS.map((name) => env.markCount(name));
}

function markStyle(env) {
  return env.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "highlight") ?? null;
}

/* ── 松手即标记（默认） ─────────────────────────────────── */

test("拖选题目文字松手：标成第 1 种颜色，取消选区，吞掉紧跟着的那次 click（不误选选项）", async () => {
  const { env, t1 } = await practicePage();

  const { click } = env.drag(t1, 0, 5, at(10, 10));

  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.equal(env.selection.rangeCount, 0, "不取消选区，蓝色选中态会盖住底色");
  assert.equal(click.defaultPrevented, true);
  assert.equal(click.immediatePropagationStopped, true, "站点在选项上的点击处理不能收到这次 click");
  const style = markStyle(env);
  assert.ok(style, "要往页面加一条 ::highlight() 样式");
  for (const name of [...MARKS, "fenbi-mark-hover"]) assert.match(style.textContent, new RegExp(`::highlight\\(${name}\\)`));
});

test("单击选项（没有选区）：不标，click 照常交给站点；拖选标完之后的下一次单击也照常", async () => {
  const { env, t1 } = await practicePage();
  env.mouseDown();
  env.mouseUp();
  const plain = env.click();
  assert.equal(plain.defaultPrevented, false);
  assert.equal(plain.propagationStopped, false);
  assert.deepEqual(counts(env), [0, 0, 0]);

  env.drag(t1, 0, 5, at(10, 10));
  env.mouseDown();
  env.mouseUp();
  const next = env.click();
  assert.equal(next.defaultPrevented, false, "上一次拖选的吞 click 不能留到下一次单击");
});

test("右键松开（button 2）不标", async () => {
  const { env, t1 } = await practicePage();
  env.select(t1, 0, 5, at(10, 10));
  env.mouseUp(0, 0, { button: 2 });
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(env.selection.rangeCount, 1);
});

test("重新拖选已标的同一段：不重复登记", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.drag(t1, 0, 5, at(10, 10));
  assert.deepEqual(counts(env), [1, 0, 0]);
});

test("焦点在输入框 / 文本框 / 可编辑区域里拖选：不标，click 照常", async () => {
  for (const make of [
    (env) => Object.assign(env.element("input"), { type: "text" }),
    (env) => env.element("textarea", "solution-note-editor"),
    (env) => Object.assign(env.element("div"), { isContentEditable: true }),
  ]) {
    const { env, t1 } = await practicePage();
    const field = make(env);
    env.focus(field);
    const { click } = env.drag(t1, 0, 5, at(10, 10));
    assert.deepEqual(counts(env), [0, 0, 0], `${field.tagName} 里选字不能被标`);
    assert.equal(click.defaultPrevented, false);
  }
});

test("焦点停在选项的单选框上（选完答案）：照样能标", async () => {
  const { env, t1 } = await practicePage();
  env.focus(Object.assign(env.element("input", "option-radio"), { type: "radio" }));
  env.drag(t1, 0, 5, at(10, 10));
  assert.deepEqual(counts(env), [1, 0, 0]);
});

test("从一道题拖选到另一道题、全选或两端在题外：不标、选区留着、click 照常", async () => {
  for (const [from, to] of [
    ["t1", "t2"],
    ["outside", "outside2"],
    ["outside", "t1"],
    ["t1", "outside"],
  ]) {
    const page = await practicePage();
    const { env } = page;
    page.outside = env.textNode(env.element("p", ""));
    page.outside2 = env.textNode(env.element("p", ""));
    const { click } = env.drag(page[from], 2, 3, [...at(10, 10), ...at(10, 100)], page[to]);
    assert.deepEqual(counts(env), [0, 0, 0], `${from} → ${to}`);
    assert.equal(env.selection.rangeCount, 1, `${from} → ${to}`);
    assert.equal(click.defaultPrevented, false, `${from} → ${to}`);
  }
});

test("同一道题里跨几段文字拖选：照样能标", async () => {
  const { env, q1, t1 } = await practicePage();
  const later = env.textNode(env.element("p", "", q1));
  env.drag(t1, 2, 4, at(10, 10), later);
  assert.deepEqual(counts(env), [1, 0, 0]);
});

test("不是做题页：拖选不标、不加样式、click 照常", async () => {
  for (const url of [
    "https://www.fenbi.com/spa/tiku/guide/catalog",
    "https://spa.fenbi.com/ti/exam/report/1_3e_2k963k2",
    // 只认 spa.fenbi.com：别的粉笔子域上同样的路径不算
    "https://www.fenbi.com/ti/exam/exercise/1_3e_2k95rs8",
    "https://fenbi.com/ti/memorize/1_3e_2k96k2k",
    // 路径必须正好是一个 id
    "https://spa.fenbi.com/ti/exam/exercise/",
    "https://spa.fenbi.com/ti/memorize/",
    "https://spa.fenbi.com/ti/exam/exercise/1_3e_2k95rs8/report",
    "https://spa.fenbi.com/ti/memorize/1_3e_2k96k2k/extra/",
  ]) {
    const { env, t1 } = await practicePage({ url });
    const { click } = env.drag(t1, 0, 5, at(10, 10));
    assert.deepEqual(counts(env), [0, 0, 0], url);
    assert.equal(markStyle(env), null, url);
    assert.equal(click.defaultPrevented, false, url);
    assert.equal(env.selection.rangeCount, 1, `${url}：选区原样留着`);
    assert.equal(press(env, V).defaultPrevented, false, `${url}：快捷键也不拦`);
  }
});

test("做题页地址允许结尾的 / 和查询串；背题页也是做题页", async () => {
  for (const url of [
    "https://spa.fenbi.com/ti/exam/exercise/1_3e_2k95rs8/",
    "https://spa.fenbi.com/ti/exam/exercise/1_3e_2k95rs8/?routecs=syzc",
    "https://spa.fenbi.com/ti/memorize/1_3e_2k96k2k?x=1",
  ]) {
    const { env, t1 } = await practicePage({ url });
    env.drag(t1, 0, 5, at(10, 10));
    assert.deepEqual(counts(env), [1, 0, 0], url);
  }
});

/* ── 右键删除、Shift+右键换色 ─────────────────────────────── */

test("右键点一处标记：只删这一处，不弹菜单；不在标记上的右键照常", async () => {
  const { env, t1, t2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.drag(t2, 0, 5, at(10, 100));

  const miss = env.contextMenu(500, 500);
  assert.equal(miss.defaultPrevented, false, "不在标记上：菜单照常");
  assert.deepEqual(counts(env), [2, 0, 0]);

  env.hover(20, 105);
  const hit = env.contextMenu(20, 105);
  assert.equal(hit.defaultPrevented, true, "在标记上：不弹菜单");
  assert.equal(hit.propagationStopped, true);
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.equal(env.markCount("fenbi-mark-hover"), 0, "删掉的那处不能还挂着悬停样式");
});

test("Shift+右键点一处标记：这一处 3 种颜色循环，不弹菜单", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  for (const expected of [[0, 1, 0], [0, 0, 1], [1, 0, 0]]) {
    const event = env.contextMenu(20, 15, { shiftKey: true });
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(counts(env), expected);
  }
});

/* ── 快捷键：切换标记颜色、显示 / 隐藏 ─────────────────────────── */

test("切换标记颜色键（默认 C）：之后新标的用下一种颜色，已有的不变；带修饰键不算", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 3, at(10, 10));
  assert.equal(press(env, C).defaultPrevented, true);
  env.drag(t1, 4, 8, at(80, 10));
  assert.deepEqual(counts(env), [1, 1, 0]);

  for (const mod of ["metaKey", "ctrlKey", "altKey", "shiftKey"]) {
    assert.equal(press(env, { ...C, [mod]: true }).defaultPrevented, false, `${mod}+C 是别人的键（Cmd+C 复制）`);
  }
  press(env, C);
  env.drag(t1, 9, 12, at(150, 10));
  assert.deepEqual(counts(env), [1, 1, 1]);
  press(env, C);
  env.drag(t1, 13, 15, at(220, 10));
  assert.deepEqual(counts(env), [2, 1, 1], "3 种颜色循环");
});

test("显示 / 隐藏键（默认 V）：一键藏起全部标记、数据留着，再按恢复；藏着时右键、换色、清本题、撤销都不生效", async () => {
  const { env, q1, t1, t2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.contextMenu(20, 15, { shiftKey: true });
  env.drag(t2, 0, 5, at(10, 100));

  assert.equal(press(env, V).defaultPrevented, true);
  assert.deepEqual(counts(env), [0, 0, 0], "隐藏 = 清掉 ::highlight() 样式");
  assert.equal(env.contextMenu(20, 15).defaultPrevented, false, "藏着时右键照常弹菜单");
  assert.equal(press(env, C).defaultPrevented, false);
  env.hover(300, 40, q1);
  assert.equal(press(env, CLEAR).defaultPrevented, false);
  assert.equal(press(env, UNDO).defaultPrevented, false);

  press(env, V);
  assert.deepEqual(counts(env), [1, 1, 0], "再按恢复，原来的颜色都在");
});

test("快捷键在设置页面改了立即生效：新键管用、旧键不再拦", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.applySettings(withKeys({ toggleMarks: "Alt+Shift+KeyM", nextColor: "F2" }));

  assert.equal(press(env, V).defaultPrevented, false);
  assert.equal(press(env, C).defaultPrevented, false);
  assert.equal(press(env, { code: "KeyM", key: "M", altKey: true, shiftKey: true }).defaultPrevented, true);
  assert.deepEqual(counts(env), [0, 0, 0]);
  press(env, { code: "KeyM", key: "M", altKey: true, shiftKey: true });
  assert.equal(press(env, { code: "F2", key: "F2" }).defaultPrevented, true);
  env.drag(t1, 6, 9, at(80, 10));
  assert.deepEqual(counts(env), [1, 1, 0]);
});

test("焦点在输入框里：显示 / 隐藏、切换标记颜色键都不拦（照常打字）", async () => {
  const { env } = await practicePage();
  const field = Object.assign(env.element("input"), { type: "text" });
  env.focus(field);
  for (const key of [V, C]) assert.equal(press(env, { ...key, target: field }).defaultPrevented, false);
});

/* ── 设置：总开关、颜色、标记方式 ─────────────────────────── */

test("总开关关掉：已有标记藏起，拖选、右键、快捷键都不生效；再打开恢复", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));

  env.applySettings(withHighlight({ enabled: false }));
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(env.drag(t1, 6, 9, at(80, 10)).click.defaultPrevented, false);
  assert.equal(env.contextMenu(20, 15).defaultPrevented, false);
  assert.equal(press(env, V).defaultPrevented, false);

  env.applySettings(DEFAULT_SETTINGS);
  assert.deepEqual(counts(env), [1, 0, 0]);
});

test("启动时总开关就是关的：什么都不加、不拦、不读存储", async () => {
  const { env, t1 } = await practicePage({ settings: withHighlight({ enabled: false }) });
  env.drag(t1, 0, 5, at(10, 10));
  assert.equal(markStyle(env), null);
  assert.deepEqual(env.invocations, []);
});

test("颜色在设置页面改了：样式立即换成新颜色", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  assert.match(markStyle(env).textContent, /fenbi-mark-1\) \{ background-color: #ffd8a8/);
  env.applySettings(withHighlight({ colors: ["#112233", "#445566", "#778899"] }));
  const css = markStyle(env).textContent;
  assert.match(css, /fenbi-mark-1\) \{ background-color: #112233/);
  assert.match(css, /fenbi-mark-3\) \{ background-color: #778899/);
});

test("「选中后按键标记」：拖选松手不标、click 照常；选中按标记键（默认 H）才标", async () => {
  const { env, t1 } = await practicePage({ settings: KEY_MODE });
  const { click } = env.drag(t1, 0, 5, at(10, 10));
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(click.defaultPrevented, false);

  const event = press(env, H);
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.equal(event.defaultPrevented, true);
  assert.equal(env.selection.rangeCount, 0);
});

test("「选中后按键标记」：鼠标停在标记上按 H 换色；重新选中同一段按 H 也换色", async () => {
  const { env, t1 } = await practicePage({ settings: KEY_MODE });
  env.select(t1, 0, 5, at(10, 10));
  press(env, H);
  env.hover(20, 15);
  press(env, H);
  assert.deepEqual(counts(env), [0, 1, 0]);
  env.select(t1, 0, 5, at(10, 10));
  press(env, H);
  assert.deepEqual(counts(env), [0, 0, 1]);
});

test("「选中后按键标记」：带 Cmd / Ctrl / Alt 的 H 不处理（Cmd+H 是系统的隐藏窗口）；松手即标记时 H 不拦", async () => {
  const keyMode = await practicePage({ settings: KEY_MODE });
  keyMode.env.select(keyMode.t1, 0, 5, at(10, 10));
  for (const mod of ["metaKey", "ctrlKey", "altKey"]) {
    assert.equal(press(keyMode.env, { ...H, [mod]: true }).defaultPrevented, false, mod);
  }
  assert.deepEqual(counts(keyMode.env), [0, 0, 0]);

  const release = await practicePage();
  release.env.select(release.t1, 0, 5, at(10, 10));
  assert.equal(press(release.env, H).defaultPrevented, false);
});

/* ── 悬停、清本题 ─────────────────────────────────────── */

test("悬停时这一处单独登记到 hover 高亮，移开就撤掉", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.hover(20, 15);
  assert.equal(env.markCount("fenbi-mark-hover"), 1);
  env.hover(500, 500);
  assert.equal(env.markCount("fenbi-mark-hover"), 0);
});

test("清除本题标记键（mac 默认 Shift+⌫、Windows 默认 Shift+Delete）：清掉鼠标所在那道题的全部标记，别的题不动", async () => {
  for (const [platform, key, other] of [["MacIntel", SHIFT_BACKSPACE, SHIFT_DELETE], ["Win32", SHIFT_DELETE, SHIFT_BACKSPACE]]) {
    const { env, q1, t1, t2 } = await practicePage({ platform });
    env.drag(t1, 0, 5, at(10, 10));
    env.drag(t1, 6, 9, at(80, 10));
    env.drag(t2, 0, 5, at(10, 100));

    env.hover(300, 40, q1);
    assert.equal(press(env, other).defaultPrevented, false, `${platform} 上 ${other.code} 不是默认键`);
    assert.deepEqual(counts(env), [3, 0, 0]);
    const event = press(env, key);

    assert.deepEqual(counts(env), [1, 0, 0], key.code);
    assert.equal(event.defaultPrevented, true);
  }
  // 设置里改了键位：按新的
  for (const key of [SHIFT_BACKSPACE]) {
    const { env, q1, t1, t2 } = await practicePage({ settings: withKeys({ clearQuestion: "Alt+KeyX" }) });
    env.drag(t1, 0, 5, at(10, 10));
    env.drag(t1, 6, 9, at(80, 10));
    env.drag(t2, 0, 5, at(10, 100));

    env.hover(300, 40, q1);
    assert.equal(press(env, key).defaultPrevented, false, "改了键位后旧键不拦");
    const event = press(env, { code: "KeyX", key: "x", altKey: true });

    assert.deepEqual(counts(env), [1, 0, 0]);
    assert.equal(event.defaultPrevented, true);
  }
});

test("Shift+Delete：鼠标不在任何一道题上就不动；没有任何标记时不拦", async () => {
  const { env, t1 } = await practicePage();
  assert.equal(press(env, CLEAR).defaultPrevented, false);
  env.drag(t1, 0, 5, at(10, 10));
  env.hover(300, 40, env.document.body);
  assert.equal(press(env, CLEAR).defaultPrevented, false);
  assert.deepEqual(counts(env), [1, 0, 0]);
});

test("站点改版、页面上找不到题目容器：照样能标，Shift+Delete 清掉本页全部标记", async () => {
  const env = await bootHighlight();
  const block = env.element("div", "renamed-question");
  const text = env.textNode(block);
  env.drag(text, 0, 5, at(10, 10));
  env.drag(text, 6, 9, at(80, 10));
  assert.deepEqual(counts(env), [2, 0, 0]);
  env.hover(300, 40, block);
  assert.equal(press(env, CLEAR).defaultPrevented, true);
  assert.deepEqual(counts(env), [0, 0, 0]);
});

test("鼠标移出内容区（到工具栏或窗口外）后：Shift+Delete 不清、不拦，悬停样式撤掉", async () => {
  for (const leave of ["leave", "blur"]) {
    const { env, q1, t1 } = await practicePage();
    env.drag(t1, 0, 5, at(10, 10));
    env.hover(20, 15, q1);
    assert.equal(env.markCount("fenbi-mark-hover"), 1);

    env[leave]();

    assert.equal(env.markCount("fenbi-mark-hover"), 0, `${leave}：悬停样式要撤掉`);
    for (const key of [SHIFT_DELETE, SHIFT_BACKSPACE]) assert.equal(press(env, key).defaultPrevented, false, leave);
    assert.deepEqual(counts(env), [1, 0, 0], leave);
  }
});

test("鼠标在内容区里移动时离开某个元素（relatedTarget 不为空）：悬停照旧", async () => {
  const { env, q1, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.hover(20, 15, q1);
  env.window.dispatch("mouseout", { relatedTarget: q1 });
  assert.equal(env.markCount("fenbi-mark-hover"), 1);
});

/* ── 换页、站点重绘 ───────────────────────────────────── */

test("站点换页（SPA 改地址）后不按任何键：鼠标一动、页面一滚或前进后退就清掉旧页面的标记", async () => {
  for (const nudge of ["hover", "scroll", "popstate"]) {
    const { env, t1 } = await practicePage();
    env.drag(t1, 0, 5, at(10, 10));
    env.history.pushState(null, "", "/ti/exam/solution/1_3e_2k963k2");
    if (nudge === "hover") env.hover(500, 500);
    else if (nudge === "scroll") env.scroll();
    else env.history.back(), env.history.forward();
    assert.deepEqual(counts(env), [0, 0, 0], `换页后 ${nudge} 就要清掉`);
  }
});

test("站点重绘一道题（换成新节点、文字一样）：标记按题内偏移重新画到新节点上", async () => {
  const { env, q1, t1 } = await practicePage();
  const second = env.element("p", "", q1);
  const later = env.textNode(second);
  env.drag(t1, 2, 4, at(10, 10), later);

  const fresh = env.document.createElement("p");
  const freshText = env.textNode(fresh);
  env.replace(second, fresh);
  const [stale] = env.highlights.get("fenbi-mark-1");
  assert.equal(stale.endContainer, q1, "前提：替身按 Chromium 把边界挪到了父节点，范围没塌");

  env.hover(500, 500);

  const [restored] = env.highlights.get("fenbi-mark-1");
  assert.equal(counts(env)[0], 1);
  assert.equal(restored.startContainer, t1);
  assert.equal(restored.startOffset, 2);
  assert.equal(restored.endContainer, freshText);
  assert.equal(restored.endOffset, 4);
});

test("站点重绘后文字变短、偏移对不上：那一条不画、不报错，存档里留着（不当成删掉）", async () => {
  const { env, q1, t1, t2 } = await practicePage();
  const para = env.element("p", "", q1);
  const tail = env.textNode(para);
  env.drag(tail, 10, 18, at(10, 10));
  env.drag(t2, 0, 5, at(10, 100));

  const shorter = env.document.createElement("p");
  env.textNode(shorter, 5);
  env.replace(para, shorter);
  env.hover(500, 500);

  assert.deepEqual(counts(env), [1, 0, 0]);
  await env.tick();
  // 第二笔写在第一笔回执之后才发，按那时的整份（重绘后对不上的那条已退回待恢复，排在后面）
  assert.deepEqual(env.store.get(PRACTICE), [[1, 0, 5, 0], [0, 30, 38, 0]], "对不上只是先不画，存档不动");
  env.drag(t2, 6, 9, at(80, 100));
  await env.tick();
  assert.deepEqual(env.store.get(PRACTICE), [[1, 0, 5, 0], [1, 6, 9, 0], [0, 30, 38, 0]], "之后的写入也把它带上");
  void t1;
});

test("浏览器不支持 CSS.highlights：功能整个不出现，不拦、不加样式、不调命令", async () => {
  const { env, t1 } = await practicePage({ highlights: false });
  const { click } = env.drag(t1, 0, 5, at(10, 10));
  assert.equal(click.defaultPrevented, false);
  assert.equal(markStyle(env), null);
  assert.equal(env.selection.rangeCount, 1, "选区原样留着");
  assert.deepEqual(env.invocations, []);
});

/* ── 按练习落盘 ───────────────────────────────────────── */

test("标记按练习存给 Rust：只存题号、题内偏移、颜色", async () => {
  const { env, q1, t1, t2 } = await practicePage();
  env.drag(t1, 2, 7, at(10, 10));
  press(env, C);
  env.drag(t2, 0, 5, at(10, 100));
  const later = env.textNode(env.element("p", "", q1));
  env.drag(t1, 15, 3, at(80, 10), later);
  await env.tick();

  assert.deepEqual(env.store.get(PRACTICE), [
    [0, 2, 7, 0],
    [1, 0, 5, 1],
    [0, 15, 23, 1],
  ]);
  assert.ok(
    writes(env).every((c) => Object.keys(c.args).join() === "practice,generation,marks" && c.args.practice === PRACTICE),
    "命令参数只有发起时的练习键（声明，Rust 按地址核对）、代次和数字"
  );
  assert.ok(env.calls.filter((c) => c.command === "read_practice_marks").every((c) => JSON.stringify(c.args) === JSON.stringify({ practice: PRACTICE })), "读只带练习键");
});

test("整段（元素边界）选区：按文字偏移存", async () => {
  const { env, q1 } = await practicePage();
  const para = env.element("p", "", q1);
  env.textNode(para, 6);
  env.textNode(para, 4);
  // 三击整段：起点 (p, 0)，终点 (p, 2)
  env.drag(para, 0, 2, at(10, 10));
  assert.deepEqual(env.store.get(PRACTICE), [[0, 20, 30, 0]], "第 1 题前面已经有 20 个字（practicePage 自带的那段）");
});

test("右键删除、Shift+右键换色都写回；删光了写空列表（Rust 删掉这份练习）", async () => {
  const { env, t1, t2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.drag(t2, 0, 5, at(10, 100));
  env.contextMenu(20, 15, { shiftKey: true });
  await env.tick();
  assert.deepEqual(env.store.get(PRACTICE), [[0, 0, 5, 1], [1, 0, 5, 0]]);
  env.contextMenu(20, 105);
  await env.tick();
  assert.deepEqual(env.store.get(PRACTICE), [[0, 0, 5, 1]]);
  env.contextMenu(20, 15);
  await env.tick();
  assert.equal(env.store.has(PRACTICE), false);
  assert.deepEqual(env.calls.at(-1), { command: "write_practice_marks", args: { practice: PRACTICE, generation: 1, marks: [] } });
});

test("重启应用回到同一份练习：题目画出来后标记按偏移恢复，颜色不变", async () => {
  const first = await practicePage();
  first.env.drag(first.t1, 2, 7, at(10, 10));
  first.env.contextMenu(20, 15, { shiftKey: true });
  first.env.drag(first.t2, 0, 5, at(10, 100));

  // 重启：同一份存档，新页面一开始还没有题目（站点稍后才画出来）
  const env = await bootHighlight({ store: first.env.store });
  assert.deepEqual(env.calls.map((c) => c.command), ["read_practice_marks"]);
  assert.deepEqual(env.calls[0].args, { practice: PRACTICE }, "只带练习键作声明：Rust 从地址认、不一致就拒");
  assert.deepEqual(counts(env), [0, 0, 0]);
  const q1 = env.element("app-ti");
  const q2 = env.element("app-ti");
  const t1 = env.textNode(env.element("p", "", q1));
  env.textNode(env.element("p", "", q2));
  env.advance(500);

  assert.deepEqual(counts(env), [1, 1, 0]);
  const [restored] = env.highlights.get("fenbi-mark-2");
  assert.equal(restored.startContainer, t1);
  assert.deepEqual([restored.startOffset, restored.endOffset], [2, 7]);

  // 恢复出来的标记照样能右键删
  env.rectsFor(t1, at(10, 10));
  assert.equal(env.contextMenu(20, 15, { target: t1.parentNode }).defaultPrevented, true);
  assert.deepEqual(env.store.get(PRACTICE), [[1, 0, 5, 0]]);
});

test("不同练习互不影响：换一份练习看不到上一份的标记，回来又有；练习和背题同 id 也分开", async () => {
  const { env, q1, q2, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));

  let page = [q1, q2];
  for (const route of ["/ti/exam/exercise/another", "/ti/memorize/1_3e_2k95rs8"]) {
    env.history.pushState(null, "", route);
    page = renderQuestions(env, page).questions;
    env.hover(500, 500);
    await env.tick();
    assert.deepEqual(counts(env), [0, 0, 0], route);
    assert.equal(env.calls.at(-1).command, "read_practice_marks", "换了练习就按新地址读");
  }

  env.history.pushState(null, "", "/ti/exam/exercise/1_3e_2k95rs8");
  const back = renderQuestions(env, page);
  env.rectsFor(back.texts[0], at(10, 10));
  env.hover(500, 500);
  await env.tick();
  assert.deepEqual(counts(env), [1, 0, 0], "回到原来的练习，标记还在");
  assert.equal(env.highlights.get("fenbi-mark-1").values().next().value.startContainer, back.texts[0], "画在新画出来的题目上");
  assert.deepEqual([...env.store.keys()], [PRACTICE]);
});

test("存档读回来之前就标了：和存着的合并后再写，不覆盖存着的", async () => {
  let release;
  const store = new Map([[PRACTICE, [[1, 0, 5, 2]]]]);
  const backend = marksBackend(store);
  const env = await bootHighlight({
    store,
    invoke(command, args, context) {
      if (command === "read_practice_marks") return new Promise((resolve) => (release = () => resolve(backend(command, args, context))));
      return backend(command, args, context);
    },
  });
  const q1 = env.element("app-ti");
  const q2 = env.element("app-ti");
  const t1 = env.textNode(env.element("p", "", q1));
  env.textNode(env.element("p", "", q2));
  env.drag(t1, 0, 3, at(10, 10));
  assert.deepEqual(store.get(PRACTICE), [[1, 0, 5, 2]], "读回来之前不写");

  release();
  await env.tick();

  assert.deepEqual(store.get(PRACTICE), [[0, 0, 3, 0], [1, 0, 5, 2]]);
  assert.deepEqual(counts(env), [1, 0, 1]);
});

test("「记住标记」关着：一条读写命令都不发，换页回来标记就没了", async () => {
  const store = new Map([[PRACTICE, [[0, 0, 5, 0]]]]);
  const { env, t1 } = await practicePage({ store, settings: withHighlight({ remember: false }) });
  env.advance(500);
  assert.deepEqual(counts(env), [0, 0, 0], "不读存着的");
  env.drag(t1, 6, 9, at(80, 10));
  env.contextMenu(90, 15, { shiftKey: true });
  assert.deepEqual(counts(env), [0, 1, 0]);
  env.history.pushState(null, "", "/ti/exam/exercise/another");
  env.hover(500, 500);
  env.history.back();
  env.hover(500, 500);
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.deepEqual(env.invocations, []);
  assert.deepEqual(store.get(PRACTICE), [[0, 0, 5, 0]], "存档原样");
});

test("「记住标记」中途打开：读回存着的，和页面上已有的合并写入", async () => {
  const store = new Map([[PRACTICE, [[1, 0, 5, 2]]]]);
  const { env, t1 } = await practicePage({ store, settings: withHighlight({ remember: false }) });
  env.drag(t1, 0, 3, at(10, 10));
  env.applySettings(DEFAULT_SETTINGS);
  await env.tick();
  assert.deepEqual(counts(env), [1, 0, 1]);
  assert.deepEqual(store.get(PRACTICE), [[0, 0, 3, 0], [1, 0, 5, 2]]);
});

test("设置页面清除全部标记后：当前页面画着的标记和待恢复的都清掉", async () => {
  const store = new Map([[PRACTICE, [[5, 0, 5, 0]]]]);
  const { env, t1 } = await practicePage({ store });
  env.drag(t1, 0, 5, at(10, 10));
  env.clearAll();
  assert.deepEqual(counts(env), [0, 0, 0]);
  env.advance(1000);
  env.hover(500, 500);
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(store.size, 0, "清完不再把旧的写回去");
});

test("不联网、不写站点的存储、不读选中的文字，只调按练习读写标记这两条命令", async () => {
  /* 替身的 Range / Selection 被 toString() 时直接抛错，读文字的实现会让这里失败。 */
  const { env, q1, t1, t2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.contextMenu(20, 15, { shiftKey: true });
  press(env, C);
  press(env, V);
  press(env, V);
  env.drag(t2, 0, 5, at(10, 100));
  env.contextMenu(20, 105);
  env.hover(300, 40, q1);
  press(env, CLEAR);

  assert.deepEqual(env.network, []);
  assert.deepEqual(env.beacons, []);
  assert.deepEqual(env.cookieWrites, []);
  assert.equal(env.localStorage.size, 0);
  assert.equal(env.sessionStorage.size, 0);
  assert.deepEqual(env.logs, []);
  assert.deepEqual([...new Set(env.invocations)].sort(), ["page_hint", "read_practice_marks", "write_practice_marks"]);
  for (const { args } of env.calls.filter((c) => c.command === "page_hint")) {
    assert.deepEqual(Object.keys(args).sort(), ["kind", "value"], "page_hint 只带固定的 kind 和一个小整数");
    assert.equal(typeof args.value, "number");
  }
});

/* ── 第 1 轮审查退回的守卫（WP-74） ─────────────────────── */

test("题目容器先挂上、文字后填（读盘时题目还在渲染）：期间一次都不写，文字到位后原色原位恢复", async () => {
  const store = new Map([[PRACTICE, [[0, 6, 15, 2]]]]);
  const env = await bootHighlight({ store, finished: false });
  const q1 = env.element("app-ti");
  const p = env.element("p", "", q1);
  env.applySettings(DEFAULT_SETTINGS); // 文档加载完成，开始读盘：这时第一题的容器在、文字还没有
  await env.tick();
  env.advance(3000);
  env.hover(500, 500);
  assert.deepEqual(writes(env), [], "文字没到之前不能判无效、不能写空");
  assert.deepEqual(store.get(PRACTICE), [[0, 6, 15, 2]]);

  const text = env.textNode(p);
  env.advance(500);
  assert.deepEqual(counts(env), [0, 0, 1], "原来的颜色");
  const [restored] = env.highlights.get("fenbi-mark-3");
  assert.equal(restored.startContainer, text);
  assert.deepEqual([restored.startOffset, restored.endOffset], [6, 15], "原来的位置");
  assert.deepEqual(writes(env), []);
  assert.deepEqual(store.get(PRACTICE), [[0, 6, 15, 2]]);
});

test("清除全部时还在路上的读盘结果：迟到了也不画出旧标记；下一次写只含清除之后新标的", async () => {
  const store = new Map([[PRACTICE, [[0, 0, 5, 1]]]]);
  const backend = marksBackend(store);
  let release;
  const env = await bootHighlight({
    store,
    finished: false,
    invoke(command, args, context) {
      // Rust 已经把旧档读出来了，回复还没交到页面
      if (command === "read_practice_marks") {
        const reply = backend(command, args, context);
        return new Promise((resolve) => (release = () => resolve(reply)));
      }
      return backend(command, args, context);
    },
  });
  const t1 = env.textNode(env.element("p", "", env.element("app-ti")));
  env.applySettings(DEFAULT_SETTINGS);
  env.clearAll();
  release();
  await env.tick();
  env.advance(1000);
  assert.deepEqual(counts(env), [0, 0, 0], "迟到的旧读盘结果不能复活旧标记");

  env.drag(t1, 6, 9, at(80, 10));
  assert.deepEqual(store.get(PRACTICE), [[0, 6, 9, 0]], "下一次写只含新标记");
  assert.equal(writes(env).at(-1).args.generation, store.generation, "写入带清除之后的新代次");
});

test("清除全部之前发出、之后才到的写入：按旧代次被拒，界面和磁盘都保持清空；之后的写入照常", async () => {
  const store = new Map();
  const backend = marksBackend(store);
  const held = [];
  const env = await bootHighlight({
    store,
    invoke(command, args, context) {
      if (command === "write_practice_marks") {
        return new Promise((resolve, reject) => held.push(() => backend(command, args, context).then(resolve, reject)));
      }
      return backend(command, args, context);
    },
  });
  const t1 = env.textNode(env.element("p", "", env.element("app-ti")));
  env.drag(t1, 0, 5, at(10, 10));
  env.clearAll();
  held.shift()();
  await env.tick();
  assert.equal(store.size, 0, "旧写入不能把清掉的标记写回磁盘");
  assert.deepEqual(counts(env), [0, 0, 0]);

  env.drag(t1, 6, 9, at(80, 10));
  held.shift()();
  await env.tick();
  assert.deepEqual(store.get(PRACTICE), [[0, 6, 9, 0]]);
});

test("右键点在盖住标记的弹层按钮上（或点中别的题）：不删、不换色背后的标记，菜单照常", async () => {
  const { env, t1, p1, p2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  const layer = env.element("div", "buy-member-app buy-member-app-popup");
  const button = env.element("button", "", layer);
  for (const target of [button, layer, p2]) {
    for (const shiftKey of [false, true]) {
      const event = env.contextMenu(20, 15, { target, shiftKey });
      assert.equal(event.defaultPrevented, false, `${target.tagName} shift=${shiftKey}：菜单照常`);
      assert.equal(event.propagationStopped, false);
    }
  }
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.deepEqual(env.store.get(PRACTICE), [[0, 0, 5, 0]], "落盘的也没动");

  // 弹层就在题目里面（站点在题目里弹的浮层）也一样
  const inner = env.element("div", "", p1);
  inner.setAttribute("role", "dialog");
  assert.equal(env.contextMenu(20, 15, { target: env.element("button", "", inner) }).defaultPrevented, false);
  assert.deepEqual(counts(env), [1, 0, 0]);

  // 草稿纸（<app-draft>，挂在题目里、整幅盖在题干上）也算：在草稿纸上右键不删底下题干的标记（WP-96）
  const draft = env.element("app-draft", "", p1);
  assert.equal(env.contextMenu(20, 15, { target: env.element("canvas", "", draft) }).defaultPrevented, false);
  assert.deepEqual(counts(env), [1, 0, 0]);

  // 真点在这道题的文字上：照常删
  assert.equal(env.contextMenu(20, 15, { target: p1 }).defaultPrevented, true);
  assert.deepEqual(counts(env), [0, 0, 0]);
});

test("焦点在站点弹层里（对话框、弹窗）：V / C / 标记键 / Shift+Delete 都不拦，按键照常交给弹层", async () => {
  const { env, q1, t1 } = await practicePage({ settings: KEY_MODE });
  env.select(t1, 0, 5, at(10, 10));
  press(env, H);
  env.hover(20, 15, q1);
  const dialog = env.element("div");
  dialog.setAttribute("aria-modal", "true");
  for (const layer of [env.element("div", "login-web-modal"), env.element("fb-qrcode-login-modal"), env.element("dialog"), dialog]) {
    const button = env.element("button", "", layer);
    env.focus(button);
    for (const key of [V, C, H, CLEAR]) {
      assert.equal(press(env, { ...key, target: button }).defaultPrevented, false, `${layer.tagName}.${layer.className} ${key.code}`);
    }
  }
  assert.deepEqual(counts(env), [1, 0, 0], "没被隐藏、没被清");
  env.focus(env.document.body);
  assert.equal(press(env, { ...V, target: env.document.body }).defaultPrevented, true, "焦点回到页面后照常");
});

test("站点按钮用 mousedown.preventDefault 保住了旧选区：单击它不把旧选区标上，按钮的 click 照常", async () => {
  const { env, t1 } = await practicePage();
  env.select(t1, 0, 5, at(10, 10)); // 不是这次拖出来的选区（比如键盘选的）
  env.mouseDown();
  env.mouseUp();
  const click = env.click();
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(click.defaultPrevented, false, "按钮的 click 不能吞");
  assert.equal(env.selection.rangeCount, 1, "旧选区原样留着");

  // 这次拖出来的照常标、照常吞掉这一次 click
  const dragged = env.drag(t1, 6, 9, at(80, 10));
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.equal(dragged.click.defaultPrevented, true);
});

test("写入被 Rust 拒（超限 / 磁盘写不进去）：页面上的标记留着、不往页面里加提示；下一次改动按整份再写，没存上的一起带上，落盘一致", async () => {
  for (const reason of ["标记没保存上：这份练习的标记太多了（最多 500 处）", "标记没保存上：写入本机文件失败"]) {
    const store = new Map([[PRACTICE, [[1, 0, 5, 2]]]]);
    const backend = marksBackend(store);
    let failing = true;
    const env = await bootHighlight({
      store,
      invoke(command, args, context) {
        if (command === "write_practice_marks" && failing) return Promise.reject(reason);
        return backend(command, args, context);
      },
    });
    const q1 = env.element("app-ti");
    const q2 = env.element("app-ti");
    const t1 = env.textNode(env.element("p", "", q1));
    env.textNode(env.element("p", "", q2));
    env.advance(500);
    const before = env.document.body.children.length;
    env.drag(t1, 0, 3, at(10, 10));
    await env.tick();
    assert.deepEqual(counts(env), [1, 0, 1], "没存上也不撤掉页面上的标记");
    assert.deepEqual(store.get(PRACTICE), [[1, 0, 5, 2]], "旧档完好");
    assert.equal(env.document.body.children.length, before, "提示由 Rust 交给工具栏，页面里不加东西");

    failing = false;
    env.drag(t1, 5, 9, at(80, 10));
    await env.tick();
    assert.deepEqual(store.get(PRACTICE), [[1, 0, 5, 2], [0, 0, 3, 0], [0, 5, 9, 0]], "重试时把上次没存上的一起写");
  }
});

test("静置时站点 pushState 换到有存档的练习：不动鼠标、不按键，新练习的题目画出来后就读档恢复", async () => {
  const store = new Map([["exercise:another", [[0, 2, 7, 1]]]]);
  const { env, q1, q2, t1 } = await practicePage({ store });
  env.drag(t1, 10, 12, at(10, 10));
  env.history.pushState(null, "", "/ti/exam/exercise/another");
  env.advance(500);
  await env.tick();
  const b = renderQuestions(env, [q1, q2]);
  env.advance(500);
  assert.deepEqual(counts(env), [0, 1, 0], "旧练习的清掉，新练习的恢复");
  const [restored] = env.highlights.get("fenbi-mark-2");
  assert.equal(restored.startContainer, b.texts[0]);
  assert.deepEqual([restored.startOffset, restored.endOffset], [2, 7]);

  env.history.pushState(null, "", "/ti/exam/exercise/1_3e_2k95rs8");
  env.advance(500);
  await env.tick();
  renderQuestions(env, b.questions);
  env.advance(500);
  assert.deepEqual(counts(env), [1, 0, 0], "回到原来的练习，也不用动鼠标");
});

test("保存设置后立即整页重载：收到 Rust 推来的最新设置之前不处理输入、不读写标记，之后按新设置", async () => {
  // 新文档的 initialization_script 里还是启动时那份（松手即标），Rust 那边已经存成「选中后按键标记」
  const env = await bootHighlight({ finished: false });
  const t1 = env.textNode(env.element("p", "", env.element("app-ti")));
  const { click } = env.drag(t1, 0, 5, at(10, 10));
  assert.deepEqual(counts(env), [0, 0, 0], "还没拿到最新设置：不按旧设置标");
  assert.equal(click.defaultPrevented, false);
  assert.equal(press(env, V).defaultPrevented, false);
  env.advance(2000);
  assert.deepEqual(env.invocations, [], "也不读写标记");

  env.applySettings(KEY_MODE); // 文档加载完成，Rust 推来当前设置
  await env.tick();
  env.drag(t1, 0, 5, at(10, 10));
  assert.deepEqual(counts(env), [0, 0, 0], "按新设置：松手不标");
  assert.equal(press(env, H).defaultPrevented, true);
  assert.deepEqual(counts(env), [1, 0, 0]);
});

test("做题页地址规则和 Rust（marks.rs 的 practice_of）是同一条：practice-urls.json 里每个地址，页面认不认做题页都一致", async () => {
  const cases = JSON.parse(readFileSync(path.join(REPO_ROOT, "tests/fixtures/practice-urls.json"), "utf8"));
  for (const [url, expected] of cases) {
    const parsed = new URL(url);
    assert.equal(practiceOfLocation(parsed), expected, `IPC 替身 ${url}`);
    // 页面侧只在 spa.fenbi.com 上跑、只看路径；协议和端口由 Rust 再查
    if (parsed.protocol !== "https:" || parsed.port || parsed.hostname !== "spa.fenbi.com") continue;
    const { env, t1 } = await practicePage({ url });
    env.drag(t1, 0, 5, at(10, 10));
    assert.equal(counts(env)[0] === 1, expected !== null, url);
  }
});

test("highlight.js 和 page-settings.js 的每个挂接点都在：注入、热加载拷贝、语法检查", () => {
  const read = (file) => readFileSync(path.join(REPO_ROOT, file), "utf8");
  for (const name of ["highlight.js", "page-settings.js"]) {
    const escaped = name.replace(".", "\\.");
    assert.match(read("src-tauri/src/lib.rs"), new RegExp(`load_script\\("${escaped}", include_str!\\("\\.\\./${escaped}"\\)\\)`), `lib.rs 要把 ${name} 拼进 initialization_script`);
    assert.match(read("src-tauri/build.rs"), new RegExp(`"${escaped}"`), `build.rs 的热加载拷贝清单要带上 ${name}`);
    assert.match(read("package.json"), new RegExp(`node --check src-tauri/${escaped}`), `package.json 的 check:js 要检查 ${name} 的语法`);
  }
  // 划词脚本等「这个文档收到 Rust 推来的设置」才开始干活：文档一提交（Started）就推，不能只在 Finished 推——
  // 页面挂着一张迟迟加载不完的图片时 Finished 一直不来。
  const lib = read("src-tauri/src/lib.rs");
  const onLoad = lib.slice(lib.indexOf(".on_page_load({"), lib.indexOf("handle_page_event(&shared, payload.event()"));
  assert.match(onLoad, /settings::apply_script/, "lib.rs 的 on_page_load 要推当前设置");
  assert.doesNotMatch(onLoad, /PageLoadEvent::(Finished|Started)/, "每个页面加载事件都推（Started 提交时、Finished 补推），不能只挑 Finished");

  // 设置和「清除全部」的通知只推给粉笔来源的文档（settings.rs 的 push_allowed），站外导航不推。
  let sites = 0;
  for (const file of ["lib.rs", "settings.rs", "marks.rs"]) {
    const source = read(`src-tauri/src/${file}`);
    for (const match of source.matchAll(/\.eval\((settings::)?apply_script\(|__fenbiClearMarks\(\{generation\}\)/g)) {
      sites++;
      const before = source.slice(Math.max(0, match.index - 400), match.index);
      assert.match(before, /push_allowed\(/, `${file} 里往内容 WebView 推「${match[0]}」之前要先过 settings::push_allowed（只推给粉笔来源的文档）`);
    }
  }
  assert.equal(sites, 3, "推送点：页面加载、保存设置、清除全部（新增推送点时把它也纳入这条检查）");
});

/* ── 第 2 轮审查退回的守卫（WP-77） ─────────────────────── */

const A = PRACTICE;
const B = "exercise:another";
const B_PATH = "/ti/exam/exercise/another";
const A_PATH = "/ti/exam/exercise/1_3e_2k95rs8";

/**
 * 写入先不交给 Rust，由测试决定两个时刻：arrive() = Rust 这时处理最早那笔（按「那一刻」的地址认练习），
 * deliver() = 把最早那笔的回执交给页面（还没 arrive 的这时才到 Rust）；deliverLatest() 交付最晚发出的那笔，
 * fail(reason) 让最早那笔以写失败（超限 / 磁盘）回来。
 */
function holdWrites(store) {
  const backend = marksBackend(store);
  const held = [];
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    held,
    invoke(command, args, context) {
      if (command !== "write_practice_marks") return backend(command, args, context);
      return new Promise((resolve, reject) => {
        const entry = { args, result: null };
        entry.arrive = () =>
          (entry.result ??= backend(command, args, context).then(
            () => ({ ok: true }),
            (reason) => ({ ok: false, reason })
          ));
        entry.release = async () => {
          const result = await entry.arrive();
          if (result.ok) resolve(null);
          else reject(result.reason);
          await settle();
        };
        entry.fail = async (reason) => {
          reject(reason);
          await settle();
        };
        held.push(entry);
      });
    },
    arrive() {
      return held[0].arrive();
    },
    async deliver() {
      await held.shift().release();
    },
    async deliverLatest() {
      await held.pop().release();
    },
    async fail(reason) {
      await held.shift().fail(reason);
    },
  };
}

test("#1 在 A 改完标记、站点立刻 SPA 换到 B，A 的写这时才交付（整份 / 空列表）：被拒，A、B 两份存档都不串；被拒的那份丢掉，回到 A 时界面就是 A 的存档", async () => {
  for (const edit of ["add", "deleteAll"]) {
    const store = new Map([[A, [[0, 0, 5, 0]]], [B, [[1, 2, 7, 1]]]]);
    const rust = holdWrites(store);
    const { env, q1, q2, t1 } = await practicePage({ store, invoke: rust.invoke });
    env.rectsFor(t1, at(10, 10));
    env.advance(500);
    assert.deepEqual(counts(env), [1, 0, 0], `${edit}：前提，A 的标记恢复了`);

    if (edit === "add") env.drag(t1, 8, 12, at(80, 10));
    else env.contextMenu(20, 15, { target: t1.parentNode });
    const sent = writes(env).at(-1).args;
    assert.equal(sent.practice, A, "写入带上发起时的练习键");
    assert.deepEqual(sent.marks, edit === "add" ? [[0, 0, 5, 0], [0, 8, 12, 0]] : []);

    env.history.pushState(null, "", B_PATH);
    const b = renderQuestions(env, [q1, q2]);
    await rust.deliver(); // 这时 Rust 看到的地址是 B
    assert.deepEqual(store.get(A), [[0, 0, 5, 0]], `${edit}：A 的存档没被改`);
    assert.deepEqual(store.get(B), [[1, 2, 7, 1]], `${edit}：B 的存档没被 A 的写盖掉`);

    env.advance(500);
    await env.tick();
    env.advance(500);
    assert.deepEqual(counts(env), [0, 1, 0], `${edit}：B 照常恢复`);

    const before = writes(env).length;
    env.history.pushState(null, "", A_PATH);
    renderQuestions(env, b.questions);
    env.advance(500);
    await env.tick();
    env.advance(500);
    assert.deepEqual(counts(env), [1, 0, 0], `${edit}：回到 A，界面就是 A 的存档（被拒的那笔按 ADR 0004 丢掉）`);
    assert.equal(writes(env).length, before, `${edit}：被拒的那份不重试`);
    assert.deepEqual(store.get(A), [[0, 0, 5, 0]]);
    assert.deepEqual(store.get(B), [[1, 2, 7, 1]], `${edit}：B 一直没动`);
  }
});

test("#1 跨练习交付的读：在 A 发出、地址变成 B 后才到，被拒，不会把 B 的存档画出来；Rust 回的练习键不是这份时也不用", async () => {
  const store = new Map([[A, [[0, 0, 5, 0]]], [B, [[0, 2, 7, 1]]]]);
  const backend = marksBackend(store);
  const held = [];
  const env = await bootHighlight({
    store,
    invoke(command, args, context) {
      if (command !== "read_practice_marks") return backend(command, args, context);
      return new Promise((resolve, reject) => held.push(() => backend(command, args, context).then(resolve, reject)));
    },
  });
  assert.deepEqual(env.calls.at(-1), { command: "read_practice_marks", args: { practice: A } });
  env.history.pushState(null, "", B_PATH);
  held.shift()(); // A 的读这时才到 Rust：地址已经是 B
  await env.tick();
  const b = renderQuestions(env);
  env.advance(500);
  assert.deepEqual(counts(env), [0, 0, 0], "A 的读不能拿到 B 的存档");
  // 站点又回到 A（同一个文档里 B 的读还没回）
  env.history.pushState(null, "", A_PATH);
  renderQuestions(env, b.questions);
  env.advance(500);
  held.shift()(); // B 的读：地址已经是 A，也被拒
  await env.tick();
  env.advance(500);
  assert.deepEqual(counts(env), [0, 0, 0]);
  held.shift()(); // 回到 A 后新发的读
  await env.tick();
  env.advance(500);
  assert.deepEqual(counts(env), [1, 0, 0], "A 自己的读照常");

  // Rust 回的练习键和请求的不一致（例如回成了 B）：这份结果不用
  const wrong = await bootHighlight({ store, invoke: (command) => (command === "read_practice_marks" ? Promise.resolve([1, B, [[0, 2, 7, 1]]]) : Promise.resolve(null)) });
  renderQuestions(wrong);
  wrong.advance(500);
  await wrong.tick();
  assert.deepEqual(counts(wrong), [0, 0, 0], "读回值的练习键不是这份就不画");
  wrong.drag(wrong.document.querySelectorAll("p")[0].children[0], 0, 3, at(10, 10));
  assert.deepEqual(writes(wrong), [], "没读成就不写，免得盖掉存档");
});

test("#2 SPA 换练习的过渡期：B 的存档不画到 A 的旧题目上，在旧题目上右键 / 拖选 / Shift+Delete 都改不了 B 的存档；B 的题目画出来后静置恢复", async () => {
  const store = new Map([[B, [[0, 2, 7, 1], [1, 0, 4, 2]]]]);
  const { env, q1, q2, t1, t2 } = await practicePage({ store });
  env.drag(t1, 10, 12, at(10, 10));
  env.rectsFor(t1, at(10, 10)); // 旧题目的文字在屏幕上的位置：B 的第一条要是画上去就落在这里
  env.history.pushState(null, "", B_PATH);
  env.advance(500);
  await env.tick();
  env.advance(3000);
  assert.deepEqual(counts(env), [0, 0, 0], "A 的清掉；B 的不画到 A 的文字上");

  const before = writes(env).length;
  env.hover(20, 15, q1);
  assert.equal(env.contextMenu(20, 15, { target: t1.parentNode }).defaultPrevented, false, "右键照常弹菜单");
  assert.equal(env.contextMenu(20, 15, { target: t1.parentNode, shiftKey: true }).defaultPrevented, false);
  assert.equal(env.drag(t2, 0, 5, at(10, 100)).click.defaultPrevented, false, "拖选不标、不吞 click");
  assert.equal(press(env, CLEAR).defaultPrevented, false, "Shift+Delete 放行");
  assert.equal(writes(env).length, before, "过渡期间一次都不写");
  assert.deepEqual(store.get(B), [[0, 2, 7, 1], [1, 0, 4, 2]], "B 的存档原样");

  // B 的题目画出来（A 的卸下）：静置恢复，画在 B 的新题目上
  const b = renderQuestions(env, [q1, q2]);
  env.advance(500);
  assert.deepEqual(counts(env), [0, 1, 1]);
  const [restored] = env.highlights.get("fenbi-mark-2");
  assert.equal(restored.startContainer, b.texts[0]);
  assert.deepEqual([restored.startOffset, restored.endOffset], [2, 7]);

  // 恢复之后照常能右键删，只删 B 的那一处
  env.rectsFor(b.texts[0], at(10, 10));
  env.advance(500);
  env.hover(20, 15, b.questions[0]);
  assert.equal(env.contextMenu(20, 15, { target: b.texts[0].parentNode }).defaultPrevented, true);
  assert.deepEqual(store.get(B), [[1, 0, 4, 2]]);
});

test("#2 新练习的题目先画出来、旧的晚一点才卸下：按新题目恢复，旧题目不算题号", async () => {
  const store = new Map([[B, [[0, 2, 7, 1]]]]);
  const { env, q1, q2 } = await practicePage({ store });
  env.history.pushState(null, "", B_PATH);
  env.advance(500);
  await env.tick();
  const b = renderQuestions(env, []); // 旧的 q1、q2 还挂着
  env.advance(500);
  assert.deepEqual(counts(env), [0, 1, 0]);
  assert.equal(env.highlights.get("fenbi-mark-2").values().next().value.startContainer, b.texts[0], "第 0 题是新画出来的那道，不是旧的 q1");
  env.remove(q1);
  env.remove(q2);
  env.advance(500);
  assert.deepEqual(counts(env), [0, 1, 0]);
});

test("#2 站点改地址的同一刻就换好了题目（换练习前没来得及看一眼）：换上的题目不当成旧的，照常恢复", async () => {
  const store = new Map([[B, [[0, 2, 7, 1]]]]);
  const { env, q1, q2 } = await practicePage({ store });
  env.history.pushState(null, "", B_PATH);
  const b = renderQuestions(env, [q1, q2]);
  env.advance(500);
  await env.tick();
  assert.deepEqual(counts(env), [0, 1, 0]);
  assert.equal(env.highlights.get("fenbi-mark-2").values().next().value.startContainer, b.texts[0]);
});

test("#3 题目一个都还没挂上时按 Shift+Delete：放行、一次都不写；题目挂上后原来的标记全部恢复", async () => {
  const store = new Map([[A, [[0, 0, 5, 0], [1, 2, 7, 1]]]]);
  const env = await bootHighlight({ store });
  await env.tick();
  env.hover(300, 40, env.document.body); // 指针在内容区，但下面没有题目
  const event = press(env, CLEAR);
  assert.equal(event.defaultPrevented, false, "没有可清的（画着的一处都没有）：按键放行");
  assert.deepEqual(writes(env), [], "不能写空把两道题的存档一起抹掉");
  assert.deepEqual(store.get(A), [[0, 0, 5, 0], [1, 2, 7, 1]]);

  renderQuestions(env);
  env.advance(500);
  assert.deepEqual(counts(env), [1, 1, 0], "两道题的标记都恢复");
  assert.deepEqual(writes(env), []);
});

test("#3 站点改版、页面上没有题目容器时画着的标记：Shift+Delete 只清画着的，不写盘", async () => {
  const store = new Map([[A, [[0, 0, 5, 0]]]]);
  const env = await bootHighlight({ store });
  await env.tick();
  const block = env.element("div", "renamed-question");
  const text = env.textNode(block);
  env.drag(text, 0, 5, at(10, 10));
  const sentBefore = writes(env).length;
  env.hover(300, 40, block);
  assert.equal(press(env, CLEAR).defaultPrevented, true);
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(writes(env).length, sentBefore, "不写盘");
  assert.deepEqual(store.get(A), [[0, 0, 5, 0]], "存档里看不见的那条还在");
});

test("#5 文档一提交 Rust 就推设置（Finished 一直不来，例如挂着一张加载不完的图片）：划词照常可用；推送早于 page-settings.js 执行时也接得住", async () => {
  const settingsRs = readFileSync(path.join(REPO_ROOT, "src-tauri/src/settings.rs"), "utf8");
  const template = /const APPLY_TEMPLATE: &str = "(.*)";/.exec(settingsRs)[1];
  const applyScript = (settings) => template.replaceAll("__SETTINGS__", JSON.stringify(settings));

  // 推送在 initialization_script 之后到（macOS / Linux 的提交时刻）
  const late = await bootHighlight({ finished: false });
  const t1 = late.textNode(late.element("p", "", late.element("app-ti")));
  new Function("window", applyScript(KEY_MODE))(late.window); // Rust 在 Started 时 eval 的就是这一段
  await late.tick();
  late.select(t1, 0, 5, at(10, 10));
  assert.equal(press(late, H).defaultPrevented, true, "按 Rust 推来的新设置（选中后按键）标记");
  assert.deepEqual(counts(late), [1, 0, 0]);

  // 推送比 page-settings.js 还早（平台先跑了 eval）：值留在页面里，page-settings.js 一开始接过去
  const early = await bootHighlight({ finished: false, preload: applyScript(KEY_MODE) });
  const t2 = early.textNode(early.element("p", "", early.element("app-ti")));
  early.select(t2, 0, 5, at(10, 10));
  assert.equal(press(early, H).defaultPrevented, true, "没等到 Finished 也已经按最新设置工作");
  assert.deepEqual(counts(early), [1, 0, 0]);
  assert.equal(early.window.__fenbiLatestSettings, undefined, "接过去之后不留在页面上");
});

test("关掉「记住标记」时还在路上的读档作废：迟到的结果不画；重新打开时再读、按位置去重", async () => {
  const store = new Map([[A, [[0, 0, 5, 0]]]]);
  const backend = marksBackend(store);
  const held = [];
  const env = await bootHighlight({
    store,
    invoke(command, args, context) {
      if (command !== "read_practice_marks") return backend(command, args, context);
      const reply = backend(command, args, context);
      return new Promise((resolve) => held.push(() => resolve(reply)));
    },
  });
  renderQuestions(env);
  env.applySettings(withHighlight({ remember: false }));
  held.shift()();
  await env.tick();
  env.advance(1000);
  assert.deepEqual(counts(env), [0, 0, 0], "关掉之后迟到的读档不能新增高亮");

  env.applySettings(DEFAULT_SETTINGS);
  held.shift()();
  await env.tick();
  env.advance(500);
  assert.deepEqual(counts(env), [1, 0, 0], "重新打开：读回来、只画一次");
});

test("待恢复的标记只在题目里的节点变了之后才重找，同一道题共用一次文字节点扫描（不空转建 TreeWalker）", async () => {
  // 500 条落在第 1 题、偏移都超出文字长度（暂时对不上，一直留着）
  const list = Array.from({ length: 500 }, (_, i) => [0, 100 + i, 101 + i, 0]);
  const store = new Map([[A, list]]);
  const env = await bootHighlight({ store });
  await env.tick();
  const { questions } = renderQuestions(env, [], 1);
  env.advance(500);
  assert.ok(env.document.treeWalkers <= 2, `一轮恢复同一道题只扫一次文字节点（实际 ${env.document.treeWalkers} 次）`);

  env.document.treeWalkers = 0;
  env.advance(5000);
  for (let i = 0; i < 10; i++) env.hover(500 + i, 500);
  assert.equal(env.document.treeWalkers, 0, "地址没变、题目没变：静置和鼠标移动都不扫文字节点");

  env.element("div", "unrelated-banner"); // 题目外面的变动
  env.advance(500);
  assert.equal(env.document.treeWalkers, 0, "题目外面的变动不算");

  env.textNode(env.element("p", "", questions[0]), 5); // 题目里多了一段字
  env.advance(500);
  assert.equal(env.document.treeWalkers, 1, "题目变了：重找一次，500 条共用一次扫描");
  assert.equal(store.get(A).length, 500, "对不上的照样留在存档里");
});

/* ── 第 3 轮审查退回的守卫（WP-81）：写入单飞 + 最新整份，被 moved 拒的直接丢 ─────── */

/** 在一处标记上右键删掉 / Shift+右键换色。 */
function edit(env, kind, text) {
  env.rectsFor(text, at(10, 10));
  return env.contextMenu(20, 15, { target: text.parentNode, shiftKey: kind === "recolor" });
}

/** 站点 SPA 换到 path，旧题目卸下、新题目画出来，等读档回来、恢复完。 */
async function goTo(env, path, old) {
  env.history.pushState(null, "", path);
  const page = renderQuestions(env, old);
  env.advance(500);
  await env.tick();
  env.advance(500);
  return page;
}

test("WP-78 #1 在 A 删掉唯一一处、写到 Rust 时已在 B：被拒的删除丢掉不重试；回到 A 时界面就是 A 的存档（读档先于旧题卸下 / 回执晚于恢复两种顺序），回来后的删除照常落盘、重开不复活", async () => {
  for (const order of ["读档先于旧题卸下", "回执晚于恢复"]) {
    const store = new Map([[A, [[0, 0, 5, 0]]], [B, [[1, 2, 7, 1]]]]);
    const rust = holdWrites(store);
    const { env, q1, q2, t1 } = await practicePage({ store, invoke: rust.invoke });
    env.rectsFor(t1, at(10, 10));
    env.advance(500);
    assert.deepEqual(counts(env), [1, 0, 0], `${order}：前提`);
    edit(env, "delete", t1);
    assert.deepEqual(rust.held.map((w) => w.args.marks), [[]]);

    env.history.pushState(null, "", B_PATH);
    const b = renderQuestions(env, [q1, q2]);
    await rust.arrive(); // 写到 Rust 时地址已经是 B：被拒
    if (order === "读档先于旧题卸下") await rust.deliver();
    env.advance(500);
    await env.tick();
    env.advance(500);
    assert.deepEqual(counts(env), [0, 1, 0], `${order}：B 照常恢复`);

    const before = writes(env).length;
    env.history.pushState(null, "", A_PATH);
    let a;
    if (order === "读档先于旧题卸下") {
      env.advance(500);
      await env.tick(); // A 的读档回来了，B 的题目还挂着
      assert.deepEqual(counts(env), [0, 0, 0], `${order}：过渡中不画`);
      a = renderQuestions(env, b.questions);
      env.advance(500);
    } else {
      a = renderQuestions(env, b.questions);
      env.advance(500);
      await env.tick();
      env.advance(500);
      // A 自己那笔写的回执还没交到页面：先不读（定向复核 #1），也就不画
      assert.deepEqual(counts(env), [0, 0, 0], `${order}：A 的写结算前不读档`);
      await rust.deliver(); // 被拒的回执这时才交到页面，随后才读 A
      await env.tick();
      env.advance(500);
      await env.tick();
    }
    assert.deepEqual(counts(env), [1, 0, 0], `${order}：界面 = A 的存档`);
    assert.equal(writes(env).length, before, `${order}：回到 A 后没改动就一笔不写（被拒的那份不重试、不合并）`);
    assert.deepEqual(store.get(A), [[0, 0, 5, 0]]);
    assert.deepEqual(store.get(B), [[1, 2, 7, 1]], `${order}：B 没动`);

    edit(env, "delete", a.texts[0]);
    while (rust.held.length) await rust.deliver();
    assert.deepEqual(counts(env), [0, 0, 0]);
    assert.equal(store.has(A), false, `${order}：回来之后的删除落盘`);
    const reopened = await bootHighlight({ store });
    renderQuestions(reopened);
    reopened.advance(500);
    await reopened.tick();
    assert.deepEqual(counts(reopened), [0, 0, 0], `${order}：重开不复活`);
  }
});

test("WP-78 #2 / WP-79 #2 回执逆序：每个页面同一时间只有一笔写在路上，旧快照盖不掉新快照", async () => {
  // 同一份练习里先换色、再新增：第二笔等第一笔回执；每次都交付最晚发出的那笔
  {
    const store = new Map([[A, [[0, 0, 5, 0]]]]);
    const rust = holdWrites(store);
    const { env, t1 } = await practicePage({ store, invoke: rust.invoke });
    env.rectsFor(t1, at(10, 10));
    env.advance(500);
    edit(env, "recolor", t1);
    env.drag(t1, 8, 12, at(80, 10));
    assert.equal(rust.held.length, 1, "第二笔等第一笔回执，不同时在路上");
    while (rust.held.length) await rust.deliverLatest();
    assert.deepEqual(store.get(A), [[0, 0, 5, 1], [0, 8, 12, 0]], "最终存档 = 界面");
    assert.deepEqual(counts(env), [1, 1, 0]);
  }
  // 两笔改动都在 B 上被拒（WP-79 #2 的时序）：只发出过一笔，被拒之后不再发
  {
    const store = new Map([[A, [[0, 0, 5, 0]]], [B, [[1, 2, 7, 1]]]]);
    const rust = holdWrites(store);
    const { env, q1, q2, t1 } = await practicePage({ store, invoke: rust.invoke });
    env.rectsFor(t1, at(10, 10));
    env.advance(500);
    edit(env, "recolor", t1);
    env.drag(t1, 8, 12, at(80, 10));
    assert.equal(rust.held.length, 1);
    env.history.pushState(null, "", B_PATH);
    const b = renderQuestions(env, [q1, q2]);
    await rust.deliverLatest();
    env.advance(500);
    await env.tick();
    env.advance(500);
    assert.equal(rust.held.length, 0, "被拒之后不再发：换练习前没发出的那份随换练习丢掉");
    assert.deepEqual(counts(env), [0, 1, 0]);

    const before = writes(env).length;
    const a = await goTo(env, A_PATH, b.questions);
    assert.deepEqual(counts(env), [1, 0, 0], "回到 A：界面 = 存档（原色）");
    assert.equal(writes(env).length, before);
    assert.deepEqual(store.get(A), [[0, 0, 5, 0]]);
    assert.deepEqual(store.get(B), [[1, 2, 7, 1]]);

    env.drag(a.texts[0], 8, 12, at(80, 10));
    while (rust.held.length) await rust.deliver();
    assert.deepEqual(store.get(A), [[0, 0, 5, 0], [0, 8, 12, 0]], "回来之后的改动按整份落盘");
  }
});

test("WP-79 #1 迟到的 moved 回执：不重写、不把旧快照并回来；回到 A 之后的删除和换色（回执前或回执后做的）都照常落盘", async () => {
  for (const first of ["delete", "recolor"]) {
    for (const later of ["delete", "recolor"]) {
      {
        const label = `${first} → ${later}`;
        const store = new Map([[A, [[0, 0, 5, 0]]], [B, [[1, 2, 7, 1]]]]);
        const rust = holdWrites(store);
        const { env, q1, q2, t1 } = await practicePage({ store, invoke: rust.invoke });
        env.rectsFor(t1, at(10, 10));
        env.advance(500);
        edit(env, first, t1);

        env.history.pushState(null, "", B_PATH);
        const b = renderQuestions(env, [q1, q2]);
        await rust.arrive(); // 在 B 上被拒，回执还没交到页面
        env.advance(500);
        await env.tick();
        env.advance(500);
        const a = await goTo(env, A_PATH, b.questions);
        // 回到 A 时 A 自己那笔写的回执还没到：先不读档（定向复核 #1），所以「回执前就在 A 上改」不会发生
        assert.deepEqual(counts(env), [0, 0, 0], `${label}：A 的写结算前不读、不画`);

        const before = writes(env).length;
        await rust.deliver(); // 迟到的 moved
        await env.tick();
        env.advance(500);
        await env.tick();
        assert.equal(writes(env).length, before, `${label}：迟到的 moved 不触发重写`);
        assert.deepEqual(store.get(A), [[0, 0, 5, 0]]);
        assert.deepEqual(counts(env), [1, 0, 0], `${label}：回执之后按存档画（原色）`);
        edit(env, later, a.texts[0]);
        while (rust.held.length) await rust.deliver();
        env.advance(500);
        await env.tick();
        assert.deepEqual(store.get(A), later === "delete" ? undefined : [[0, 0, 5, 1]], `${label}：存档 = 回来之后的改动`);
        assert.deepEqual(counts(env), later === "delete" ? [0, 0, 0] : [0, 1, 0], `${label}：界面 = 存档`);
        assert.deepEqual(store.get(B), [[1, 2, 7, 1]], `${label}：B 没动`);
      }
    }
  }
});

test("WP-79 #3 回到 A 时读档先回来、A 的题目后挂上：过渡中一笔不写；挂上后界面 = 存档，之后的改动连同存档一起落盘", async () => {
  const store = new Map([[A, [[0, 0, 5, 0]]], [B, [[1, 2, 7, 1]]]]);
  const rust = holdWrites(store);
  const { env, q1, q2, t1 } = await practicePage({ store, invoke: rust.invoke });
  env.rectsFor(t1, at(10, 10));
  env.advance(500);
  env.drag(t1, 8, 12, at(80, 10));

  env.history.pushState(null, "", B_PATH);
  const b = renderQuestions(env, [q1, q2]);
  await rust.deliver(); // 在 B 上被拒
  env.advance(500);
  await env.tick();
  env.advance(500);

  const before = writes(env).length;
  env.history.pushState(null, "", A_PATH);
  env.advance(500);
  await env.tick(); // A 的读档回来了，B 的题目还挂着
  env.advance(3000);
  assert.equal(writes(env).length, before, "过渡中一笔不写");
  assert.deepEqual(counts(env), [0, 0, 0]);

  const a = renderQuestions(env, b.questions);
  env.advance(500);
  await env.tick();
  assert.deepEqual(counts(env), [1, 0, 0], "界面 = A 的存档");
  assert.equal(writes(env).length, before, "没改动就不写");
  assert.deepEqual(store.get(A), [[0, 0, 5, 0]]);

  env.drag(a.texts[1], 0, 3, at(10, 100));
  while (rust.held.length) await rust.deliver();
  assert.deepEqual(store.get(A), [[0, 0, 5, 0], [1, 0, 3, 0]]);
  assert.deepEqual(store.get(B), [[1, 2, 7, 1]]);
});

test("同一份练习连改三次、第一笔还在路上：只再发一笔（按最新整份），最终存档 = 界面；第一笔写失败也照样发下一笔", async () => {
  for (const first of ["成功", "写失败"]) {
    const store = new Map();
    const rust = holdWrites(store);
    const { env, t1, t2 } = await practicePage({ store, invoke: rust.invoke });
    env.drag(t1, 0, 3, at(10, 10));
    env.drag(t1, 5, 9, at(80, 10));
    env.drag(t2, 0, 5, at(10, 100));
    assert.equal(writes(env).length, 1, `${first}：在路上时不再发`);
    assert.deepEqual(rust.held[0].args.marks, [[0, 0, 3, 0]]);

    if (first === "成功") await rust.deliver();
    else await rust.fail("标记没保存上：写入本机文件失败");
    assert.equal(writes(env).length, 2, `${first}：回执一到就发下一笔，不等下一次改动`);
    assert.deepEqual(rust.held[0].args.marks, [[0, 0, 3, 0], [0, 5, 9, 0], [1, 0, 5, 0]], `${first}：发的是最新整份`);
    await rust.deliver();
    assert.equal(writes(env).length, 2, `${first}：中间两次改动没有各发一笔`);
    assert.deepEqual(store.get(A), [[0, 0, 3, 0], [0, 5, 9, 0], [1, 0, 5, 0]]);
    assert.deepEqual(counts(env), [3, 0, 0]);
  }
});

test("A 的写还在路上就换到 B：B 的读档在过渡中回来时不画不写；B 题目挂上后标的，等 A 的 moved 回执一到就发出（moved 只丢 A 那份）", async () => {
  const store = new Map([[A, [[0, 0, 5, 0]]], [B, [[1, 2, 7, 1]]]]);
  const rust = holdWrites(store);
  const { env, q1, q2, t1 } = await practicePage({ store, invoke: rust.invoke });
  env.rectsFor(t1, at(10, 10));
  env.advance(500);
  env.drag(t1, 8, 12, at(80, 10));

  env.history.pushState(null, "", B_PATH);
  env.advance(500);
  await env.tick(); // B 的读档回来，A 的题目还挂着
  assert.deepEqual(counts(env), [0, 0, 0]);
  const b = renderQuestions(env, [q1, q2]);
  env.advance(500);
  assert.deepEqual(counts(env), [0, 1, 0]);
  env.drag(b.texts[0], 10, 14, at(80, 10));
  assert.equal(rust.held.length, 1, "A 那笔还在路上，B 的先不发");

  await rust.deliver(); // A 的写：在 B 上被拒
  assert.equal(rust.held.length, 1, "回执一到就发 B 的");
  assert.equal(rust.held[0].args.practice, B);
  await rust.deliver();
  assert.deepEqual(store.get(B), [[1, 2, 7, 1], [0, 10, 14, 0]]);
  assert.deepEqual(store.get(A), [[0, 0, 5, 0]], "A 被拒的那笔丢掉");
});

/* 有意如此（定向复核 #2 不采纳）：页面没察觉换过练习，界面一直是这份练习；补发的整份 = 屏幕，存档与界面一致。 */
test("回执到时地址刚好跳走、又在页面察觉之前跳回同一份练习：在路上时的改动在下一次检查时补发，不等下一次改动", async () => {
  const store = new Map();
  const rust = holdWrites(store);
  const { env, t1 } = await practicePage({ store, invoke: rust.invoke });
  env.drag(t1, 0, 3, at(10, 10));
  env.drag(t1, 5, 9, at(80, 10));
  env.history.pushState(null, "", B_PATH); // 没有事件、定时检查还没跑
  await rust.deliver(); // 被拒；这时地址不是 A，第二笔先不发
  assert.equal(rust.held.length, 0);
  env.history.pushState(null, "", A_PATH);
  env.advance(500);
  assert.equal(rust.held.length, 1);
  await rust.deliver();
  assert.deepEqual(store.get(A), [[0, 0, 3, 0], [0, 5, 9, 0]]);
});

test("定向复核 #1 删掉的写还在路上就 A→B→A：回到 A 的读档等那笔写结算后才发，读不到正要删掉的旧标记；回来后新标的照常存，删掉的不复活", async () => {
  const store = new Map([[A, [[0, 0, 5, 0]]]]);
  const rust = holdWrites(store);
  const { env, q1, q2, t1 } = await practicePage({ store, invoke: rust.invoke });
  env.rectsFor(t1, at(10, 10));
  env.advance(500);
  assert.deepEqual(counts(env), [1, 0, 0], "前提：A 存着一处");
  edit(env, "delete", t1);
  assert.deepEqual(rust.held.map((w) => w.args.marks), [[]], "删光的写扣着，还没到 Rust");

  env.history.pushState(null, "", B_PATH);
  const b = renderQuestions(env, [q1, q2]);
  env.advance(500);
  await env.tick();
  env.advance(500);
  env.history.pushState(null, "", A_PATH);
  const a = renderQuestions(env, b.questions);
  env.advance(500);
  await env.tick();
  env.advance(500);
  assert.equal(
    env.calls.filter((c) => c.command === "read_practice_marks" && c.args.practice === A).length,
    1,
    "回到 A 时那笔写还在路上：读档先不发（只有开页时那一次）"
  );
  assert.deepEqual(counts(env), [0, 0, 0], "旧标记没被读回来画上");

  env.drag(a.texts[0], 8, 12, at(80, 10)); // 回来之后新标一处
  await rust.deliver(); // 扣着的删除这时到 Rust（地址是 A，照常生效）
  env.advance(500);
  await env.tick();
  env.advance(500);
  while (rust.held.length) await rust.deliver();
  assert.deepEqual(store.get(A), [[0, 8, 12, 0]], "最终只存回来后新标的那处，删掉的不复活");
  assert.deepEqual(counts(env), [1, 0, 0], "界面 = 存档");

  const reopened = await bootHighlight({ store });
  renderQuestions(reopened);
  reopened.advance(500);
  await reopened.tick();
  reopened.advance(500);
  assert.deepEqual(reopened.store.get(A), [[0, 8, 12, 0]], "重开后存档不变");
});

test("新题目已经出来、旧题目还没卸下：在旧题目上拖选放行（不画、不吞 click、零写入），在新题目上照常标", async () => {
  const { env, t1 } = await practicePage();
  env.history.pushState(null, "", B_PATH);
  env.advance(500);
  await env.tick();
  const b = renderQuestions(env, []); // 旧的 q1、q2 还挂着
  env.advance(500);
  await env.tick();
  const before = writes(env).length;

  const old = env.drag(t1, 0, 5, at(10, 10));
  assert.equal(old.click.defaultPrevented, false, "旧题目上的 click 照常交给站点");
  assert.deepEqual(counts(env), [0, 0, 0], "不画临时高亮");
  assert.equal(env.selection.rangeCount, 1, "选区留着");
  await env.tick();
  assert.equal(writes(env).length, before, "零写入");

  const fresh = env.drag(b.texts[0], 0, 5, at(10, 10));
  assert.equal(fresh.click.defaultPrevented, true);
  assert.deepEqual(counts(env), [1, 0, 0]);
  await env.tick();
  assert.deepEqual(env.store.get(B), [[0, 0, 5, 0]]);
});

test("Shift+右键按在标记上：拦下 mousedown 的默认行为（WebKit 不会把原生选区从上一次单击处延伸过来），换色照常；别的按下都不拦", async () => {
  const { env, t1, p1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.click(); // 单击别处
  const down = (x, y, partial) => env.mouseDown(x, y, { button: 2, target: p1, ...partial }).defaultPrevented;

  assert.equal(down(20, 15, { shiftKey: true }), true, "Shift+右键按在标记上");
  assert.equal(env.contextMenu(20, 15, { shiftKey: true, target: p1 }).defaultPrevented, true);
  assert.deepEqual(counts(env), [0, 1, 0], "照常换色");

  assert.equal(down(20, 15, {}), false, "不带 Shift 的右键按下不拦（删除不会扩选区）");
  assert.equal(down(300, 15, { shiftKey: true }), false, "不在标记上不拦");
  assert.equal(env.mouseDown(20, 15, { shiftKey: true, target: p1 }).defaultPrevented, false, "Shift+左键（站点或用户扩选区）不拦");
  const layer = env.element("div", "buy-member-app-popup");
  assert.equal(down(20, 15, { shiftKey: true, target: env.element("button", "", layer) }), false, "盖在标记上的弹层不拦");
  press(env, V);
  assert.equal(down(20, 15, { shiftKey: true }), false, "标记藏起来时不拦");
});

test("右键 / Shift+右键处理了一处标记：取消选区（macOS WebKit 发 contextmenu 前会先选中右键处的词，盖住刚换的颜色）；没处理的右键不动选区", async () => {
  const { env, t1, t2, p1, p2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.drag(t1, 8, 12, at(80, 10));
  for (const [shiftKey, x] of [[true, 20], [false, 90]]) {
    env.select(t1, 0, 2); // WebKit 替右键选中的词
    assert.equal(env.contextMenu(x, 15, { shiftKey, target: p1 }).defaultPrevented, true);
    assert.equal(env.selection.rangeCount, 0, `shift=${shiftKey}：选区取消`);
  }
  assert.deepEqual(counts(env), [0, 1, 0]);

  env.select(t2, 0, 2);
  assert.equal(env.contextMenu(20, 105, { target: p2 }).defaultPrevented, false, "不在标记上：菜单照常");
  assert.equal(env.selection.rangeCount, 1, "选区不动");
});

/* ── WP-84：V 键根因、解析页复盘 ─────────────────────────── */

test("WP-84 #6 V 键根因：显示 / 隐藏只清空 ::highlight() 样式，不从 CSS.highlights 登记表里拿掉（WKWebView 拿掉登记后不重画，标记一直留在屏幕上）", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  const registered = () => [...MARKS, "fenbi-mark-hover"].filter((name) => env.highlights.has(name));
  assert.deepEqual(registered(), [...MARKS, "fenbi-mark-hover"]);
  const rules = markStyle(env).textContent;
  assert.match(rules, /::highlight\(fenbi-mark-1\)/);

  assert.equal(press(env, V).defaultPrevented, true);
  assert.deepEqual(registered(), [...MARKS, "fenbi-mark-hover"], "藏起时登记表原样不动（旧版在这里 CSS.highlights.delete，WKWebView 不重画）");
  assert.equal(env.markCount("fenbi-mark-1"), 1, "Range 还在组里");
  assert.equal(markStyle(env).textContent, "", "藏起 = 没有样式，浏览器改写样式会立刻重画");

  press(env, V);
  assert.deepEqual(registered(), [...MARKS, "fenbi-mark-hover"]);
  assert.equal(markStyle(env).textContent, rules, "再按恢复同一份样式");

  // 关掉划词总开关同理：只清样式
  env.applySettings(withHighlight({ enabled: false }));
  assert.deepEqual(registered(), [...MARKS, "fenbi-mark-hover"]);
  assert.equal(markStyle(env).textContent, "");
  env.applySettings(DEFAULT_SETTINGS);
  assert.equal(markStyle(env).textContent, rules);
});

const SOLUTION_URL = "https://spa.fenbi.com/ti/exam/solution/1_3e_2k95rs8?routecs=syzc";

/** 解析页：每道题是 app-ti > app-solution-choice > 题干段落 + 解析段落；返回题干和解析的文字节点。 */
function solutionQuestions(env, count = 2) {
  const out = [];
  for (let i = 0; i < count; i++) {
    const q = env.element("app-ti", "question-multiple");
    const choice = env.element("app-solution-choice", "", q);
    const stem = env.textNode(env.element("p", "", env.element("app-question-choice", "", choice)));
    const explain = env.textNode(env.element("p", "", env.element("app-result-common", "", choice)));
    out.push({ q, stem, explain });
  }
  return out;
}

test("WP-84 #3 解析页显示标记：解析页读同一份练习的存档，按题号和题内偏移画到解析页的题干上", async () => {
  const first = await practicePage();
  first.env.drag(first.t1, 2, 7, at(10, 10));
  await first.env.tick();
  first.env.drag(first.t2, 0, 5, at(10, 100));
  await first.env.tick();
  assert.deepEqual(first.env.store.get(PRACTICE), [[0, 2, 7, 0], [1, 0, 5, 0]]);

  const env = await bootHighlight({ url: SOLUTION_URL, store: first.env.store });
  assert.deepEqual(env.calls.map((c) => c.command), ["read_practice_marks"]);
  assert.deepEqual(env.calls[0].args, { practice: PRACTICE }, "解析页和练习页同一个练习键");
  const [a, b] = solutionQuestions(env);
  env.advance(500);
  assert.deepEqual(counts(env), [2, 0, 0]);
  const restored = [...env.highlights.get("fenbi-mark-1")];
  assert.deepEqual(restored.map((r) => [r.startContainer, r.startOffset, r.endOffset]), [[a.stem, 2, 7], [b.stem, 0, 5]]);
});

test("WP-84 #3 解析页上接着标、删：存回同一份练习，回到练习页照样看得到；解析文字上的标记排在题干后面", async () => {
  const store = new Map();
  const env = await bootHighlight({ url: SOLUTION_URL, store });
  const [a] = solutionQuestions(env);
  env.advance(500);
  env.drag(a.stem, 1, 4, at(10, 10));
  await env.tick();
  env.drag(a.explain, 0, 3, at(10, 40));
  await env.tick();
  // 题干 20 个字在前，解析的第 0 个字在题内偏移 20
  assert.deepEqual(store.get(PRACTICE), [[0, 1, 4, 0], [0, 20, 23, 0]]);

  const back = await practicePage({ store });
  back.env.advance(500);
  assert.deepEqual(counts(back.env), [1, 0, 0], "练习页只有题干，解析上的那条留在存档里不画");
  assert.deepEqual(store.get(PRACTICE), [[0, 1, 4, 0], [0, 20, 23, 0]], "画不出来的不当成删掉");
});

test("WP-84 #3 解析页上只在选择题（app-solution-choice）里生效：别的题型不画、不标、不拦", async () => {
  const store = new Map([[PRACTICE, [[0, 0, 5, 1]]]]);
  const env = await bootHighlight({ url: SOLUTION_URL, store });
  const q = env.element("app-ti");
  const text = env.textNode(env.element("p", "", env.element("app-solution-blank", "", q)));
  env.advance(500);
  assert.deepEqual(counts(env), [0, 0, 0], "偏移未必对得上，不画");
  const { click } = env.drag(text, 0, 5, at(10, 10));
  assert.equal(click.defaultPrevented, false);
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.deepEqual(store.get(PRACTICE), [[0, 0, 5, 1]]);
});

test("WP-84 #3「解析页显示标记」关着：解析页不读不写、不画、不拦；中途打开就读档画上，关掉就撤", async () => {
  const store = new Map([[PRACTICE, [[0, 0, 5, 0]]]]);
  const off = withHighlight({ review: false });
  const env = await bootHighlight({ url: SOLUTION_URL, store, settings: off });
  const [a] = solutionQuestions(env, 1);
  env.advance(500);
  assert.deepEqual(env.calls, [], "一条命令都不发");
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(env.drag(a.stem, 6, 9, at(10, 10)).click.defaultPrevented, false);
  assert.equal(press(env, V).defaultPrevented, false);

  env.applySettings(DEFAULT_SETTINGS);
  await env.tick();
  env.advance(500);
  assert.deepEqual(counts(env), [1, 0, 0]);
  env.applySettings(off);
  assert.deepEqual(counts(env), [0, 0, 0]);

  // 练习页不受这个开关影响
  const exercise = await practicePage({ store, settings: off });
  exercise.env.advance(500);
  assert.deepEqual(counts(exercise.env), [1, 0, 0]);
});

test("WP-84 #3 交卷后站点 SPA 从练习页换到解析页（同一份练习）：旧题目卸下、解析页题目画出来后重新读档画上，不画到旧题目上", async () => {
  const { env, q1, q2, t1 } = await practicePage();
  env.drag(t1, 2, 7, at(10, 10));
  env.history.pushState(null, "", "/ti/exam/solution/1_3e_2k95rs8");
  env.hover(500, 500);
  assert.deepEqual(counts(env), [0, 0, 0], "换页先清掉");
  env.remove(q1);
  env.remove(q2);
  const [a] = solutionQuestions(env);
  await env.tick();
  env.advance(500);
  await env.tick();
  env.advance(500);
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.equal([...env.highlights.get("fenbi-mark-1")][0].startContainer, a.stem);
});

/* WP-87 #1：同一份练习在练习页 ↔ 解析页之间切换，第一笔写已经到 Rust、回执还没回来时又改了标记。
 * 不能重新读档（读回的是第一笔的旧快照），要把页面此刻的整份带到新视图，等第一笔结算后单飞写出。 */
const SOLUTION_PATH = "/ti/exam/solution/1_3e_2k95rs8";

/** 这一视图画出 2 道题：解析页是选择题组件（标在题干上），练习页是普通题目；返回每道题和它能标的文字节点。 */
function viewQuestions(env, path) {
  if (path === SOLUTION_PATH) return solutionQuestions(env).map(({ q, stem }) => ({ q, text: stem }));
  const { questions, texts } = renderQuestions(env);
  return questions.map((q, i) => ({ q, text: texts[i] }));
}

/** 站点 SPA 从练习页换到解析页（或反过来）：旧题目卸下，新视图的题目画出来。 */
function switchView(env, path, old) {
  env.history.pushState(null, "", path);
  for (const q of old) if (q.parentNode) env.remove(q);
  return viewQuestions(env, path);
}

async function settleAll(env, rust) {
  for (let i = 0; i < 4; i++) {
    env.advance(500);
    await env.tick();
    while (rust.held.length) await rust.deliver();
  }
}

for (const [from, to] of [[A_PATH, SOLUTION_PATH], [SOLUTION_PATH, A_PATH]]) {
  const label = from === A_PATH ? "练习页 → 解析页" : "解析页 → 练习页";
  test(`WP-87 #1 ${label}：第一笔写已落盘、回执延迟时又新标一处、删一处，切换视图后新增和删除都落盘，删掉的不复活`, async () => {
    const store = new Map([[A, [[0, 0, 5, 0]]]]);
    const rust = holdWrites(store);
    const env = await bootHighlight({ url: `https://spa.fenbi.com${from}`, store, invoke: rust.invoke });
    const page = viewQuestions(env, from);
    env.rectsFor(page[0].text, at(10, 10));
    env.advance(500);
    await env.tick();
    assert.deepEqual(counts(env), [1, 0, 0], "前提：存着第 1 题的一处");

    env.drag(page[1].text, 2, 7, at(10, 100)); // 第一笔：新标第 2 题
    assert.deepEqual(rust.held.map((w) => w.args.marks), [[[0, 0, 5, 0], [1, 2, 7, 0]]]);
    await rust.arrive(); // 第一笔已经到 Rust、落盘了，回执还扣着
    assert.deepEqual(store.get(A), [[0, 0, 5, 0], [1, 2, 7, 0]]);

    env.drag(page[1].text, 10, 14, at(10, 100)); // 回执前：再标一处
    edit(env, "delete", page[0].text); // 回执前：删掉第 1 题那处
    assert.equal(rust.held.length, 1, "单飞：第一笔回执前不发第二笔");

    const next = switchView(env, to, page.map((p) => p.q));
    env.advance(500);
    await env.tick();
    assert.equal(
      env.calls.filter((c) => c.command === "read_practice_marks").length,
      1,
      "同一份练习换视图不重新读档（只有开页时那一次）"
    );
    await settleAll(env, rust);

    assert.deepEqual(store.get(A), [[1, 2, 7, 0], [1, 10, 14, 0]], "新增落盘，删掉的不复活");
    assert.deepEqual(counts(env), [2, 0, 0], "新视图画的 = 存档");
    const painted = [...env.highlights.get("fenbi-mark-1")].map((r) => r.startContainer);
    assert.ok(painted.every((node) => node === next[1].text), "两处都画在新视图的第 2 题上");
    assert.deepEqual(writes(env).at(-1).args.practice, A);

    const reopened = await bootHighlight({ url: `https://spa.fenbi.com${to}`, store });
    assert.deepEqual(reopened.store.get(A), [[1, 2, 7, 0], [1, 10, 14, 0]], "重开后存档不变");
  });
}

test("WP-87 #1 换视图带过来的快照在「清除全部」后作废：旧代次那笔被拒，之后不再把清掉的写回", async () => {
  const store = new Map([[A, [[0, 0, 5, 0]]]]);
  const rust = holdWrites(store);
  const env = await bootHighlight({ store, invoke: rust.invoke });
  const page = viewQuestions(env, A_PATH);
  env.advance(500);
  await env.tick();
  env.drag(page[1].text, 2, 7, at(10, 100));
  env.drag(page[1].text, 10, 14, at(10, 100)); // 第一笔在路上时的改动，等着带到新视图
  switchView(env, SOLUTION_PATH, page.map((p) => p.q));
  env.advance(500);
  await env.tick();
  env.clearAll(); // 设置页面清除全部：Rust 删文件、代次加一
  await settleAll(env, rust);
  assert.equal(store.get(A), undefined, "清除之前的快照一笔都没写回");
  assert.deepEqual(counts(env), [0, 0, 0]);
});

test("WP-87 建议 混合题型的解析页：在选择题上新标时，非选择题那道做题时的记录原样随整份写回、仍不画（题型限制在页面侧 usable() 执行，Rust 只校验数字和容量）", async () => {
  const store = new Map([[PRACTICE, [[0, 0, 5, 1]]]]);
  const env = await bootHighlight({ url: SOLUTION_URL, store });
  const blank = env.element("app-ti");
  env.textNode(env.element("p", "", env.element("app-solution-blank", "", blank)));
  const choice = env.element("app-ti");
  const stem = env.textNode(env.element("p", "", env.element("app-solution-choice", "", choice)));
  env.advance(500);
  await env.tick();
  assert.deepEqual(counts(env), [0, 0, 0], "非选择题不画");
  env.drag(stem, 3, 8, at(10, 100));
  await env.tick();
  assert.deepEqual(store.get(PRACTICE), [[1, 3, 8, 0], [0, 0, 5, 1]], "原有记录原样带上，偏移、颜色不变");
  assert.deepEqual(counts(env), [1, 0, 0], "只画选择题上新标的");
});

test("WP-86 #2 页面脚本造的键盘事件（isTrusted 为 false）：不隐藏、不清本题、不改存档", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 2, 7, at(10, 10));
  await env.tick();
  env.hover(20, 15, t1.parentNode);
  const before = writes(env).length;
  assert.equal(press(env, { ...V, isTrusted: false }).defaultPrevented, false);
  assert.equal(press(env, { ...CLEAR, isTrusted: false }).defaultPrevented, false);
  await env.tick();
  assert.deepEqual(counts(env), [1, 0, 0], "还画着");
  assert.equal(writes(env).length, before, "存档没动");
  assert.equal(press(env, V).defaultPrevented, true, "真按的 V 照常隐藏");
  assert.deepEqual(counts(env), [0, 0, 0]);
});

test("WP-86 #1 老用户升级（第二版显示 / 隐藏是 S、换色 Y、标记键 P）：Rust 迁移后的设置里按 S 照旧显示 / 隐藏", async () => {
  const migrated = JSON.parse(fixture("v2-settings-migrated.json"));
  const { env, t1 } = await practicePage({ settings: migrated });
  env.select(t1, 2, 7);
  assert.equal(press(env, { code: "KeyP", key: "p" }).defaultPrevented, true, "按键模式的旧标记键 P");
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.equal(press(env, { code: "KeyS", key: "s" }).defaultPrevented, true);
  assert.deepEqual(counts(env), [0, 0, 0], "S 隐藏");
  press(env, { code: "KeyS", key: "s" });
  assert.deepEqual(counts(env), [1, 0, 0], "再按恢复");
  assert.equal(press(env, V).defaultPrevented, false, "V 不再是显示 / 隐藏");
});

/* WP-91：连续切页。A 的另一视图在过渡中挂上了题目、页面还没来得及检查，地址又先切到了 B（B 的题目后挂上），
 * A 那笔写的回执还扣着。A 残留的题目要算「上一页的」：不画 B 的标记，在上面清本题、拖选都不改 B 的存档；
 * B 的题目挂上后正常读写。三种组合：A 解析页残留 → B 练习页（深审复现的顺序）、A 练习页残留 → B 练习页、
 * A 解析页残留 → B 解析页。 */
const B_SOLUTION_PATH = "/ti/exam/solution/another";

for (const [residue, target, sameTask] of [
  [SOLUTION_PATH, B_PATH, false],
  [A_PATH, B_PATH, false],
  [SOLUTION_PATH, B_SOLUTION_PATH, false],
  [SOLUTION_PATH, B_PATH, true],
  [A_PATH, B_PATH, true],
  [SOLUTION_PATH, B_SOLUTION_PATH, true],
]) {
  const label =
    `A ${residue === A_PATH ? "练习页" : "解析页"}残留 → B ${target === B_PATH ? "练习页" : "解析页"}` +
    (sameTask ? "，挂题目和改地址在同一个任务里" : "");
  test(`WP-91 连续切页（${label}）：A 残留题目上不画 B 的标记，清本题、拖选都不改 B 的存档；B 题目挂上后正常读写`, async () => {
    const B_MARKS = [[0, 2, 7, 1], [1, 0, 4, 2]];
    const store = new Map([[A, [[0, 0, 5, 0]]], [B, structuredClone(B_MARKS)]]);
    const rust = holdWrites(store);
    // A 先停在另一个视图上，从那里切到 residue：residue 的题目在过渡中挂上
    const start = residue === A_PATH ? SOLUTION_PATH : A_PATH;
    const env = await bootHighlight({ url: `https://spa.fenbi.com${start}`, store, invoke: rust.invoke });
    const first = viewQuestions(env, start);
    env.advance(500);
    await env.tick();
    env.drag(first[1].text, 2, 7, at(10, 100)); // A 的第一笔
    await rust.arrive(); // 已落盘，回执扣着
    env.drag(first[1].text, 10, 14, at(10, 100)); // 回执前又改一处（还没发出）

    env.history.pushState(null, "", residue);
    env.advance(500); // 页面看到 A 换视图：过渡中（first 的题目还挂着）
    let left;
    const residueThenTarget = () => {
      for (const { q } of first) env.remove(q);
      left = viewQuestions(env, residue); // A 的 residue 题目挂上了，下一次检查之前……
      env.history.pushState(null, "", target); // ……地址先切到 B
    };
    // sameTask：挂题目和改地址在同一个任务里，观察器回调交付时地址已是 B（WP-94 复现的时序）
    if (sameTask) env.inOneTask(residueThenTarget);
    else residueThenTarget();
    env.advance(500);
    await env.tick();
    env.advance(500);
    for (const { text } of left) env.rectsFor(text, at(10, 10)); // 要是把 B 的画到 A 残留上，就落在这里
    assert.deepEqual(counts(env), [0, 0, 0], "A 残留题目上不画 B 的标记");

    env.hover(20, 15, left[0].text.parentNode);
    assert.equal(press(env, CLEAR).defaultPrevented, false, "在 A 残留题目上清本题：放行");
    assert.equal(env.drag(left[0].text, 0, 5, at(10, 10)).click.defaultPrevented, false, "在 A 残留题目上拖选：不标、不吞 click");
    await rust.deliver(); // A 第一笔的回执这时才到
    await settleAll(env, rust);
    assert.deepEqual(store.get(B), B_MARKS, "B 的存档没被改");
    assert.deepEqual(counts(env), [0, 0, 0]);

    // B 的题目后挂上（A 残留的还没卸下）：按 B 的题目恢复，A 残留的不算题号
    const b = target === B_PATH ? viewQuestions(env, B_PATH) : solutionQuestions(env).map(({ q, stem }) => ({ q, text: stem }));
    await settleAll(env, rust);
    assert.deepEqual(counts(env), [0, 1, 1], "B 就绪后恢复 B 的存档");
    const painted = [...env.highlights.get("fenbi-mark-2")][0];
    assert.equal(painted.startContainer, b[0].text, "画在 B 的第 1 题上");

    // B 就绪后在 A 残留上清本题、拖选照旧不算
    env.hover(20, 15, left[1].text.parentNode);
    assert.equal(press(env, CLEAR).defaultPrevented, false);
    env.drag(left[1].text, 0, 5, at(10, 100));
    await settleAll(env, rust);
    assert.deepEqual(store.get(B), B_MARKS, "B 就绪后，A 残留上的操作照旧不改 B");

    // B 上正常读写
    for (const { q } of left) env.remove(q);
    env.drag(b[1].text, 10, 14, at(10, 100));
    await settleAll(env, rust);
    assert.deepEqual(store.get(B), [...B_MARKS, [1, 10, 14, 0]], "B 上新标落盘");
    env.rectsFor(b[0].text, at(10, 10));
    env.hover(20, 15, b[0].text.parentNode);
    assert.equal(press(env, CLEAR).defaultPrevented, true, "B 上清本题照常");
    await settleAll(env, rust);
    assert.deepEqual(store.get(B), [[1, 0, 4, 2], [1, 10, 14, 0]], "只清掉 B 第 1 题的");
    assert.deepEqual(store.get(A), [[0, 0, 5, 0], [1, 2, 7, 0]], "A 的存档停在第一笔落盘时（回执前那处改动按 ADR 0004 作废）");
  });
}

/* ── WP-96：按键有回应、撤销上一步、松手标记后能复制、草稿纸让路、深色底反白字 ── */

/** 页面经 page_hint 让工具栏回的话：[kind, value]。 */
const hints = (env) => env.calls.filter((c) => c.command === "page_hint").map((c) => [c.args.kind, c.args.value]);

/** 让写盘回执跑完（单飞：一笔回来才发下一笔）。 */
async function flushWrites(env) {
  for (let i = 0; i < 4; i++) await env.tick();
}

test("WP-96 按键有回应：V 隐藏 / 显示、C 换笔色（新下标）、清本题（清掉的处数）、撤销 / 没得撤都经 page_hint 回一句", async () => {
  const { env, q1, t1, t2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  env.drag(t1, 6, 9, at(80, 10));
  env.drag(t2, 0, 5, at(10, 100));
  assert.deepEqual(hints(env), [], "标记本身看得见，不另外回话");

  press(env, V);
  press(env, V);
  press(env, C);
  press(env, C);
  press(env, C);
  env.hover(300, 40, q1);
  press(env, CLEAR);
  press(env, UNDO);
  assert.deepEqual(hints(env), [
    ["marksHidden", 0],
    ["marksShown", 0],
    ["penColor", 1],
    ["penColor", 2],
    ["penColor", 0],
    ["questionCleared", 2],
    ["markUndone", 0],
  ]);
  assert.deepEqual(counts(env), [3, 0, 0], "撤销把清掉的两处画回来");
});

test("WP-96 page_hint 调用失败（拒绝或同步抛错）：静默忽略，按键照常生效", async () => {
  for (const fail of [() => Promise.reject(new Error("no toolbar")), () => { throw new Error("ipc gone"); }]) {
    const store = new Map();
    const backend = marksBackend(store);
    const invoke = (command, args, context) => (command === "page_hint" ? fail() : backend(command, args, context));
    const { env, t1 } = await practicePage({ store, invoke });
    env.drag(t1, 0, 5, at(10, 10));
    assert.equal(press(env, V).defaultPrevented, true);
    assert.deepEqual(counts(env), [0, 0, 0]);
    press(env, V);
    assert.equal(press(env, UNDO).defaultPrevented, true);
    await flushWrites(env);
    assert.deepEqual(counts(env), [0, 0, 0], "撤销照常");
    assert.equal(store.has(PRACTICE), false);
    assert.deepEqual(env.logs, []);
  }
});

test("WP-96 隐藏时又拖选松手：取消隐藏、照常标上，回 marksShown；按住 ⌥ / Alt 拖选不算", async () => {
  const { env, t1, t2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  press(env, V);

  env.mouseDown();
  env.select(t2, 0, 5, at(10, 100));
  env.mouseUp(0, 0, { altKey: true });
  assert.deepEqual(counts(env), [0, 0, 0], "⌥ 拖选：不标、不取消隐藏");
  assert.equal(env.selection.rangeCount, 1, "⌥ 拖选：原生选区留着");

  const { click } = env.drag(t2, 6, 9, at(10, 100));
  assert.deepEqual(counts(env), [2, 0, 0], "取消隐藏，原有的和新标的都看得见");
  assert.equal(click.defaultPrevented, true);
  assert.deepEqual(hints(env), [["marksHidden", 0], ["marksShown", 0]]);
  await flushWrites(env);
  assert.deepEqual(env.store.get(PRACTICE), [[0, 0, 5, 0], [1, 6, 9, 0]]);
});

test("WP-96 按键模式下隐藏时选中按标记键：取消隐藏、照常标上；没有选区时不动、不拦", async () => {
  const { env, t1, t2 } = await practicePage({ settings: KEY_MODE });
  env.select(t1, 0, 5, at(10, 10));
  press(env, H);
  press(env, V);

  env.hover(20, 15);
  assert.equal(press(env, H).defaultPrevented, false, "没有选区：看不见的标记不换色");
  assert.deepEqual(counts(env), [0, 0, 0], "仍然隐藏着");

  env.select(t2, 0, 5, at(10, 100));
  assert.equal(press(env, H).defaultPrevented, true);
  assert.deepEqual(counts(env), [2, 0, 0]);
  assert.deepEqual(hints(env), [["marksHidden", 0], ["marksShown", 0]]);
});

test("WP-96 按住 ⌥ / Alt 拖选：不标记、选区留着、click 照常交给站点", async () => {
  const { env, t1 } = await practicePage();
  env.mouseDown();
  env.select(t1, 0, 5, at(10, 10));
  env.mouseUp(0, 0, { altKey: true });
  const click = env.click();
  assert.deepEqual(counts(env), [0, 0, 0]);
  assert.equal(env.selection.rangeCount, 1);
  assert.equal(click.defaultPrevented, false);
  assert.equal(writes(env).length, 0);
});

test("WP-96 撤销（默认 ⌘Z）：标记、右键删除、Shift+右键换色、清本题各算一步，逐步回退并写盘", async () => {
  const { env, q1, t1, t2 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10)); // 1 标
  env.drag(t2, 0, 5, at(10, 100)); // 2 标
  env.contextMenu(20, 15, { shiftKey: true }); // 3 换色
  env.contextMenu(20, 105); // 4 删
  env.hover(300, 40, q1);
  press(env, CLEAR); // 5 清本题
  await flushWrites(env);
  assert.equal(env.store.has(PRACTICE), false);

  env.rectsFor(t1, at(10, 10));
  env.rectsFor(t2, at(10, 100));
  assert.equal(press(env, UNDO).defaultPrevented, true);
  await flushWrites(env);
  assert.deepEqual(env.store.get(PRACTICE), [[0, 0, 5, 1]], "撤销清本题：第 1 题那处回来，颜色是换过的");
  assert.deepEqual(counts(env), [0, 1, 0]);

  press(env, UNDO);
  await flushWrites(env);
  assert.deepEqual(env.store.get(PRACTICE).sort(), [[0, 0, 5, 1], [1, 0, 5, 0]].sort(), "撤销右键删除：第 2 题那处回来");

  press(env, UNDO);
  await flushWrites(env);
  assert.deepEqual(env.store.get(PRACTICE).sort(), [[0, 0, 5, 0], [1, 0, 5, 0]].sort(), "撤销换色");

  press(env, UNDO);
  press(env, UNDO);
  await flushWrites(env);
  assert.equal(env.store.has(PRACTICE), false, "撤回到一处都没标");
  assert.deepEqual(counts(env), [0, 0, 0]);

  const nothing = press(env, UNDO);
  assert.equal(nothing.defaultPrevented, false, "没得撤：不拦键");
  assert.deepEqual(hints(env).at(-1), ["nothingToUndo", 0]);
});

test("WP-96 撤销：按键模式下按标记键换色也算一步；Windows 默认 Ctrl+Z；设置里改了键位按新的", async () => {
  {
    const { env, t1 } = await practicePage({ settings: KEY_MODE });
    env.select(t1, 0, 5, at(10, 10));
    press(env, H);
    env.hover(20, 15);
    press(env, H);
    assert.deepEqual(counts(env), [0, 1, 0]);
    press(env, UNDO);
    assert.deepEqual(counts(env), [1, 0, 0], "撤销按键换色");
  }
  {
    const { env, t1 } = await practicePage({ platform: "Win32" });
    env.drag(t1, 0, 5, at(10, 10));
    assert.equal(press(env, UNDO).defaultPrevented, false, "Windows 上 ⌘Z 不是撤销键");
    assert.equal(press(env, { code: "KeyZ", key: "z", ctrlKey: true }).defaultPrevented, true);
    assert.deepEqual(counts(env), [0, 0, 0]);
  }
  {
    const { env, t1 } = await practicePage({ settings: withKeys({ undoMark: "Alt+KeyU" }) });
    env.drag(t1, 0, 5, at(10, 10));
    assert.equal(press(env, UNDO).defaultPrevented, false, "改了键位后 ⌘Z 不拦");
    assert.equal(press(env, { code: "KeyU", key: "u", altKey: true }).defaultPrevented, true);
    assert.deepEqual(counts(env), [0, 0, 0]);
  }
});

test("WP-96 撤销只留最近 20 步", async () => {
  const { env, t1 } = await practicePage();
  for (let i = 0; i < 22; i++) {
    const text = env.textNode(env.element("p", "", t1.parentNode.parentNode));
    env.drag(text, 0, 5, at(10, 10 + i));
  }
  assert.deepEqual(counts(env), [22, 0, 0]);
  for (let i = 0; i < 20; i++) assert.equal(press(env, UNDO).defaultPrevented, true, `第 ${i + 1} 次撤销`);
  assert.equal(press(env, UNDO).defaultPrevented, false, "第 21 次没得撤");
  assert.deepEqual(counts(env), [2, 0, 0], "最早的两步撤不回去");
});

test("WP-96 撤销：打字时、焦点在弹层里时不拦（⌘Z 归输入框 / 弹层），也不撤", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  const field = env.element("textarea", "solution-note-editor");
  env.focus(field);
  assert.equal(press(env, { ...UNDO, target: field }).defaultPrevented, false);
  const layer = env.element("div", "login-web-modal");
  const button = env.element("button", "", layer);
  env.focus(button);
  assert.equal(press(env, { ...UNDO, target: button }).defaultPrevented, false);
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.deepEqual(hints(env), [], "让路时一句话都不回");
});

test("WP-96 换练习、清除全部标记后撤销栈清空：回不到上一份练习 / 清除之前的标记", async () => {
  {
    const { env, q1, q2, t1 } = await practicePage();
    env.drag(t1, 0, 5, at(10, 10));
    env.history.pushState(null, "", "/ti/exam/exercise/another");
    const next = renderQuestions(env, [q1, q2]);
    env.hover(500, 500);
    await env.tick();
    assert.equal(press(env, UNDO).defaultPrevented, false, "新练习里没得撤");
    env.drag(next.texts[0], 0, 5, at(10, 10));
    assert.equal(press(env, UNDO).defaultPrevented, true, "新练习自己的步照常撤");
    await flushWrites(env);
    assert.deepEqual(env.store.get(PRACTICE), [[0, 0, 5, 0]], "上一份练习的存档没被撤");
  }
  {
    const { env, t1 } = await practicePage();
    env.drag(t1, 0, 5, at(10, 10));
    env.clearAll();
    assert.equal(press(env, UNDO).defaultPrevented, false, "清除全部之后没得撤");
    await flushWrites(env);
    assert.deepEqual(counts(env), [0, 0, 0]);
    assert.equal(env.store.has(PRACTICE), false);
  }
});

test("WP-96 鼠标指着草稿纸或弹层：清本题、标记键、撤销都不动、不拦键", async () => {
  for (const make of [
    (env, p1) => env.element("canvas", "", env.element("app-draft", "", p1)),
    (env, p1) => {
      const inner = env.element("div", "", p1);
      inner.setAttribute("role", "dialog");
      return env.element("button", "", inner);
    },
  ]) {
    const { env, t1, p1 } = await practicePage({ settings: KEY_MODE });
    env.select(t1, 0, 5, at(10, 10));
    press(env, H);
    const over = make(env, p1);
    env.hover(20, 15, over);
    env.select(t1, 6, 9, at(80, 10));
    for (const key of [CLEAR, H, UNDO]) {
      assert.equal(press(env, key).defaultPrevented, false, `${over.tagName} 上按 ${key.code}`);
    }
    assert.deepEqual(counts(env), [1, 0, 0], "没清、没新标、没撤销");
    assert.equal(env.selection.rangeCount, 1, "选区原样留给草稿纸 / 弹层");
    assert.deepEqual(hints(env), []);

    env.hover(20, 15, p1);
    assert.equal(press(env, UNDO).defaultPrevented, true, "鼠标回到题干上照常撤销");
  }
});

test("WP-96 松手即标记后按 ⌘C：刚标的那段塞回选区、不拦键（浏览器原生复制），等真的复制了（copy 事件）再清掉选区", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 2, 7, at(10, 10));
  assert.equal(env.selection.rangeCount, 0);

  const copy = press(env, COPY);
  assert.equal(copy.defaultPrevented, false, "不 preventDefault，复制交给浏览器");
  assert.equal(env.selection.rangeCount, 1);
  const range = env.selection.getRangeAt(0);
  assert.deepEqual([range.startContainer, range.startOffset, range.endContainer, range.endOffset], [t1, 2, t1, 7]);
  env.advance(0);
  assert.equal(env.selection.rangeCount, 1, "macOS 上菜单的复制命令绕 UI 进程一圈才到：下一拍还不能收选区");
  env.document.dispatch("copy");
  env.advance(0);
  assert.equal(env.selection.rangeCount, 0, "复制完就清掉选区，底色露出来");
  assert.deepEqual(counts(env), [1, 0, 0]);
  assert.equal(writes(env).length, 1, "复制不改标记");

  press(env, COPY);
  assert.equal(env.selection.rangeCount, 1, "再按一次照样能复制");
  env.advance(999);
  assert.equal(env.selection.rangeCount, 1);
  env.advance(1);
  assert.equal(env.selection.rangeCount, 0, "没等到 copy 事件（别人拦了复制）：1 秒后照样收掉");
  assert.equal(press(env, { code: "KeyC", key: "c", ctrlKey: true }).defaultPrevented, false);
  assert.equal(env.selection.rangeCount, 0, "mac 上 Ctrl+C 不是复制键");
});

test("WP-96 松手标记后的复制：Windows 用 Ctrl+C；打字时、已有选区、按过鼠标、那段已被摘掉、换页或清除后都不动选区", async () => {
  {
    const { env, t1 } = await practicePage({ platform: "Win32" });
    env.drag(t1, 2, 7, at(10, 10));
    assert.equal(press(env, COPY).defaultPrevented, false);
    assert.equal(env.selection.rangeCount, 0, "Windows 上 ⌘C 不是复制键");
    press(env, { code: "KeyC", key: "c", ctrlKey: true });
    assert.equal(env.selection.rangeCount, 1);
  }
  {
    const { env, t1 } = await practicePage();
    env.drag(t1, 2, 7, at(10, 10));
    const field = Object.assign(env.element("input"), { type: "text" });
    env.focus(field);
    press(env, { ...COPY, target: field });
    assert.equal(env.selection.rangeCount, 0, "打字时 ⌘C 归输入框");
  }
  {
    const { env, t1, t2 } = await practicePage();
    env.drag(t1, 2, 7, at(10, 10));
    const other = env.select(t2, 0, 3);
    press(env, COPY);
    assert.equal(env.selection.getRangeAt(0), other, "用户此刻另有选区：复制它，不换");
    env.advance(0);
    assert.equal(env.selection.rangeCount, 1, "也不清掉用户的选区");
  }
  {
    const { env, t1 } = await practicePage();
    env.drag(t1, 2, 7, at(10, 10));
    env.mouseDown();
    env.mouseUp();
    press(env, COPY);
    assert.equal(env.selection.rangeCount, 0, "按过鼠标就忘掉");
  }
  {
    const { env, q1, t1 } = await practicePage();
    env.drag(t1, 2, 7, at(10, 10));
    env.remove(q1);
    press(env, COPY);
    assert.equal(env.selection.rangeCount, 0, "那段已不在页面上");
  }
  {
    const { env, q1, q2, t1 } = await practicePage();
    env.drag(t1, 2, 7, at(10, 10));
    env.history.pushState(null, "", "/ti/exam/exercise/another");
    renderQuestions(env, [], 1);
    env.hover(500, 500);
    await env.tick();
    assert.ok(q1.isConnected && q2.isConnected);
    press(env, COPY);
    assert.equal(env.selection.rangeCount, 0, "换页后忘掉");
  }
  {
    const { env, t1 } = await practicePage();
    env.drag(t1, 2, 7, at(10, 10));
    env.clearAll();
    press(env, COPY);
    assert.equal(env.selection.rangeCount, 0, "清除全部后忘掉");
  }
  {
    const { env, t1 } = await practicePage({ settings: KEY_MODE });
    env.select(t1, 2, 7, at(10, 10));
    press(env, H);
    press(env, COPY);
    assert.equal(env.selection.rangeCount, 0, "按键模式本来就是先选中再标，不接管复制");
  }
});

test("WP-96 标记底色深就用白字、浅就用深字（亮度 0.299r + 0.587g + 0.114b < 145 算深）", async () => {
  const { env, t1 } = await practicePage();
  env.drag(t1, 0, 5, at(10, 10));
  const colorOf = (name) => new RegExp(`::highlight\\(${name}\\) \\{ background-color: #[0-9a-f]{6}; color: (#[0-9a-f]{6}); \\}`).exec(markStyle(env).textContent)[1];
  assert.deepEqual(MARKS.map(colorOf), ["#1f2328", "#1f2328", "#1f2328"], "默认三种浅色底：深字");

  // #909090 亮度 144（深），#919191 亮度 145（浅），#3355aa 偏蓝的深色
  env.applySettings(withHighlight({ colors: ["#909090", "#919191", "#3355aa"] }));
  assert.deepEqual(MARKS.map(colorOf), ["#ffffff", "#1f2328", "#ffffff"]);
});

/* ── PR #22 第 1 轮审查：撤销只逆转这一步自己的改动；复制兜底只收自己放回的选区 ── */

test("PR #22 #1 读档回执晚于标记：撤销只撤这一步，读回来的旧标记界面和存档都留着，重新打开也还在", async () => {
  let release;
  const store = new Map([[PRACTICE, [[1, 0, 5, 2]]]]);
  const backend = marksBackend(store);
  const env = await bootHighlight({
    store,
    invoke(command, args, context) {
      if (command === "read_practice_marks") return new Promise((resolve) => (release = () => resolve(backend(command, args, context))));
      return backend(command, args, context);
    },
  });
  const q1 = env.element("app-ti");
  const q2 = env.element("app-ti");
  const t1 = env.textNode(env.element("p", "", q1));
  env.textNode(env.element("p", "", q2));
  env.drag(t1, 0, 3, at(10, 10)); // 读档回来之前先标第 1 题
  env.contextMenu(20, 15, { target: t1.parentNode, shiftKey: true }); // 再换一次色，也是读档之前的一步

  release();
  await flushWrites(env);
  assert.deepEqual(store.get(PRACTICE), [[0, 0, 3, 1], [1, 0, 5, 2]], "读回第 2 题的旧标记，合并写入");
  assert.deepEqual(counts(env), [0, 1, 1]);

  assert.equal(press(env, UNDO).defaultPrevented, true);
  await flushWrites(env);
  assert.deepEqual([...store.get(PRACTICE)].sort(), [[0, 0, 3, 0], [1, 0, 5, 2]], "撤销换色：只把第 1 题那处的颜色换回去");
  assert.equal(press(env, UNDO).defaultPrevented, true);
  await flushWrites(env);
  assert.deepEqual(store.get(PRACTICE), [[1, 0, 5, 2]], "撤销标记：只拿掉第 1 题新标的，第 2 题旧标记还在（不写空、不删存档）");
  assert.deepEqual(counts(env), [0, 0, 1]);
  assert.ok(!writes(env).some((c) => c.args.marks.length === 0), "一次空列表都没写过");
  assert.equal(press(env, UNDO).defaultPrevented, false, "读回来的旧标记不算这次的步，撤不掉");

  // 重新打开这份练习：第 2 题的旧标记原色原位
  const reopened = await bootHighlight({ store });
  reopened.element("app-ti");
  const r2 = reopened.textNode(reopened.element("p", "", reopened.element("app-ti")));
  reopened.advance(500);
  assert.deepEqual(counts(reopened), [0, 0, 1]);
  const [restored] = reopened.highlights.get("fenbi-mark-3");
  assert.equal(restored.startContainer, r2);
  assert.deepEqual([restored.startOffset, restored.endOffset], [0, 5]);
});

test("PR #22 第 2 轮 #1 读档回来前在旧标记的同一位置重标（同色、异色）：撤销放回存档里的原记录原色，不写空、不删存档", async () => {
  for (const old of [[0, 0, 3, 2], [0, 0, 3, 0]]) {
    let release;
    const store = new Map([[PRACTICE, [old]]]);
    const backend = marksBackend(store);
    const env = await bootHighlight({
      store,
      invoke(command, args, context) {
        if (command === "read_practice_marks") return new Promise((resolve) => (release = () => resolve(backend(command, args, context))));
        return backend(command, args, context);
      },
    });
    const t1 = env.textNode(env.element("p", "", env.element("app-ti")));
    env.drag(t1, 0, 3, at(10, 10)); // 第 1 种颜色，正好盖在存档那处上

    release();
    await flushWrites(env);
    assert.deepEqual(store.get(PRACTICE), [[0, 0, 3, 0]], `${old}：合并时同位置以新标的为准`);

    assert.equal(press(env, UNDO).defaultPrevented, true);
    await flushWrites(env);
    assert.deepEqual(store.get(PRACTICE), [old], `${old}：撤销后存档里的原记录原色回来`);
    assert.deepEqual(counts(env), [0, 1, 2].map((i) => (i === old[3] ? 1 : 0)));
    assert.ok(!writes(env).some((c) => c.args.marks.length === 0), `${old}：一次空列表都没写过`);

    const reopened = await bootHighlight({ store });
    reopened.textNode(reopened.element("p", "", reopened.element("app-ti")));
    reopened.advance(500);
    assert.deepEqual(counts(reopened), [0, 1, 2].map((i) => (i === old[3] ? 1 : 0)), `${old}：重新打开还在`);
  }
});

test("PR #22 #1 读档前删掉 / 清掉的是这一步自己的：撤销放回它们，读回来的旧标记不受影响", async () => {
  let release;
  const store = new Map([[PRACTICE, [[1, 0, 5, 2]]]]);
  const backend = marksBackend(store);
  const env = await bootHighlight({
    store,
    invoke(command, args, context) {
      if (command === "read_practice_marks") return new Promise((resolve) => (release = () => resolve(backend(command, args, context))));
      return backend(command, args, context);
    },
  });
  const q1 = env.element("app-ti");
  env.element("app-ti");
  const p1 = env.element("p", "", q1);
  const t1 = env.textNode(p1);
  env.textNode(env.element("p", "", env.document.querySelectorAll("app-ti")[1]));
  env.drag(t1, 0, 3, at(10, 10));
  env.drag(t1, 5, 9, at(80, 10));
  env.hover(20, 15, p1);
  press(env, CLEAR); // 清本题：两处都清掉

  release();
  await flushWrites(env);
  assert.deepEqual(store.get(PRACTICE), [[1, 0, 5, 2]]);

  env.rectsFor(t1, at(10, 10));
  press(env, UNDO);
  await flushWrites(env);
  assert.deepEqual(store.get(PRACTICE).sort(), [[0, 0, 3, 0], [0, 5, 9, 0], [1, 0, 5, 2]].sort(), "撤销清本题：清掉的两处回来，旧标记还在");
  assert.deepEqual(counts(env), [2, 0, 1]);
});

test("PR #22 建议 复制等待期间用户又选了别的：copy 事件和 1 秒兜底都不清掉新选区", async () => {
  for (const settle of [
    (env) => {
      env.document.dispatch("copy");
      env.advance(0);
    },
    (env) => env.advance(1000),
  ]) {
    const { env, t1, t2 } = await practicePage();
    env.drag(t1, 2, 7, at(10, 10));
    press(env, COPY);
    assert.equal(env.selection.rangeCount, 1, "刚标的那段塞回选区");
    // 复制回执还没到，用户按住 ⌥ 拖选了另一段
    env.mouseDown();
    const other = env.select(t2, 0, 3);
    env.mouseUp(0, 0, { altKey: true });
    env.click();
    settle(env);
    assert.equal(env.selection.rangeCount, 1, "用户的新选区留着");
    assert.equal(env.selection.getRangeAt(0), other);
    env.advance(1000);
    assert.equal(env.selection.getRangeAt(0), other, "之后也不会被兜底收走");
    assert.deepEqual(counts(env), [1, 0, 0], "⌥ 拖选不标");
  }
});
