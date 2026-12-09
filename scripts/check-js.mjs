// pnpm check 的 JS 语法检查：page/、shared/、toolbar/、scripts/ 下（含子目录）的每个 .js / .mjs 都过一遍 node --check。
// 按目录找文件，新加的脚本自动在内，不用回来登记。
import { readdirSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failed = false;
for (const dir of ["page", "shared", "toolbar", "scripts"]) {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true, recursive: true })) {
    if (!entry.isFile() || !/\.m?js$/.test(entry.name)) continue;
    const file = path.relative(root, path.join(entry.parentPath, entry.name));
    const result = spawnSync(process.execPath, ["--check", file], { cwd: root, stdio: "inherit" });
    if (result.status !== 0) failed = true;
  }
}
process.exit(failed ? 1 : 0);
