// 把原始截图做成 README 用的成品图：打码、裁剪、缩放、压缩。
//
// 用法：node scripts/readme-shots/make.mjs [--apply]
//   成品写到 .previews/readme-shots/final/；负责人在评审页看过以后，加 --apply 再复制进 docs/images/。
//   raw/ 里有哪几张原始截图就出哪几张：
//     catalog.png  → catalog.jpg    主图，账号相关的四块打码
//     solution.png → highlight.png  划词标记图：带标记的解析页，裁题干和选项
//     nomarks.png  → split.png      分栏图：用不带标记的解析页，免得注意力被标记吸走
//
// 下面的框是照 run.mjs dry 时探针报回的元素位置（CSS px，在 logs/results-dry-*.json 里）量的，绑定三样东西：
// 截图时的窗口大小（3456×2020 像素，即 1728×1010 点，粉笔页面视口高 942）、粉笔页面的版面、local.json 里那道题。
// 三样里任何一样变了，都要重新 dry 一遍，照新位置改这里的数。
// 截图是 2 倍像素；粉笔页面在窗口里靠下对齐：图上 y = 2 × (窗口高 − 视口高 + CSS y)，x = 2 × CSS x（视口和窗口一样宽）。
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ROOT, WORK, tool } from "./common.mjs";

const APPLY = process.argv.includes("--apply");
const RAW = path.join(WORK, "raw");
const FINAL = path.join(WORK, "final");
const SHOT_W = 3456, SHOT_H = 2020;
const WIN_H = 1010, VIEW_H = 942, TOP = WIN_H - VIEW_H;
// CSS 矩形 → 图上像素矩形
const px = ([x, y, w, h]) => [2 * x, 2 * (TOP + y), 2 * w, 2 * h];

// 主图打码：头像、「事考笔试」后面的分类名、练习历史列表、预测分 / 错题 / 笔记 / 收藏右边的数字
const catalogBlur = [
  [1408, 2, 56, 56],    // 头像 img.head [1418,12,36,36]，四周各放 10
  [356, 88, 98, 40],    // 分类名 p.current-exam-subtitle [363,98,64,21] 加后面的下拉箭头 [431,98,20,20]
  [1069, 252, 382, 340], // 练习历史列表：卡片 [1065,190,390,406] 去掉标题行 [..,190,..,58]，留在卡片边里面
  [1200, 623, 250, 158], // 四行数字：行 [1065,621,390,40]×4，标签到 1157 为止
].map(px);

// 解析页（第一题滚到吸顶栏下面，sy=390）
const hlCrop = [2 * 135, 2 * (TOP + 120), 2 * 1012, 2 * 302]; // 题干 + 选项（白色题卡里面）
const splitCropH = 2 * (TOP + 586); // 「题目讨论」标题在 603：从它上面一点截断，整块讨论（别人的头像、昵称、评论）不进图

// palette：再压成 256 色 PNG（界面截图颜色少，放大看和原图分不出来，体积减一半多）
const SPECS = [
  { raw: "catalog.png", out: "catalog.jpg", format: "jpeg", quality: 0.85, ops: [{ blur: catalogBlur, sigma: 26 }, { width: 1728 }] },
  { raw: "solution.png", out: "highlight.png", palette: true, ops: [{ crop: hlCrop }, { width: 1400 }] },
  { raw: "nomarks.png", out: "split.png", palette: true, ops: [{ crop: [0, 0, SHOT_W, splitCropH] }, { width: 1600 }] },
];

const todo = SPECS.filter((s) => fs.existsSync(path.join(RAW, s.raw)));
if (!todo.length) { console.error("raw/ 里没有原始截图，先跑 run.mjs bg 或 real"); process.exit(1); }
for (const s of SPECS) if (!todo.includes(s)) console.log(`跳过 ${s.out}：没有 raw/${s.raw}`);
for (const s of todo) {
  const info = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", path.join(RAW, s.raw)]).toString();
  const w = Number(info.match(/pixelWidth: (\d+)/)[1]), h = Number(info.match(/pixelHeight: (\d+)/)[1]);
  if (w !== SHOT_W || h !== SHOT_H) {
    console.error(`raw/${s.raw} 是 ${w}×${h}，不是 ${SHOT_W}×${SHOT_H}：本文件的框是在那个窗口大小下量的，要照新截图重量`);
    process.exit(1);
  }
}

fs.mkdirSync(FINAL, { recursive: true });
const specFile = path.join(WORK, "spec.json");
fs.writeFileSync(specFile, JSON.stringify(todo.map((s) => ({ in: path.join(RAW, s.raw), out: path.join(FINAL, s.out), format: s.format, quality: s.quality, ops: s.ops })), null, 1));
console.log(execFileSync(tool("img"), [specFile]).toString().trim());
for (const s of todo.filter((x) => x.palette)) {
  const f = path.join(FINAL, s.out), tmp = path.join(WORK, "palette-" + s.out);
  execFileSync("ffmpeg", ["-v", "error", "-y", "-threads", "2", "-i", f, "-vf", "split[a][b];[a]palettegen=max_colors=256:stats_mode=full[p];[b][p]paletteuse=dither=none", tmp]);
  fs.renameSync(tmp, f);
}

if (APPLY) {
  for (const s of todo) fs.copyFileSync(path.join(FINAL, s.out), path.join(ROOT, "docs/images", s.out));
  console.log("已复制进 docs/images/：" + todo.map((s) => s.out).join("、"));
} else {
  console.log("成品在 .previews/readme-shots/final/；看过以后加 --apply 复制进 docs/images/");
}
