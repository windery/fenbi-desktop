/* 网站侧快捷键与导航：保留历史，且不越过工具栏权限边界。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boot, bootBlurredNote, CATALOG_PATH, DEFAULT_SETTINGS, LONG_ENOUGH_MS, press, TARGET_URL } from "../support/boot.mjs";

/** 粉笔页面：和生产一样，文档提交后 Rust 推一次当前设置（lib.rs 的 on_page_load），工具栏快捷键在那之后才响应。 */
async function bootSite(options = {}) {
  const env = await boot(options);
  env.applySettings(options.current ?? options.settings ?? DEFAULT_SETTINGS);
  return env;
}

/* ── 导航：防重载循环 ───────────────────────────────────────── */

test("决策是已登录且已在目录页：不再 replace，避免重载死循环", async () => {
  const env = await boot({ decision: [1, "logged-in"] });
  assert.deepEqual(env.navigations, []);
  assert.deepEqual(env.reloads, []);
});

test("决策是已登录、站点跳到搜索结果页：不拉回目录页", async () => {
  // 真实搜题的落点（浏览器里实测：window.open("/spa/tiku/guide/question/search?...", "_blank")）。
  // 旧实现会立刻 replace 回目录页，表现成"搜索点了没反应"。
  const env = await boot({
    url: "https://www.fenbi.com/spa/tiku/guide/question/search?q=x&courseSet=syzc&qType=1",
    decision: [1, "logged-in"],
  });
  assert.deepEqual(env.navigations, [], "站内页面一律不干预");

  env.advance(LONG_ENOUGH_MS);
  assert.deepEqual(env.navigations, [], "也不该过一会儿再跳");
});

test("决策是已登录、站点把我带到别的站内页：同样不拉回目录页", async () => {
  const env = await boot({
    url: "https://www.fenbi.com/spa/tiku/guide/home/xingce/xingce",
    decision: [1, "logged-in"],
  });
  assert.deepEqual(env.navigations, []);

  env.advance(LONG_ENOUGH_MS);
  assert.deepEqual(env.navigations, []);
});
test("站点中的收起快捷键仅请求 Rust 调整工具栏，不注入 DOM", async () => {
  for (const platform of ["MacIntel", "Win32"]) {
    const env = await bootSite({ platform });
    const event = press(env, { code: "KeyB", key: "B", shiftKey: true,
      ...(platform === "MacIntel" ? { metaKey: true } : { ctrlKey: true }) });
    assert.equal(event.defaultPrevented, true);
    assert.equal(event.propagationStopped, true);
    assert.equal(env.invocations.at(-1), "toggle_toolbar");
    assert.equal(env.toolbar(), null);
    assert.deepEqual(env.navigations, []);
  }
});

test("裸 Cmd+B 不吞站点按键，也不请求工具栏", async () => {
  const env = await bootSite({ platform: "MacIntel" });
  const before = env.invocations.length;
  assert.equal(press(env, { code:"KeyB", key:"b", metaKey:true }).defaultPrevented, false);
  assert.equal(env.invocations.length, before);
});
test("macOS 快捷键：⌘[ 返回、⌘] 前进、⌘R 刷新、⌘⇧[ 回题库", async () => {
  const env = await bootSite({ platform: "MacIntel" });
  env.history.pushState({}, "", "/spa/tiku/guide/question/search?q=x");
  const searchPath = env.location.pathname;

  const back = press(env, { code: "BracketLeft", key: "[", metaKey: true });
  assert.equal(back.defaultPrevented, true, "要 preventDefault，不让按键漏给站点");
  assert.equal(back.propagationStopped, true, "要 stopPropagation");
  assert.equal(env.location.pathname, CATALOG_PATH, "⌘[ 返回");

  press(env, { code: "BracketRight", key: "]", metaKey: true });
  assert.equal(env.location.pathname, searchPath, "⌘] 前进");

  press(env, { code: "KeyR", key: "r", metaKey: true });
  assert.deepEqual(env.reloads, [searchPath], "⌘R 刷新");

  press(env, { code: "BracketLeft", key: "{", metaKey: true, shiftKey: true });
  assert.deepEqual(env.navigations, [TARGET_URL], "⌘⇧[ 回题库");
  assert.equal(env.location.pathname, CATALOG_PATH);
  env.history.back();
  assert.equal(env.location.href, `https://www.fenbi.com${searchPath}?q=x`, "回题库后返回仍到搜索结果页");
});

test("Windows 快捷键：Alt+← / Alt+→ / Ctrl+R / Ctrl+Shift+[", async () => {
  const env = await bootSite({ platform: "Win32" });
  env.history.pushState({}, "", "/spa/tiku/guide/question/search?q=x");
  const searchPath = env.location.pathname;

  press(env, { code: "ArrowLeft", key: "ArrowLeft", altKey: true });
  assert.equal(env.location.pathname, CATALOG_PATH, "Alt+← 返回");

  press(env, { code: "ArrowRight", key: "ArrowRight", altKey: true });
  assert.equal(env.location.pathname, searchPath, "Alt+→ 前进");

  press(env, { code: "KeyR", key: "r", ctrlKey: true });
  assert.deepEqual(env.reloads, [searchPath], "Ctrl+R 刷新");

  press(env, { code: "BracketLeft", key: "{", ctrlKey: true, shiftKey: true });
  assert.deepEqual(env.navigations, [TARGET_URL], "Ctrl+Shift+[ 回题库");
  assert.equal(env.location.pathname, CATALOG_PATH);
  env.history.back();
  assert.equal(env.location.href, `https://www.fenbi.com${searchPath}?q=x`, "回题库后返回仍到搜索结果页");
});

test("已在题库目录时，回题库快捷键不重复导航或增加历史条目", async () => {
  for (const platform of ["MacIntel", "Win32"]) {
    const env = await bootSite({ platform });
    const initialHistoryLength = env.history.length;
    press(env, { code: "BracketLeft", key: "{", shiftKey: true,
      ...(platform === "MacIntel" ? { metaKey: true } : { ctrlKey: true }) });
    assert.deepEqual(env.navigations, [], `${platform} 目录页不应再次加载`);
    assert.equal(env.history.length, initialHistoryLength, `${platform} 不应增加历史条目`);
  }
});

test("不带修饰键的裸键不触发任何动作", async () => {
  const env = await bootSite({ platform: "MacIntel" });
  env.history.pushState({}, "", "/spa/tiku/guide/question/search?q=x");

  press(env, { code: "BracketLeft", key: "[" });
  press(env, { code: "ArrowLeft", key: "ArrowLeft" });
  press(env, { code: "KeyR", key: "r" });

  assert.deepEqual(env.navigations, []);
  assert.deepEqual(env.reloads, []);
  assert.equal(env.location.pathname, "/spa/tiku/guide/question/search");
});

/* ── WP-84：工具栏快捷键可在设置里改 ───────────────────────── */

function withKeys(changes) {
  const keys = { ...DEFAULT_SETTINGS.shortcuts.keys };
  for (const [id, pair] of Object.entries(changes)) keys[id] = pair;
  return { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SETTINGS.shortcuts, keys } };
}

test("设置里改了工具栏快捷键：粉笔页面上新键管用、旧键不再拦；推来新设置立即生效", async () => {
  const env = await bootSite({ platform: "MacIntel", settings: withKeys({ back: { mac: "Alt+ArrowLeft", win: "Alt+ArrowLeft" } }) });
  env.history.pushState({}, "", "/spa/tiku/guide/question/search?q=x");
  assert.equal(press(env, { code: "BracketLeft", key: "[", metaKey: true }).defaultPrevented, false, "旧的 ⌘[ 不再拦");
  assert.equal(env.location.pathname, "/spa/tiku/guide/question/search");
  assert.equal(press(env, { code: "ArrowLeft", key: "ArrowLeft", altKey: true }).defaultPrevented, true);
  assert.equal(env.location.pathname, CATALOG_PATH);

  env.applySettings(withKeys({ reload: { mac: "F5", win: "F5" } }));
  assert.equal(press(env, { code: "KeyR", key: "r", metaKey: true }).defaultPrevented, false);
  press(env, { code: "F5", key: "F5" });
  assert.equal(env.reloads.length, 1);
});

test("工具栏动作被改成不带 ⌘ / Ctrl / Alt 的键：焦点在输入框里时不拦（照常打字）", async () => {
  const env = await bootSite({ platform: "Win32", settings: withKeys({ reload: { mac: "F5", win: "KeyQ" } }) });
  const field = env.document.createElement("input");
  field.type = "text";
  env.document.body.appendChild(field);
  env.focus(field);
  assert.equal(press(env, { code: "KeyQ", key: "q", target: field }).defaultPrevented, false);
  assert.equal(env.reloads.length, 0);
  env.focus(env.document.body);
  assert.equal(press(env, { code: "KeyQ", key: "q" }).defaultPrevented, true);
  assert.equal(env.reloads.length, 1);
});

/* ── WP-86：可信按键、输入框里不离开页面、整页重载后等推送 ───────── */

test("WP-86 #2 页面脚本造的键盘事件（isTrusted 为 false）：不刷新、不返回、不回题库、不收工具栏，按键原样交给页面", async () => {
  const env = await bootSite({ platform: "MacIntel" });
  env.history.pushState({}, "", "/spa/tiku/guide/question/search?q=x");
  for (const key of [
    { code: "KeyR", key: "r", metaKey: true },
    { code: "BracketLeft", key: "[", metaKey: true },
    { code: "BracketLeft", key: "{", metaKey: true, shiftKey: true },
    { code: "KeyB", key: "B", metaKey: true, shiftKey: true },
  ]) {
    assert.equal(press(env, { ...key, isTrusted: false }).defaultPrevented, false, key.code);
  }
  assert.deepEqual(env.reloads, []);
  assert.deepEqual(env.navigations, []);
  assert.equal(env.location.pathname, "/spa/tiku/guide/question/search");
  assert.ok(!env.invocations.includes("toggle_toolbar"));
  assert.equal(press(env, { code: "KeyR", key: "r", metaKey: true }).defaultPrevented, true, "用户真按的照常");
  assert.equal(env.reloads.length, 1);
});

test("WP-86 #3 焦点在多行输入（笔记框 textarea、可编辑区域）里：刷新 / 返回 / 前进 / 回题库不拦不执行，收工具栏照常；单行输入框不受影响", async () => {
  const env = await bootSite({ platform: "MacIntel" });
  env.history.pushState({}, "", "/spa/tiku/guide/question/search?q=x");
  const note = env.document.createElement("textarea");
  const rich = env.document.createElement("div");
  rich.isContentEditable = true;
  for (const field of [note, rich]) {
    env.document.body.appendChild(field);
    env.focus(field);
    for (const key of [
      { code: "KeyR", key: "r", metaKey: true },
      { code: "BracketLeft", key: "[", metaKey: true },
      { code: "BracketRight", key: "]", metaKey: true },
      { code: "BracketLeft", key: "{", metaKey: true, shiftKey: true },
    ]) {
      assert.equal(press(env, { ...key, target: field }).defaultPrevented, false, `${field.tagName} ${key.code}`);
    }
    assert.deepEqual(env.calls.slice(-4), Array(4).fill({
      command: "page_hint", args: { kind: "leaveBlocked", value: 0 },
    }));
    assert.deepEqual(env.reloads, [], "笔记没保存，不能刷新");
    assert.deepEqual(env.navigations, []);
    assert.equal(env.location.pathname, "/spa/tiku/guide/question/search");
    assert.equal(press(env, { code: "KeyB", key: "B", metaKey: true, shiftKey: true, target: field }).defaultPrevented, true, "收工具栏不离开页面，照常");
  }
  const search = env.document.createElement("input");
  search.type = "text";
  env.document.body.appendChild(search);
  env.focus(search);
  assert.equal(press(env, { code: "KeyR", key: "r", metaKey: true, target: search }).defaultPrevented, true, "单行输入框里 ⌘R 照常刷新");
  assert.equal(env.reloads.length, 1);
  assert.equal(env.calls.filter((call) => call.command === "page_hint").length, 8);
});

test("Esc 失焦后笔记仍在编辑：刷新快捷键提示先保存，站点保存成功后一次即可刷新", async () => {
  const { env, save } = await bootBlurredNote();
  assert.equal(env.document.activeElement, env.document.body);
  const reload = { code: "KeyR", key: "r", metaKey: true };
  assert.equal(press(env, reload).defaultPrevented, true, "也要阻止浏览器默认的刷新");
  assert.deepEqual(env.reloads, []);
  assert.deepEqual(env.calls.at(-1), { command: "page_hint", args: { kind: "leaveBlocked", value: 0 } });
  save.click();
  press(env, reload);
  assert.equal(env.reloads.length, 1);
});

test("改绑刷新后在笔记里打字保持安静，按 F5 才提示", async () => {
  const env = await bootSite({ settings: withKeys({ reload: { mac: "KeyQ", win: "KeyQ" } }) });
  const note = env.element("textarea");
  env.focus(note);
  press(env, { code: "KeyQ", key: "q", target: note });
  assert.ok(!env.invocations.includes("page_hint"));
  env.applySettings(withKeys({ reload: { mac: "F5", win: "F5" } }));
  press(env, { code: "F5", key: "F5", target: note });
  assert.deepEqual(env.calls.at(-1), { command: "page_hint", args: { kind: "leaveBlocked", value: 0 } });
  assert.deepEqual(env.reloads, []);
});

test("WP-86 建议 2 改键后整页重载：收到这个文档的第一次推送之前旧键不响应（不拦、不刷新），推来之后按新键", async () => {
  // initialization_script 定死在启动时：新文档一开始拿到的是旧键位（⌘R），Rust 那边已经改成了 F5
  const env = await boot({ platform: "MacIntel" });
  assert.equal(press(env, { code: "KeyR", key: "r", metaKey: true }).defaultPrevented, false, "推送之前旧键不拦");
  // F5 本身是浏览器自带的强制刷新，一直被兜底拦着（WP-126）；推送之前不执行刷新动作。
  assert.equal(press(env, { code: "F5", key: "F5" }).defaultPrevented, true);
  assert.deepEqual(env.reloads, []);
  env.applySettings(withKeys({ reload: { mac: "F5", win: "F5" } }));
  assert.equal(press(env, { code: "KeyR", key: "r", metaKey: true }).defaultPrevented, false);
  assert.equal(press(env, { code: "F5", key: "F5" }).defaultPrevented, true);
  assert.equal(env.reloads.length, 1);
});

test("WP-86 建议 2 Rust 不推设置的文档（不是 https 的粉笔页面）：不等推送，按启动时那份照常返回", async () => {
  const env = await boot({ platform: "MacIntel", url: "http://www.fenbi.com/spa/tiku/guide/question/search?q=x" });
  env.history.pushState({}, "", "/spa/tiku/guide/question/search?q=y");
  assert.equal(press(env, { code: "BracketLeft", key: "[", metaKey: true }).defaultPrevented, true);
  assert.equal(env.location.search, "?q=x");
});
