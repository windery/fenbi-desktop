/* 页面运行时（page/runtime.js）：几个注入脚本共用的接口。按生产清单拼出整串页面脚本包跑起来，
   从 window.__fenbiRuntime 调接口，断言 IPC 调用、页面上的样式、鼠标位置这些外部看得到的结果。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { manifest, REPO_ROOT, scriptName } from "../../scripts/page-bundle.mjs";
import { boot, CATALOG_URL, DEFAULT_SETTINGS, PRACTICE_URL } from "../support/boot.mjs";

/** 整串页面脚本包（release 构建的那些）跑在 url 上。 */
async function bootBundle(url = PRACTICE_URL, options = {}) {
  const names = manifest()
    .scripts.filter((entry) => !entry.debugBuildOnly)
    .map(scriptName);
  const env = await boot({ url, html: "", pageScripts: names, ...options });
  return Object.assign(env, { runtime: env.window.__fenbiRuntime });
}

const wrapperStyles = (env, name) => env.document.head.children.filter((el) => el.getAttribute("data-fenbi-wrapper") === name);

/* ── 是不是 spa.fenbi.com ── */

test("spa：只有 https://spa.fenbi.com（不带端口）才算；划词和题目快捷键只在那里装上", async () => {
  for (const [url, spa] of [
    [PRACTICE_URL, true],
    ["https://spa.fenbi.com/ti/exam/solution/1234567", true],
    [CATALOG_URL, false],
    ["http://spa.fenbi.com/ti/exam/exercise/1234567", false],
    ["https://spa.fenbi.com:8443/ti/exam/exercise/1234567", false],
  ]) {
    const env = await bootBundle(url);
    assert.equal(env.runtime.spa, spa, url);
    assert.equal(typeof env.window.__fenbiClearMarks, spa ? "function" : "undefined", `${url}：划词`);
    assert.equal(typeof env.window.__fenbiCurrentQuestion, spa ? "function" : "undefined", `${url}：题目快捷键`);
  }
});

test("practicePage：做题页地址和 Rust（marks.rs 的 practice_of）同一条规则，practice-urls.json 里 spa.fenbi.com 上的每个地址都对得上", async () => {
  const { runtime } = await bootBundle();
  const cases = JSON.parse(readFileSync(path.join(REPO_ROOT, "tests/fixtures/practice-urls.json"), "utf8"));
  let checked = 0;
  for (const [url, expected] of cases) {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.port || parsed.hostname !== "spa.fenbi.com") continue;
    assert.equal(runtime.practicePage(parsed.pathname)?.practice ?? null, expected, url);
    checked++;
  }
  assert.ok(checked > 20, "地址表里 spa.fenbi.com 上的地址都过了一遍");
  assert.deepEqual(runtime.practicePage("/ti/exam/solution/abc"), { practice: "exercise:abc", review: true }, "解析页和练习页同一份练习");
  assert.deepEqual(runtime.practicePage("/ti/memorize/abc"), { practice: "memorize:abc", review: false });
});

/* ── 往工具栏报一句话 ── */

test("hint：发 page_hint，只带 kind 和一个整数（不给就是 0）", async () => {
  const env = await bootBundle(CATALOG_URL);
  const before = env.calls.length;
  env.runtime.hint("collected");
  env.runtime.hint("penColor", 2);
  assert.deepEqual(env.calls.slice(before), [
    { command: "page_hint", args: { kind: "collected", value: 0 } },
    { command: "page_hint", args: { kind: "penColor", value: 2 } },
  ]);
});

test("hint：IPC 拒绝、同步抛错或根本没有 IPC 时静默，不抛给调用方、不往控制台写", async () => {
  for (const fail of [() => Promise.reject(new Error("no toolbar")), () => { throw new Error("ipc gone"); }]) {
    const env = await bootBundle(PRACTICE_URL, { invoke: (command) => (command === "page_hint" ? fail() : Promise.resolve(null)) });
    await env.tick();
    const logged = env.logs.length; // init.js 在 debug 构建里自己写的诊断日志不算
    env.runtime.hint("marksHidden");
    await env.tick();
    assert.equal(env.logs.length, logged);
  }
  const env = await bootBundle();
  delete env.window.__TAURI_INTERNALS__;
  const logged = env.logs.length;
  env.runtime.hint("marksHidden");
  assert.equal(env.logs.length, logged);
});

/* ── 往页面插样式 ── */

test("style：每个名字一条 <style data-fenbi-wrapper>，第一次调用才插，之后只改内容；内容没变不重写", async () => {
  const env = await bootBundle(CATALOG_URL);
  assert.deepEqual(wrapperStyles(env, "probe"), [], "没调用之前不插");
  env.runtime.style("probe", "a { color: red; }");
  env.runtime.style("probe", "a { color: blue; }");
  const [probe, ...extra] = wrapperStyles(env, "probe");
  assert.deepEqual(extra, [], "同一个名字只有一条");
  assert.equal(probe.textContent, "a { color: blue; }");

  let writes = 0;
  const own = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(probe), "textContent");
  Object.defineProperty(probe, "textContent", {
    get: () => own.get.call(probe),
    set: (value) => {
      writes++;
      own.set.call(probe, value);
    },
  });
  env.runtime.style("probe", "a { color: blue; }");
  assert.equal(writes, 0, "内容没变不重写");
  env.runtime.style("probe", "");
  assert.equal(writes, 1);

  env.runtime.style("other", "b {}");
  assert.equal(wrapperStyles(env, "other").length, 1, "别的名字另起一条");
  assert.equal(wrapperStyles(env, "probe")[0], probe);
});

/* ── 鼠标位置 ── */

test("鼠标位置：只认用户真的移动的鼠标；页面脚本造的 mousemove 改不了它", async () => {
  const env = await bootBundle();
  const target = env.element("app-ti");
  const seen = [];
  env.runtime.onPointer((pointer) => seen.push(pointer));
  assert.equal(env.runtime.pointer(), null, "还没动过鼠标");
  assert.equal(env.runtime.pointerTarget(), null);

  env.hover(30, 40, target);
  assert.deepEqual(env.runtime.pointer(), { x: 30, y: 40 });
  assert.equal(env.runtime.pointerTarget(), target);
  env.hover(500, 600, env.document.body, false);
  assert.deepEqual(env.runtime.pointer(), { x: 30, y: 40 }, "造的事件不算");
  assert.deepEqual(seen, [{ x: 30, y: 40 }], "也不通知订阅方");
});

test("鼠标位置：离开这个 WebView（relatedTarget 为空的 mouseout）或窗口失焦就忘掉；在页面里从一个元素移到另一个不算离开", async () => {
  for (const leave of ["leave", "blur"]) {
    const env = await bootBundle();
    const target = env.element("app-ti");
    const seen = [];
    env.runtime.onPointer((pointer) => seen.push(pointer));
    env.hover(30, 40, target);
    env.window.dispatch("mouseout", { relatedTarget: target });
    assert.deepEqual(env.runtime.pointer(), { x: 30, y: 40 }, `${leave}：页面里移来移去不算离开`);
    env[leave]();
    assert.equal(env.runtime.pointer(), null, leave);
    assert.equal(env.runtime.pointerTarget(), null, leave);
    assert.deepEqual(seen, [{ x: 30, y: 40 }, null], `${leave}：忘掉也通知`);
  }
});

test("鼠标位置只在 spa.fenbi.com 上记：别的粉笔页面上一直是 null", async () => {
  const env = await bootBundle(CATALOG_URL);
  env.hover(30, 40, env.document.body);
  assert.equal(env.runtime.pointer(), null);
});

test("运行时的接口是冻结的：页面脚本换不掉里面的函数（鼠标位置、报一句话照旧走包装层自己的）", async () => {
  const env = await bootBundle();
  env.hover(30, 40, env.document.body);
  env.evalScript("window.__fenbiRuntime.pointer = function () { return { x: 1, y: 1 }; }; window.__fenbiRuntime.spa = false;");
  assert.deepEqual(env.window.__fenbiRuntime.pointer(), { x: 30, y: 40 });
  assert.equal(env.window.__fenbiRuntime.spa, true);
});

/* ── 换页通知 ── */

/** 订阅换页通知，返回每次通知时的路径。 */
function routeLog(env) {
  const seen = [];
  env.runtime.onRouteChange(() => seen.push(env.location.pathname));
  return seen;
}

test("换页通知：站点调 pushState / replaceState 后，在下一个任务里通知（不等定时检查）；同一个任务里连着改几次只通知一次", async () => {
  const env = await bootBundle();
  const seen = routeLog(env);
  env.history.pushState(null, "", "/ti/exam/exercise/2");
  assert.deepEqual(seen, [], "不在站点调 pushState 的当中通知");
  env.advance(0);
  assert.deepEqual(seen, ["/ti/exam/exercise/2"]);

  env.history.replaceState(null, "", "/ti/exam/exercise/3");
  env.history.pushState(null, "", "/ti/exam/exercise/4");
  env.advance(0);
  assert.deepEqual(seen, ["/ti/exam/exercise/2", "/ti/exam/exercise/4"], "连着改两次只通知一次，订阅方看此刻的地址");

  env.history.pushState(null, "", "/ti/exam/exercise/4");
  env.advance(1000);
  assert.equal(seen.length, 2, "地址没变不通知");
});

test("换页通知：同一个任务里改走又改回来也通知一次（订阅方按此刻的地址自己判断，这时就是没换）", async () => {
  const env = await bootBundle();
  const seen = routeLog(env);
  env.history.pushState(null, "", "/ti/exam/exercise/2");
  env.history.pushState(null, "", "/ti/exam/exercise/1234567");
  env.advance(0);
  assert.deepEqual(seen, ["/ti/exam/exercise/1234567"]);
});

test("换页通知：浏览器前进后退在遍历提交后通知；不走 History API 的改动最晚 400 毫秒内察觉，工具栏也跟着重读", async () => {
  const env = await bootBundle("https://spa.fenbi.com/ti/exam/solution/1234567");
  const seen = routeLog(env);
  env.history.pushState(null, "", "/ti/exam/solution/2");
  env.advance(0);
  env.history.back();
  assert.deepEqual(seen, ["/ti/exam/solution/2"], "popstate 当中不通知");
  env.advance(0);
  assert.deepEqual(seen, ["/ti/exam/solution/2", "/ti/exam/solution/1234567"]);

  // 例如站点改用 Navigation API：地址变了，没有 pushState、也没有 popstate
  const ipcBefore = env.invocations.filter((c) => c === "practice_page_changed").length;
  Object.assign(env.location, { pathname: "/ti/exam/exercise/1234567", href: "https://spa.fenbi.com/ti/exam/exercise/1234567" });
  env.advance(400);
  assert.deepEqual(seen.at(-1), "/ti/exam/exercise/1234567", "兜底的定时比较察觉到了");
  assert.equal(env.invocations.filter((c) => c === "practice_page_changed").length, ipcBefore + 1, "从解析页进了做题页：工具栏重读");
});

test("换页通知：一个订阅方抛错不影响别的；只在 spa.fenbi.com 上有", async () => {
  const env = await bootBundle();
  env.runtime.onRouteChange(() => {
    throw new Error("订阅方自己的错");
  });
  const seen = routeLog(env);
  env.history.pushState(null, "", "/ti/exam/exercise/2");
  env.advance(0);
  assert.deepEqual(seen, ["/ti/exam/exercise/2"]);

  const catalog = await bootBundle(CATALOG_URL);
  const elsewhere = routeLog(catalog);
  catalog.history.pushState(null, "", "/spa/tiku/guide/other");
  catalog.advance(1000);
  assert.deepEqual(elsewhere, []);
});

test("订阅方静置时换页不用等自己的定时检查：划词下一个任务里就按新地址读存档，题目快捷键的焦点环下一个任务里就离开上一页的题", async () => {
  const env = await bootBundle(PRACTICE_URL, { settings: { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, locate: "current" } } });
  env.window.innerHeight = 800;
  env.applySettings({ ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, locate: "current" } });
  const question = env.element("app-ti");
  question.rect = { top: 80, bottom: 580 };
  env.advance(400);
  assert.equal(question.getAttribute("data-fenbi-current"), "", "前提：焦点环在这道题上");

  env.history.pushState(null, "", "/ti/exam/exercise/other");
  env.advance(0);
  assert.deepEqual(
    env.calls.filter((c) => c.command === "read_practice_marks").at(-1),
    { command: "read_practice_marks", args: { practice: "exercise:other" } },
    "划词切到新练习"
  );
  assert.equal(question.getAttribute("data-fenbi-current"), null, "上一页的题不再标着");
});
