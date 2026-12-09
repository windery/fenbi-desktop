// 截图脚本共用：仓库和工作目录在哪，Swift 小工具按需编译。
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(HERE, "../..");
// 工作目录：原始截图、本地配置、日志、成品候选图、评审页都在这里；.previews/ 被 git 忽略
export const WORK = path.join(ROOT, ".previews/readme-shots");

// ctl（查窗口、拉前台、读用户空闲时间）和 img（打码、裁剪、缩放、编码）编译到工作目录的 bin/；
// 源码比编译产物新就重编，第一次用时自动编
export function tool(name) {
  const src = path.join(HERE, name + ".swift");
  const bin = path.join(WORK, "bin", name);
  if (!fs.existsSync(bin) || fs.statSync(bin).mtimeMs < fs.statSync(src).mtimeMs) {
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    execFileSync("swiftc", ["-O", "-o", bin, src], { stdio: "inherit" });
  }
  return bin;
}
