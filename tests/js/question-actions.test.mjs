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

/** 当前题标识现在标在哪几道题上（data-fenbi-current 的值）。 */
const boxes = (qs) => qs.map((q) => q.ti.getAttribute("data-fenbi-current"));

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

test("WP-165 点了某道题：当前题就是那道，滚动（含滚轮）不变；整道滚出屏幕、点题目外面后恢复按滚动判断", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  pick(env, qs[2].buttons.collect); // 点在题里的任何地方都算
  press(env, D);
  assert.equal(qs[2].buttons.draft.clicks, 1);
  // 往下滚了一点：第 3 道还露着一截，按滚动判断会是别的题，但点选的照留
  env.window.dispatch("wheel", { isTrusted: true });
  qs[1].ti.rect = { top: -200, bottom: 390 };
  qs[2].ti.rect = { top: 410, bottom: 990 };
  env.window.dispatch("scroll", {});
  env.advance(20);
  press(env, D);
  assert.equal(qs[2].buttons.draft.clicks, 2, "滚轮不作废点选");
  // 第 3 道整个滚出屏幕（往上滚回去）：标识回到按滚动判断的那道
  qs[0].ti.rect = { top: 80, bottom: 700 };
  qs[1].ti.rect = { top: 720, bottom: 1300 };
  qs[2].ti.rect = { top: 1320, bottom: 1900 };
  env.window.dispatch("scroll", {});
  env.advance(20);
  assert.deepEqual(boxes(qs), ["auto", null, null]);
  press(env, D);
  assert.equal(qs[0].buttons.draft.clicks, 1, "点选的滚出屏幕，按滚动判断");
  // 点题目外面：标识当场回到按滚动判断
  pick(env, qs[1].text);
  assert.deepEqual(boxes(qs), [null, "chosen", null]);
  pick(env, env.document.body);
  assert.deepEqual(boxes(qs), ["auto", null, null]);
  press(env, S);
  assert.equal(qs[0].buttons.collect.clicks, 1);
});

test("WP-171 / WP-173 #1 标着的那道刚滚出屏幕、被站点换掉，标识还没挪：第一下只把标识挪到新的当前题、不收藏不清标记；看到标识再按才作用", async () => {
  for (const change of ["滚出屏幕", "被换掉"]) {
    const env = await bootPage({ url: SOLUTION });
    const qs = readingPage(env);
    ready(env);
    assert.deepEqual(boxes(qs), [null, "auto", null]);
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
    assert.equal(boxes(qs)[2], "auto", `${change}：标识挪到了新的当前题`);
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
  assert.equal(fresh.ti.getAttribute("data-fenbi-current"), "auto");
  press(env, S);
  assert.equal(fresh.buttons.collect.clicks, 1, "新页的当前题");
  assert.equal(old.reduce((n, q) => n + q.buttons.collect.clicks, 0), 0);
  // 关着「标出当前题」也一样不认上一页的题
  const off = await bootPage({ url: SOLUTION, settings: withShortcuts({ currentBox: false }) });
  const leftover = readingPage(off);
  press(off, S);
  off.history.pushState(null, "", "/ti/exam/solution/next");
  assert.equal(press(off, S).defaultPrevented, false);
  assert.equal(leftover[1].buttons.collect.clicks, 1, "换页前那一下照常，换页后不再点");
  // 上一页的题一直不卸下（站点复用节点，推测不常见）：最多等 3 秒就照常认
  off.advance(3100);
  assert.equal(press(off, S).defaultPrevented, true);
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
  assert.deepEqual(boxes(qs), [null, null, "auto"], "滑动后标识跟着滚动");
  press(env, S);
  assert.equal(qs[2].buttons.collect.clicks, 1);
  assert.equal(qs[1].buttons.collect.clicks, 0);
  pick(env, qs[1].text);
  press(env, M);
  assert.equal(qs[1].buttons.mark.clicks, 1, "真点了才定住");
  // 右键（不是主键）不算点选
  env.window.dispatch("click", { isTrusted: true, target: qs[2].text, button: 2 });
  assert.deepEqual(boxes(qs), [null, "chosen", null]);
});

test("WP-173 建议：站点脚本去掉了当前题标识属性，这一下不写，先把标识恢复", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  ready(env);
  qs[1].ti.removeAttribute("data-fenbi-current");
  assert.equal(press(env, S).defaultPrevented, false);
  assert.equal(qs[1].buttons.collect.clicks, 0);
  assert.equal(boxes(qs)[1], "auto", "标识恢复了");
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

test("WP-165 / WP-179 / WP-198 当前题标识（B 弱化版 + 材料题吸顶标题栏）：跟随态仅极淡衬底无边线，锁定态加深衬底并加 1px 圆角内细实线无光晕；吸顶标题栏同步不透明实色并补齐顶边细线；4 色按表用对透明度；关掉开关不留任何当前题样式", async () => {
  const env = await bootPage({ url: SOLUTION });
  const qs = readingPage(env);
  env.advance(400); // 题目画出来不发滚动事件：定时看一眼时把标识画上
  assert.deepEqual(boxes(qs), [null, "auto", null]);
  const style = () => env.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions");

  const parseDecls = (body) =>
    body
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((item) => {
        const colon = item.indexOf(":");
        assert.ok(colon > 0, `合法 CSS 声明：${item}`);
        return [item.slice(0, colon).trim().toLowerCase(), item.slice(colon + 1).trim()];
      });

  // 解析顶层规则与 @media (...) 块内规则，按层叠先后保留每条声明，防止后置覆盖（如追加 box-shadow: none）绕过断言。
  const parseSheet = (css) => {
    const top = [];
    const media = [];
    let i = 0;
    const readBlock = (src, start) => {
      let depth = 1;
      let j = start;
      while (j < src.length && depth > 0) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      assert.equal(depth, 0, "CSS 花括号配对");
      return [src.slice(start, j - 1), j];
    };
    const pushRule = (target, selText, body) => {
      const decls = parseDecls(body);
      for (const selector of selText.split(",").map((s) => s.trim()).filter(Boolean)) {
        target.push({ selector, decls });
      }
    };
    while (i < css.length) {
      while (i < css.length && /\s/.test(css[i])) i++;
      if (i >= css.length) break;
      const open = css.indexOf("{", i);
      assert.ok(open > i, "CSS 规则头完整");
      const header = css.slice(i, open).trim();
      const [body, next] = readBlock(css, open + 1);
      i = next;
      if (header.startsWith("@media")) {
        const inner = [];
        let k = 0;
        while (k < body.length) {
          while (k < body.length && /\s/.test(body[k])) k++;
          if (k >= body.length) break;
          const innerOpen = body.indexOf("{", k);
          assert.ok(innerOpen > k, "@media 内规则头完整");
          const innerSel = body.slice(k, innerOpen).trim();
          const [innerBody, innerNext] = readBlock(body, innerOpen + 1);
          k = innerNext;
          pushRule(inner, innerSel, innerBody);
        }
        media.push({ condition: header, rules: inner });
      } else {
        pushRule(top, header, body);
      }
    }
    return { top, media };
  };

  // 按层叠顺序汇总匹配选择器列表在 prop 上的全部声明，返回最终生效值（以及声明列表）。
  const effective = (rules, selectors, prop) => {
    const set = new Set(selectors);
    const values = [];
    for (const rule of rules) {
      if (!set.has(rule.selector)) continue;
      for (const [k, v] of rule.decls) if (k === prop) values.push(v);
    }
    return { values, final: values.at(-1) };
  };

  const blend = (rgb, a) => rgb.split(",").map((n) => Math.round(255 * (1 - a) + Number(n.trim()) * a)).join(", ");

  const assertMarkerStyle = (rgb, [autoBg, chosenBg, chosenBorder], label) => {
    const css = style().textContent;
    const { top, media } = parseSheet(css);
    const base = "app-ti[data-fenbi-current]";
    const baseBefore = `${base}::before`;
    const chosenBefore = 'app-ti[data-fenbi-current="chosen"]::before';
    const baseSticky = `${base} .ti-container > .title.sticky`;
    const chosenSticky = 'app-ti[data-fenbi-current="chosen"] .ti-container > .title.sticky';
    const autoSolid = blend(rgb, autoBg);
    const chosenSolid = blend(rgb, chosenBg);

    assert.equal(effective(top, ["app-ti"], "scroll-margin-top").final, "72px", `${label}：保留 TOP_GAP 滚动留空`);
    assert.equal(effective(top, [base], "position").final, "relative", `${label}：仅在当前题上设定位上下文`);

    // ::before 跟随态（auto）最终生效值
    assert.equal(effective(top, [baseBefore], "content").final, '""', `${label}：伪元素内容`);
    assert.equal(effective(top, [baseBefore], "position").final, "absolute", `${label}：绝对定位不占布局高度`);
    assert.equal(effective(top, [baseBefore], "top").final, "0", `${label}：显式 top`);
    assert.equal(effective(top, [baseBefore], "right").final, "8px", `${label}：显式 right`);
    assert.equal(effective(top, [baseBefore], "bottom").final, "6px", `${label}：显式 bottom`);
    assert.equal(effective(top, [baseBefore], "left").final, "8px", `${label}：显式 left`);
    assert.equal(effective(top, [baseBefore], "border-radius").final, "6px", `${label}：6px 圆角`);
    assert.equal(effective(top, [baseBefore], "background-color").final, `rgba(${rgb}, ${autoBg})`, `${label}：跟随态衬底透明度 ${autoBg}`);
    assert.equal(effective(top, [baseBefore], "box-shadow").final, "none", `${label}：跟随态不画边线`);
    assert.equal(effective(top, [baseBefore], "pointer-events").final, "none", `${label}：不拦截点击`);
    assert.equal(effective(top, [baseBefore], "transition").final, "background-color 120ms ease-out, box-shadow 120ms ease-out", `${label}：120ms 平滑过渡`);

    // ::before 锁定态（chosen）层叠后的最终生效值（WP-194 第 3 条：后置 box-shadow: none 必被拦住）
    assert.equal(effective(top, [baseBefore, chosenBefore], "background-color").final, `rgba(${rgb}, ${chosenBg})`, `${label}：锁定态衬底透明度 ${chosenBg}`);
    const chosenBoxShadow = effective(top, [baseBefore, chosenBefore], "box-shadow");
    assert.equal(chosenBoxShadow.final, `inset 0 0 0 1px rgba(${rgb}, ${chosenBorder})`, `${label}：锁定态最终生效的边线为 1px 内细实线（透明度 ${chosenBorder}）`);
    assert.deepEqual(
      effective(top, [chosenBefore], "box-shadow").values,
      [`inset 0 0 0 1px rgba(${rgb}, ${chosenBorder})`],
      `${label}：锁定态 ::before 仅一条 box-shadow 声明，无后置覆盖`,
    );

    // 材料题吸顶标题栏 .title.sticky（WP-196 / WP-198）：不透明预混合实色 + 锁定态补齐顶边细线
    assert.equal(effective(top, [baseSticky], "background-color").final, `rgb(${autoSolid})`, `${label}：吸顶标题栏跟随态用不透明预混合实色`);
    assert.doesNotMatch(effective(top, [baseSticky], "background-color").final, /^rgba\(/, `${label}：吸顶标题栏跟随态必须不透明，滚动不透字`);
    assert.equal(effective(top, [baseSticky], "border-top-left-radius").final, "4px", `${label}：吸顶标题栏左上圆角贴合 6px 外框`);
    assert.equal(effective(top, [baseSticky], "border-top-right-radius").final, "4px", `${label}：吸顶标题栏右上圆角贴合 6px 外框`);
    assert.equal(effective(top, [baseSticky], "box-shadow").final, "none", `${label}：吸顶标题栏跟随态无顶边细线`);
    assert.equal(effective(top, [baseSticky], "transition").final, "background-color 120ms ease-out, box-shadow 120ms ease-out", `${label}：吸顶标题栏 120ms 过渡`);

    assert.equal(effective(top, [baseSticky, chosenSticky], "background-color").final, `rgb(${chosenSolid})`, `${label}：吸顶标题栏锁定态用不透明预混合实色`);
    assert.doesNotMatch(effective(top, [baseSticky, chosenSticky], "background-color").final, /^rgba\(/, `${label}：吸顶标题栏锁定态必须不透明`);
    assert.equal(
      effective(top, [baseSticky, chosenSticky], "box-shadow").final,
      `inset 0 1px 0 0 rgba(${rgb}, ${chosenBorder})`,
      `${label}：吸顶标题栏锁定态最终生效为顶边 1px 内细实线`,
    );
    assert.deepEqual(
      effective(top, [chosenSticky], "box-shadow").values,
      [`inset 0 1px 0 0 rgba(${rgb}, ${chosenBorder})`],
      `${label}：吸顶标题栏锁定态仅一条 box-shadow 声明，无后置覆盖`,
    );

    // 减少动态效果同时关掉 ::before 与吸顶标题栏过渡
    const reducedRules = media
      .filter((m) => m.condition === "@media (prefers-reduced-motion: reduce)")
      .flatMap((m) => m.rules);
    assert.equal(effective(reducedRules, [baseBefore], "transition").final, "none", `${label}：::before 遵守减少动态效果`);
    assert.equal(effective(reducedRules, [baseSticky], "transition").final, "none", `${label}：吸顶标题栏遵守减少动态效果`);

    // 硬护栏：不占用 app-ti::after（粉笔题间分隔线）及禁用旧 outline / dashed / color-mix / :has / inset 简写
    assert.doesNotMatch(css, /::after/, `${label}：不得占用 app-ti::after 或标题栏 ::after`);
    assert.doesNotMatch(css, /color-mix/, `${label}：兼容 macOS 10.15 不用 color-mix`);
    assert.doesNotMatch(css, /dashed/, `${label}：不再使用虚线`);
    assert.doesNotMatch(css, /\boutline\b/, `${label}：不再使用 outline`);
    assert.doesNotMatch(css, /:has\(/, `${label}：不用 :has()`);
    assert.doesNotMatch(css, /\binset\s*:/, `${label}：不用 inset 简写`);
  };

  // 默认蓝（并锁定预混合实色精确值）
  assertMarkerStyle("40, 95, 184", [0.032, 0.042, 0.24], "默认蓝");
  assert.ok(style().textContent.includes("background-color: rgb(248, 250, 253);"), "默认蓝 auto 实色 #f8fafd");
  assert.ok(style().textContent.includes("background-color: rgb(246, 248, 252);"), "默认蓝 chosen 实色 #f6f8fc");

  // 其余 3 种预设色各自按表校准透明度（WP-198：紫 auto 提至 0.032，其余三色不动）
  for (const [hex, rgb, alphas, name] of [
    ["#2b8a3e", "43, 138, 62", [0.034, 0.044, 0.24], "绿"],
    ["#e8590c", "232, 89, 12", [0.028, 0.036, 0.21], "橙"],
    ["#7048e8", "112, 72, 232", [0.032, 0.034, 0.18], "紫"],
    ["#E8590C", "232, 89, 12", [0.028, 0.036, 0.21], "大写橙"],
    ["#123456", "18, 52, 86", [0.032, 0.042, 0.24], "表外合法颜色回落蓝色透明度"],
  ]) {
    env.applySettings(withShortcuts({ currentColor: hex }));
    assertMarkerStyle(rgb, alphas, name);
  }

  // 滚动：标识跟着走（下一帧画）
  env.applySettings(withShortcuts({ currentColor: "#285fb8" }));
  qs[1].ti.rect = { top: -400, bottom: 190 };
  qs[2].ti.rect = { top: 210, bottom: 790 };
  env.window.dispatch("scroll", {});
  env.advance(20);
  assert.deepEqual(boxes(qs), [null, null, "auto"]);
  pick(env, qs[1].text);
  assert.deepEqual(boxes(qs), [null, "chosen", null], "点了立刻挪过去进入锁定态");

  // 关掉「标出当前题」：属性清掉、样式里不留任何当前题标识规则（含材料题吸顶标题栏规则）
  env.applySettings(withShortcuts({ currentBox: false }));
  assert.deepEqual(boxes(qs), [null, null, null]);
  assert.doesNotMatch(style().textContent, /title\.sticky/, "关掉开关后不留材料题吸顶标题栏规则");
  assert.equal(style().textContent, "app-ti { scroll-margin-top: 72px; }", "关掉开关后不留任何当前题标识样式");
  // 重开后恢复锁定态与标识样式
  env.applySettings(withShortcuts({ currentBox: true }));
  assert.deepEqual(boxes(qs), [null, "chosen", null]);
  assertMarkerStyle("40, 95, 184", [0.032, 0.042, 0.24], "重开恢复默认蓝");
  // 关掉做题快捷键总开关：同样撤掉属性与标识样式
  env.applySettings(withShortcuts({ question: false }));
  assert.deepEqual(boxes(qs), [null, null, null], "做题快捷键关着没有当前题，也不画标识");
  assert.equal(style().textContent, "app-ti { scroll-margin-top: 72px; }");
  // 恢复总开关后校验非法颜色注入
  env.applySettings(withShortcuts({ question: true, currentColor: "red;} body{display:none" }));
  assert.doesNotMatch(style().textContent, /display:none/);
  assert.equal(style().textContent, "app-ti { scroll-margin-top: 72px; }", "非法颜色不拼进样式");
  // WP-173 建议：设置对象和站点脚本共用，带 toString 的对象校验时一个样、拼的时候另一个样也拼不进去
  let calls = 0;
  const sneaky = { toString: () => (calls++ ? "red;} body{display:none" : "#285fb8") };
  env.applySettings(withShortcuts({ currentColor: sneaky }));
  assert.doesNotMatch(style().textContent, /display:none/);
  assert.equal(style().textContent, "app-ti { scroll-margin-top: 72px; }");

  // 启动时就关着「标出当前题」：不注入任何标识样式，即使按 J/K 翻题也只注入 scroll-margin-top
  const offEnv = await bootPage({ url: SOLUTION, settings: withShortcuts({ currentBox: false }) });
  const offQs = readingPage(offEnv);
  offEnv.advance(400);
  assert.deepEqual(boxes(offQs), [null, null, null]);
  assert.equal(offEnv.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions"), undefined, "关着启动时不注入样式");
  press(offEnv, J);
  const offStyle = offEnv.document.head.children.find((el) => el.getAttribute("data-fenbi-wrapper") === "question-actions");
  assert.equal(offStyle.textContent, "app-ti { scroll-margin-top: 72px; }", "关着时翻题也绝不注入当前题标识样式");
  assert.deepEqual(boxes(offQs), [null, null, null]);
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
  assert.deepEqual(boxes(qs), ["auto", null], "标识还在这道");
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
  assert.deepEqual(boxes(qs), [null, "auto", null]);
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
  assert.deepEqual(boxes(qs), [null, null, "auto"]);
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
  assert.deepEqual(boxes(qs), [null, "auto", null], "标识先挪到翻到的那道");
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
    assert.deepEqual(boxes(qs), trusted ? [null, "auto"] : ["auto", null], trusted ? "真滚动：标识跟着走" : "合成的滚轮、触摸不算用户滚动：标识留在原题");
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
  env.applySettings(DEFAULT_SETTINGS);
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
  assert.deepEqual(boxes(qs), [null, null, "auto"], "标识立刻挪到翻到的那道");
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
