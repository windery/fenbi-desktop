// README 和发版说明截图的真窗口驱动（只支持 macOS）：启动开发版，按场景换好设置和标记，等页面就绪后截图。
//
// 用法：node scripts/readme-shots/run.mjs <模式> <场景…>
//   dry   后台试跑：只收探针报回的就绪状态和元素位置，不截图（dump 场景还收第一道题的文字）
//   bg    后台截图：不拉前台、不动鼠标，直接按窗口截。开发版窗口没被别的窗口整个挡住时页面照常重画，
//         只是窗口左上角红黄绿圆点是灰的
//   real  真截图：等用户停手 20 秒，把开发版拉到前台截一张，马上把前台还回去，圆点是彩色的
// 场景：
//   catalog   题库目录页（README 主图）
//   solution  解析页，开分栏，带标记（出划词标记图）
//   nomarks   解析页，开分栏，不带标记（出分栏图）
//   dump      解析页，把第一道题的文字写进 question-text.txt，换题时用来挑标记的偏移
//
// 跑之前：开发版已编译（node scripts/build-ui.mjs && cargo build --manifest-path src-tauri/Cargo.toml），
// 开发版里登录着粉笔，没有别的开发版开着（两个开发版共用 dev/ 下的数据文件）。
//
// 解析页场景要本地配置 .previews/readme-shots/local.json（不进 git：解析页是负责人账号里的一次练习）：
//   { "solutionUrl": "https://spa.fenbi.com/ti/exam/solution/<练习 id>?routecs=…&examcatid=…",
//     "marks": [[题号, 起, 止, 颜色下标], …] }
//   solutionUrl 要带原地址的查询串，不带的话粉笔不加载题目。marks 的偏移和 page/highlight.js 的算法一样，
//   是题内文字节点拼起来的字符偏移，照 dump 场景读出的文字挑；颜色下标 0–2 对应设置里的三种标记色。
//
// 输出都在 .previews/readme-shots/：raw/<场景>.png 是原始截图（没打码，只留本机），logs/ 是应用日志和每次的结果。
// 跑的时候临时改两处数据文件和一个脚本，跑完原样写回并比对：
//   dev/feature-settings.json、dev/practice-marks.json 换成场景要的设置和标记（toolbar-state、.window-state.json 也备份还原）；
//   page/init-debug.js 末尾追加 probe.js（debug 构建直接读源文件，不用重编译）。
import http from "node:http";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ROOT, HERE, WORK, tool } from "./common.mjs";

const fail = (m) => { console.error(m); process.exit(1); };
const BIN = path.join(ROOT, "src-tauri/target/debug/fenbi-desktop");
const DEBUG_JS = path.join(ROOT, "page/init-debug.js");
const BASE = path.join(os.homedir(), "Library/Application Support/com.fenbi.wrapper");
const SETTINGS = BASE + "/dev/feature-settings.json";
const MARKS = BASE + "/dev/practice-marks.json";
const BACKUP = [SETTINGS, MARKS, BASE + "/dev/toolbar-state", BASE + "/.window-state.json"];
const RAW = path.join(WORK, "raw");
const LOGS = path.join(WORK, "logs");
const LOCAL = path.join(WORK, "local.json");

// solution：开解析页（否则开目录页）；split：分栏开或关（不写就照现有设置）；marks：写入 local.json 的标记；
// scroll：就绪后把第一道题滚到吸顶栏下面；dumpText：报回第一道题的文字
const SCENES = {
  catalog: {},
  solution: { solution: true, split: true, marks: true, scroll: true },
  nomarks: { solution: true, split: true, scroll: true },
  dump: { solution: true, dumpText: true, scroll: true },
};
const MODE = process.argv[2];
const WANT = process.argv.slice(3);
if (!["dry", "bg", "real"].includes(MODE) || !WANT.length || WANT.some((n) => !SCENES[n])) {
  fail(`用法：node scripts/readme-shots/run.mjs dry|bg|real <场景…>（场景：${Object.keys(SCENES).join("、")}）`);
}

// 开跑前把能查的都查完，查不过就不碰任何文件
let SOLUTION = null, EXERCISE = null, MARK_LIST = [];
if (WANT.some((n) => SCENES[n].solution)) {
  if (!fs.existsSync(LOCAL)) fail(`解析页场景要先写 ${path.relative(ROOT, LOCAL)}，格式见 run.mjs 开头的注释`);
  const local = JSON.parse(fs.readFileSync(LOCAL, "utf8"));
  SOLUTION = local.solutionUrl;
  MARK_LIST = local.marks || [];
  // 练习键和 marks.rs 的认法一样：解析页地址里的 id 就是练习的 id
  const id = String(SOLUTION || "").match(/^https:\/\/spa\.fenbi\.com\/ti\/exam\/solution\/([^/?#]+)\?/)?.[1];
  if (!id) fail("local.json 的 solutionUrl 要是带查询串的解析页地址：https://spa.fenbi.com/ti/exam/solution/<练习 id>?…");
  EXERCISE = "exercise:" + id;
}
if (!fs.existsSync(BIN)) fail("没找到开发版，先跑 node scripts/build-ui.mjs && cargo build --manifest-path src-tauri/Cargo.toml");
if (spawnSync("pgrep", ["-f", BIN]).status === 0) fail("已有开发版开着，先关掉（两个开发版共用 dev/ 下的数据文件）");
if (!fs.existsSync(SETTINGS)) fail("没有 dev/feature-settings.json：先在开发版的设置页面里改一次设置，让它存下来");

const CTL = tool("ctl");
const DEADLINE = Date.now() + 15 * 60 * 1000; // 等不到用户停手，15 分钟后放弃
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ctl = (...a) => execFileSync(CTL, a.map(String)).toString().trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// 本地日志口：探针每 0.5 秒报一条 SHOT（就绪状态和元素位置），dump 场景另报 TEXT 分段
let shot = null, shotAt = 0;
const text = new Map();
let textLen = -1;
const seen = { n: 0, other: [] };
// 探针一条消息可能有十几 KB，放宽请求头上限（Node 默认 16 KB，超了直接回 431、不进处理函数）
const server = http.createServer({ maxHeaderSize: 4 * 1024 * 1024 }, (req, res) => {
  const m = new URLSearchParams(req.url.split("?")[1] || "").get("m") || "";
  seen.n++;
  if (!m.startsWith("SHOT ") && !m.startsWith("TEXT") && seen.other.length < 40) seen.other.push(m.slice(0, 160));
  if (m.startsWith("SHOT ")) { try { shot = JSON.parse(m.slice(5)); shotAt = Date.now(); } catch {} }
  else if (m.startsWith("TEXT ")) { const sp = m.indexOf(" ", 5); text.set(Number(m.slice(5, sp)), m.slice(sp + 1)); }
  else if (m.startsWith("TEXTEND ")) textLen = Number(m.slice(8));
  res.writeHead(204); res.end();
});
await new Promise((r) => server.listen(8799, "127.0.0.1", r));

const saved = new Map(BACKUP.map((f) => [f, fs.existsSync(f) ? fs.readFileSync(f) : null]));
const base = JSON.parse(saved.get(SETTINGS).toString());
const debugOrig = fs.readFileSync(DEBUG_JS, "utf8");
const probe = fs.readFileSync(path.join(HERE, "probe.js"), "utf8");
const origMouse = ctl("pos").split(" ").map(Number);
log("原前台:", ctl("name", ctl("frontpid")), "鼠标:", origMouse.join(","));

// 还前台：还给拉开发版之前那一刻的前台应用。用户中途会换应用，不能还给脚本开头记下的那个
let backName = "", backPid = -1;
function rememberFront() {
  try { backPid = Number(ctl("frontpid")); backName = ctl("name", backPid); } catch {}
}
function giveBack() {
  try { execFileSync("osascript", ["-e", `tell application "${backName}" to activate`]); }
  catch { try { ctl("front", backPid); } catch {} }
}
async function waitIdle(sec) {
  let said = false;
  while (Date.now() < DEADLINE) {
    if (Number(ctl("idle")) >= sec) return true;
    if (!said) { log(`等用户停手 ${sec} 秒……`); said = true; }
    await sleep(1000);
  }
  return false;
}
async function waitShot(ok, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (shot && shotAt > t0 && ok(shot)) return shot; await sleep(200); }
  return null;
}
const hlCount = (s) => (s.hl || []).reduce((a, b) => a + Math.max(b, 0), 0);
const readyFor = (name) => (s) => {
  const sc = SCENES[name];
  if (!sc.solution) return s.kind === "catalog" && s.history && s.history.length && s.imgsDone && s.quiet > 2500;
  // 解析页一直有零星的 DOM 变化（quiet 到不了 2.5 秒），改看加载了多久、滚没滚完
  if (sc.dumpText) return s.kind === "solution" && s.result && s.age > 6000;
  return s.kind === "solution" && s.result && s.imgsDone && s.age > 7000 && (!sc.scroll || s.scrolled) && (!sc.marks || !MARK_LIST.length || hlCount(s) > 0);
};

const results = [];
let app = null, guard = null;
try {
  fs.mkdirSync(LOGS, { recursive: true });
  if (MODE !== "dry") fs.mkdirSync(RAW, { recursive: true });
  for (const name of WANT) {
    const sc = SCENES[name];
    const s = structuredClone(base);
    if (sc.split !== undefined) s.split.enabled = sc.split;
    fs.writeFileSync(SETTINGS, JSON.stringify(s, null, 2));
    fs.writeFileSync(MARKS, sc.marks && MARK_LIST.length ? JSON.stringify({ [EXERCISE]: { updated: Date.now(), marks: MARK_LIST } }) : "{}");
    fs.writeFileSync(DEBUG_JS, debugOrig + "\n" + probe.replaceAll("__DUMP_TEXT__", sc.dumpText ? "true" : "false").replaceAll("__SCROLL__", sc.scroll ? "true" : "false"));
    // 开发版建窗时会抢前台：等用户停手再启动，抢到就马上还回去
    if (!(await waitIdle(20))) throw new Error("15 分钟内没等到用户停手");
    shot = null;
    rememberFront();
    log(`[${name}] 启动前的前台: ${backName}`);
    const env = { ...process.env, FENBI_DEBUG: "1" };
    if (sc.solution) env.FENBI_ENTRY_URL = SOLUTION; else delete env.FENBI_ENTRY_URL;
    app = spawn(BIN, [], { env, stdio: ["ignore", fs.openSync(path.join(LOGS, `app-${name}.log`), "w"), "inherit"] });
    log(`[${name}] 启动 pid ${app.pid}`);
    guard = setInterval(() => { try { if (Number(ctl("frontpid")) === app.pid) giveBack(); } catch {} }, 120);
    const ready = await waitShot(readyFor(name), 60000);
    if (!ready) { log(`[${name}] 60 秒内没等到页面就绪，最后一次探针:`, JSON.stringify(shot)); results.push({ name, error: "页面没就绪", probe: shot }); }
    else if (MODE === "dry") {
      if (sc.dumpText) { const t0 = Date.now(); while (textLen < 0 && Date.now() - t0 < 15000) await sleep(200); }
      log(`[${name}] 就绪，探针:`, JSON.stringify(shot).slice(0, 400));
      results.push({ name, probe: shot });
    } else if (MODE === "bg") {
      await sleep(1000);
      const [wid] = ctl("win", app.pid).split(" ").map(Number);
      const file = `${name}.png`;
      const probeAt = shot;
      execFileSync("/usr/sbin/screencapture", ["-x", "-o", "-l", String(wid), path.join(RAW, file)]);
      log(`[${name}] → raw/${file}（后台截），探针 vis=${probeAt.vis} sy=${probeAt.sy} 标记=${JSON.stringify(probeAt.hl)}`);
      results.push({ name, file, probe: probeAt });
    } else {
      // 真截图：再等一次停手，把鼠标挪到标题栏中间（不悬停任何按钮），拉前台，截完马上还回去
      if (!(await waitIdle(20))) throw new Error("15 分钟内没等到用户停手");
      const [wid, bx, by, bw] = ctl("win", app.pid).split(" ").map(Number);
      clearInterval(guard); guard = null;
      rememberFront();
      log(`[${name}] 拉前台前的前台: ${backName}`);
      const t0 = Date.now();
      ctl("move", Math.round(bx + bw / 2), by + 8);
      let fp = Number(ctl("front", app.pid));
      if (fp !== app.pid) {
        // NSRunningApplication.activate 被系统拒了：改用 System Events 只设前台（不点击、不按键）
        try { execFileSync("osascript", ["-e", `tell application "System Events" to set frontmost of (first process whose unix id is ${app.pid}) to true`]); } catch (e) { log("System Events 设前台失败:", String(e.message).split("\n")[0]); }
        await sleep(500);
        fp = Number(ctl("frontpid"));
      }
      if (fp !== app.pid) log(`[${name}] 没拉到前台（前台 pid ${fp}）`);
      await sleep(1500);
      const vis = await waitShot((x) => x.vis === "visible" && readyFor(name)(x), 4000);
      await sleep(400);
      const file = `${name}.png`;
      execFileSync("/usr/sbin/screencapture", ["-x", "-o", "-l", String(wid), path.join(RAW, file)]);
      const probeAt = shot;
      const frontOk = Number(ctl("frontpid")) === app.pid;
      giveBack();
      ctl("move", origMouse[0], origMouse[1]);
      log(`[${name}] → raw/${file}，前台 ${((Date.now() - t0) / 1000).toFixed(1)} 秒，截图时在前台: ${frontOk}，探针可见: ${!!vis}`);
      results.push({ name, file, frontOk, visible: !!vis, win: [bx, by, bw], probe: probeAt });
    }
    clearInterval(guard); guard = null;
    app.kill("SIGTERM"); await new Promise((r) => app.once("exit", r)); app = null; await sleep(800);
  }
} catch (e) {
  log("中止:", e.message);
} finally {
  clearInterval(guard);
  if (app) { app.kill("SIGTERM"); await new Promise((r) => app.once("exit", r)); }
  await sleep(500);
  // 写回跑之前的原文（不用 git checkout：那会丢掉 init-debug.js 里没提交的改动）
  fs.writeFileSync(DEBUG_JS, debugOrig);
  for (const [f, buf] of saved) { if (buf) fs.writeFileSync(f, buf); else fs.rmSync(f, { force: true }); }
  const same = [...saved].every(([f, buf]) => (buf ? fs.existsSync(f) && fs.readFileSync(f).equals(buf) : !fs.existsSync(f)));
  log("数据文件已还原，比对一致:", same, "；init-debug.js 已还原:", fs.readFileSync(DEBUG_JS, "utf8") === debugOrig);
  if (textLen >= 0) fs.writeFileSync(path.join(WORK, "question-text.txt"), [...text.keys()].sort((a, b) => a - b).map((k) => text.get(k)).join(""));
  log("收到消息", seen.n, "条；其他消息:", JSON.stringify(seen.other));
  fs.writeFileSync(path.join(LOGS, `results-${MODE}-${WANT.join("-")}.json`), JSON.stringify(results, null, 1));
  try { log("前台现在是:", ctl("name", ctl("frontpid")), "鼠标:", ctl("pos")); } catch {}
  server.close();
}
