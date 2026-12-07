import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { toolbarScriptNames, toolbarSource } from "./page-bundle.mjs";
const dist = new URL("../dist/", import.meta.url);
// 先清空 dist，免得上次构建的残留文件被带进安装包。
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
// 跳过以 . 开头的文件和目录：toolbar/ 里会有 skill 留下的东西（如 hallmark 的截图目录 .hallmark/），它们不属于应用。
cpSync(new URL("../toolbar/", import.meta.url), dist, {
  recursive: true,
  filter: (src) => !basename(src).startsWith("."),
});
// index.html 里引用、toolbar/ 里没有的脚本是两个页面共用的（shared/），写进 dist 时填好快捷键表。
for (const name of toolbarScriptNames()) {
  if (!existsSync(new URL(`../toolbar/${name}`, import.meta.url))) writeFileSync(new URL(name, dist), toolbarSource(name));
}
// 设置页面卡片上的应用图标：只有 src-tauri/icons/ 这一处来源，构建时复制一份。
cpSync(new URL("../src-tauri/icons/128x128.png", import.meta.url), new URL("app-icon.png", dist));
