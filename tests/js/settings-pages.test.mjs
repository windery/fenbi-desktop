/* 设置页面的一页单独跑：只加载那一页的文件和它用的零件（ui.js、settings-rows.js、settings-notes.js），不加载主文件和工具栏。
   主文件换成一个最小的替身 ctx：change 记下改了哪一组、把改动套到设置上再重画这一页；paint 重画这一页。
   证明改一页只要读这一页和它用的零件，也锁住各页对外的样子：build(section) 搭、paint(设置, 默认) 画、改动按组交给主文件、按组登记提示位。
   整个设置页面（主文件、保存队列、切页、Esc）在 feature-settings.test.mjs。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, DEFAULT_SETTINGS, SETTINGS_RULES } from "../support/boot.mjs";
import { toolbarSource } from "../../scripts/page-bundle.mjs";

const PARTS = ["ui.js", "shortcuts.js", "settings-rows.js", "settings-notes.js"];

/** 自己或祖先带 hidden：用户看不见。 */
const hidden = (node) => {
  for (let at = node; at && at.getAttribute; at = at.parentNode) if (at.getAttribute("hidden") !== null) return true;
  return false;
};
/** 控件变灰、点不了：自己带 disabled，或在带 disabled 的 <fieldset> 里。 */
const greyedOut = (control) => {
  for (let at = control; at && at.getAttribute; at = at.parentNode) {
    if ((at === control || at.tagName === "FIELDSET") && at.getAttribute("disabled") !== null) return true;
  }
  return false;
};

/** 在空白页面里只加载 files，用替身 ctx 搭起 page 这一页。rules 是主文件交给各页的取值规则（默认是 settings.rs 生成的那份夹具）。 */
async function bootPage(page, files, { settings = DEFAULT_SETTINGS, rules = SETTINGS_RULES, innerWidth } = {}) {
  const env = await boot({ html: "", pageScripts: [], invoke: () => Promise.resolve(null) });
  if (innerWidth) env.window.innerWidth = innerWidth;
  env.evalScript([...PARTS, ...files].map(toolbarSource).join("\n"));
  const ns = env.window.__fenbiSettingsPage;
  const keys = env.window.__fenbiKeys;
  let current = structuredClone(settings);
  const changes = [];
  const slots = {};
  const section = env.element("section");
  const ctx = {
    keys,
    mac: true,
    supported: true,
    rows: ns.rows(),
    notes: ns.notes(env.element("div"), () => true),
    settings: () => current,
    defaults: () => DEFAULT_SETTINGS,
    rules: () => rules,
    bound: (from) => keys.bindings(from, true),
    change(group, mutate) {
      changes.push(group);
      mutate(current);
      view.paint(current, DEFAULT_SETTINGS);
    },
    paint: () => view.paint(current, DEFAULT_SETTINGS),
    slot(group, where) {
      slots[group] = where;
    },
    attached: () => true,
    lastRejected: () => null,
  };
  const view = ns.pages[page](ctx);
  view.build(section);
  view.paint(current, DEFAULT_SETTINGS);
  const within = (selector) => env.document.querySelectorAll(selector).filter((node) => section.contains(node));
  const rowOf = (name) => within(".fenbi-row").find((row) => row.querySelector(".fenbi-row-name")?.textContent === name) ?? null;
  return { env, section, changes, slots, within, rowOf, settings: () => current, repaint: ctx.paint };
}

test("解析页单独跑：搭出两张卡片、按设置画好；选了就按「review」这一组交给主文件，左栏宽度拖动时只改数字、松手才交", async () => {
  const page = await bootPage("review", ["settings-review.js"]);
  assert.equal(page.within(".fenbi-page-title")[0].textContent, "解析页");
  assert.equal(page.within(".fenbi-card").length, 2);
  const radios = page.rowOf("解析展开方式").querySelector(".fenbi-seg");
  assert.deepEqual(radios.children.map((label) => [label.children[0].value, label.children[0].checked]), [["site", true], ["expand", false], ["collapse", false]]);
  const splitOn = page.rowOf("左右分栏").querySelector(".fenbi-switch");
  const ratio = page.within(".fenbi-range")[0];
  assert.equal(splitOn.checked, false);
  assert.ok(greyedOut(ratio), "分栏关着，左栏宽度变灰");
  assert.equal(page.within(".fenbi-ratio-value")[0].textContent, "64%");

  const expand = radios.children[1].children[0];
  expand.checked = true;
  expand.dispatch("change");
  assert.deepEqual(page.changes, ["review"]);
  assert.equal(page.settings().solution.expand, "expand");

  splitOn.checked = true;
  splitOn.dispatch("change");
  assert.ok(!greyedOut(ratio), "打开分栏，重画后左栏宽度能用");
  ratio.value = "40";
  ratio.dispatch("input");
  assert.equal(page.within(".fenbi-ratio-value")[0].textContent, "40%");
  assert.deepEqual(page.changes, ["review", "review"], "拖动时不交");
  ratio.dispatch("change");
  assert.deepEqual(page.changes, ["review", "review", "review"]);
  assert.equal(page.settings().split.leftPercent, 40);
});

test("解析页单独跑：保存被拒的原因写在分栏那张卡片里（登记为「review」）；「窗口宽 1280 以上才分栏」按画的时候的窗口宽度显隐", async () => {
  const narrow = await bootPage("review", ["settings-review.js"], { settings: { ...DEFAULT_SETTINGS, split: { ...DEFAULT_SETTINGS.split, enabled: true } }, innerWidth: 1000 });
  assert.deepEqual(Object.keys(narrow.slots), ["review"]);
  const splitCard = narrow.within(".fenbi-card")[1];
  assert.ok(splitCard.contains(narrow.slots.review));
  const hint = narrow.within(".fenbi-row-hint")[0];
  assert.ok(!hidden(hint));

  narrow.env.window.innerWidth = 1400;
  narrow.repaint();
  assert.ok(hidden(hint), "窗口拉宽后主文件再画一次，提示收起");
});

test("解析页单独跑：按主文件给的取值规则搭，替身换一组左栏上下限和解析展开方式的取值，滑块和选项跟着变；没配字的取值直接显示值本身", async () => {
  const rules = structuredClone(SETTINGS_RULES);
  rules.split.leftPercent = { min: 20, max: 80 };
  rules.solution.expand = ["collapse", "site", "later"];
  const page = await bootPage("review", ["settings-review.js"], { rules });
  const ratio = page.within(".fenbi-range")[0];
  assert.deepEqual(["min", "max", "step"].map((name) => ratio.getAttribute(name)), ["20", "80", "1"]);
  const radios = page.rowOf("解析展开方式").querySelector(".fenbi-seg");
  assert.deepEqual(radios.children.map((label) => [label.children[0].value, label.textContent]), [["collapse", "全部折叠"], ["site", "跟随粉笔"], ["later", "later"]]);
  assert.deepEqual(radios.children.map((label) => label.children[0].checked), [false, true, false], "选中的照设置（site）");
});
