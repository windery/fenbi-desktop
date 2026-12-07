/* 页面脚本包（page/manifest.json）：清单和 page/ 目录对得上；按清单拼出的整串生产脚本在做题页上跑得起来，
   几个脚本各自挂好了别人要用的入口。顺序排错时（例如 shortcuts.js 排到 init.js 后面），init.js 会直接抛错，
   highlight.js、question-actions.js 会悄悄不干活，这里都拦得住。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { manifest, REPO_ROOT, scriptName, scriptPath } from "../../scripts/page-bundle.mjs";
import { boot, PRACTICE_URL } from "../support/boot.mjs";

test("清单列的就是 page/ 下全部的脚本：没有漏拼的，也没有列了却不存在的", () => {
  const listed = manifest().scripts.map(scriptPath);
  const inPage = readdirSync(path.join(REPO_ROOT, "page"))
    .filter((name) => name.endsWith(".js"))
    .map((name) => path.join(REPO_ROOT, "page", name));
  for (const file of inPage) assert.ok(listed.includes(file), `page/${path.basename(file)} 没写进 page/manifest.json`);
  const outside = listed.filter((file) => !inPage.includes(file)).map((file) => path.relative(REPO_ROOT, file));
  assert.deepEqual(outside, ["shared/shortcuts.js"], "page/ 之外只拼两个页面共用的快捷键脚本");
});

test("每个占位符在清单的脚本里只出现一次：写进注释的占位符名字也会被整段换掉", () => {
  const { scripts, placeholders } = manifest();
  const all = scripts.map((entry) => readFileSync(scriptPath(entry), "utf8")).join("\n");
  for (const key of Object.keys(placeholders)) {
    assert.equal(all.split(key).length - 1, 1, `${key} 应该只出现在它要填的那一处`);
  }
});

for (const debugBuild of [false, true]) {
  test(`按清单拼出的整串脚本（${debugBuild ? "debug" : "release"} 构建）在做题页上跑起来，每个脚本的入口都挂上了`, async () => {
    const names = manifest()
      .scripts.filter((entry) => debugBuild || !entry.debugBuildOnly)
      .map(scriptName);
    const env = await boot({ url: PRACTICE_URL, html: "", pageScripts: names });
    const w = env.window;
    assert.equal(typeof w.__fenbiSettings, "object", "page-settings.js");
    assert.equal(typeof w.__fenbiKeys, "object", "shortcuts.js");
    assert.equal(typeof w.__fenbiRefreshLoginDecision, "function", "init.js");
    assert.equal(typeof w.__fenbiClearMarks, "function", "highlight.js");
    assert.equal(typeof w.__fenbiCurrentQuestion, "function", "question-actions.js");
    assert.equal(typeof w.__fenbiDebugRequestLogout, debugBuild ? "function" : "undefined", "init-debug.js 只在 debug 构建里拼");
  });
}
