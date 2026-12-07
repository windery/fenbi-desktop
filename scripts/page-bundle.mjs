// 页面脚本包的 Node 这一侧：按 page/manifest.json 拼粉笔页面的脚本，按 toolbar/index.html 拼工具栏页面的脚本。
//
// 清单只有一份。Rust 的 src-tauri/src/page_bundle.rs 读同一份清单拼生产用的脚本，这里给测试和构建脚本用，
// 所以测试跑的就是生产的顺序和占位符，不另抄一份。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PAGE_DIR = path.join(REPO_ROOT, "page");
const TOOLBAR_DIR = path.join(REPO_ROOT, "toolbar");
const SHARED_DIR = path.join(REPO_ROOT, "shared");

/** page/manifest.json：注入粉笔页面的脚本按什么顺序拼、哪个只在 debug 构建里拼、有哪些占位符。 */
export function manifest() {
  return JSON.parse(readFileSync(path.join(PAGE_DIR, "manifest.json"), "utf8"));
}

/** 清单里一项的文件名（不带目录），测试按它挑脚本。 */
export function scriptName(entry) {
  return path.basename(entry.file);
}

/** 清单里一项的绝对路径（清单里的路径相对 page/）。 */
export function scriptPath(entry) {
  return path.join(PAGE_DIR, entry.file);
}

/**
 * 拼粉笔页面的脚本，和 Rust 的 page_bundle::assemble 同一个顺序、同一套占位符。
 * - only：只要其中几个（按文件名）。只筛不改序，清单里没有的名字直接报错。
 * - values：占位符的值，键是占位符本身。拼出来的脚本里出现的占位符都得给值；快捷键表不给就用 shared/shortcuts.json。
 * - debugBuild：false 时跳过只在 debug 构建里拼的脚本。
 * - override：按文件名换成另一段源码（拿旧版本验证测试是否有效时用）。
 */
export function pageScript({ only, values = {}, debugBuild = true, override = {} } = {}) {
  const { scripts, placeholders } = manifest();
  for (const name of only ?? []) {
    if (!scripts.some((entry) => scriptName(entry) === name)) throw new Error(`page/manifest.json 里没有 ${name}`);
  }
  values = { __SHORTCUT_TABLE__: shortcutTable(), ...values };
  let source = scripts
    .filter((entry) => debugBuild || !entry.debugBuildOnly)
    .filter((entry) => !only || only.includes(scriptName(entry)))
    .map((entry) => override[scriptName(entry)] ?? readFileSync(scriptPath(entry), "utf8"))
    .join("\n");
  for (const key of Object.keys(placeholders)) {
    if (!source.includes(key)) continue;
    if (!(key in values)) throw new Error(`占位符 ${key} 没给值`);
    // 用 split / join 而不是 replaceAll：值里的 $ 不该被当成替换模式。
    source = source.split(key).join(values[key]);
  }
  return source;
}

/** 快捷键表的原文（shared/shortcuts.json），填进 shortcuts.js 的 __SHORTCUT_TABLE__。 */
export function shortcutTable() {
  return readFileSync(path.join(SHARED_DIR, "shortcuts.json"), "utf8");
}

/** 工具栏页面按 <script src> 加载的文件名，顺序同 toolbar/index.html。 */
export function toolbarScriptNames() {
  const html = readFileSync(path.join(TOOLBAR_DIR, "index.html"), "utf8");
  return Array.from(html.matchAll(/<script src="([^"]+)"><\/script>/g), (match) => match[1]);
}

/** 工具栏页面要的一个脚本：toolbar/ 里有就用它，没有就是两个页面共用、放在 shared/ 里的。 */
export function toolbarFile(name) {
  const own = path.join(TOOLBAR_DIR, name);
  return existsSync(own) ? own : path.join(SHARED_DIR, name);
}

/** 工具栏页面要的一个脚本的源码，快捷键表已经填好（scripts/build-ui.mjs 照它往 dist 里写）。 */
export function toolbarSource(name) {
  return readFileSync(toolbarFile(name), "utf8").split("__SHORTCUT_TABLE__").join(shortcutTable());
}

/** 工具栏页面的全部脚本，按 index.html 的顺序拼在一起（测试在一个沙箱里跑它们）。 */
export function toolbarScript() {
  return toolbarScriptNames().map(toolbarSource).join("\n");
}
