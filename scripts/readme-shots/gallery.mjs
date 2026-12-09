// 生成截图评审页：每张候选图一张卡片（图、要表达什么、打了哪些码、反馈框）；几种做法要挑时同一组里并排放、标出推荐；
// 页面底部一键复制全部反馈，贴回会话。
//
// 用法：node scripts/readme-shots/gallery.mjs
//   读 .previews/readme-shots/cards.json，写 .previews/readme-shots/index.html；
//   用内置浏览器经 .claude/launch.json 的 previews 打开 http://localhost:8791/readme-shots/
// cards.json：
//   { "title": 页面标题, "lead": 页首说明（HTML，可省）,
//     "groups": [{ "title": 组标题, "note": 组说明（HTML，可省）,
//                  "cards": [{ "id": 短名, "title": 卡片标题, "file": 图片路径（相对工作目录，例 final/catalog.jpg）,
//                              "says": 要表达什么, "blur": 打了哪些码, "recommend": 是否推荐（可省） }] }] }
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { WORK } from "./common.mjs";

const CARDS = path.join(WORK, "cards.json");
if (!fs.existsSync(CARDS)) { console.error("先写 .previews/readme-shots/cards.json，格式见 gallery.mjs 开头的注释"); process.exit(1); }
const page = JSON.parse(fs.readFileSync(CARDS, "utf8"));
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// 每张图的宽高和体积，写在卡片上（README 里图的体积影响首页加载）
function meta(file) {
  const f = path.join(WORK, file);
  if (!fs.existsSync(f)) return "缺图";
  const r = execFileSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", f]).toString();
  return `${r.match(/pixelWidth: (\d+)/)[1]}×${r.match(/pixelHeight: (\d+)/)[1]} · ${Math.round(fs.statSync(f).size / 1024)} KB`;
}

function card(c) {
  return `<article class="card${c.recommend ? " rec" : ""}" id="${esc(c.id)}">
<header><h3>${esc(c.title)}</h3>${c.recommend ? '<span class="badge">推荐</span>' : ""}<span class="id">${esc(c.id)}</span></header>
<a href="${esc(c.file)}" target="_blank" title="看原图"><img src="${esc(c.file)}" alt="${esc(c.title)}" loading="lazy"></a>
<p class="meta"><code>${esc(path.basename(c.file))}</code> · ${meta(c.file)}</p>
<dl><dt>要表达什么</dt><dd>${esc(c.says)}</dd><dt>打了哪些码</dt><dd>${esc(c.blur)}</dd></dl>
<textarea data-id="${esc(c.id)}" data-title="${esc(c.title)}" placeholder="哪里不对、想怎么改（没意见就空着）"></textarea></article>`;
}
const group = (g) => `<section><h2>${esc(g.title)}</h2>${g.note ? `<div class="note">${g.note}</div>` : ""}
<div class="${g.cards.length > 1 ? "pair" : "single"}">${g.cards.map(card).join("\n")}</div></section>`;

const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(page.title)}</title>
<style>
:root{color-scheme:light;--fg:#1f2430;--muted:#5e6d8c;--line:#e3e7f0;--bg:#f6f7fb;--accent:#3a6df0;--rec:#2f9e44}
*{box-sizing:border-box}body{margin:0;font:14px/1.6 -apple-system,"PingFang SC",sans-serif;color:var(--fg);background:var(--bg)}
main{max-width:1320px;margin:0 auto;padding:32px 16px 120px}h1{font-size:22px;margin:0 0 6px}
.lead{color:var(--muted);margin:0 0 8px;max-width:80ch}.lead b{color:var(--fg)}
h2{font-size:17px;margin:40px 0 10px}.note{background:#fff;border:1px solid var(--line);border-left:4px solid var(--accent);border-radius:8px;padding:10px 14px;margin:0 0 14px;max-width:96ch}
.note p{margin:4px 0}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:16px}.single{max-width:1000px}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:14px;display:flex;flex-direction:column;gap:8px}
.card.rec{border-color:var(--rec);box-shadow:0 0 0 1px var(--rec)}
.card header{display:flex;align-items:baseline;gap:8px}.card h3{font-size:15px;margin:0}
.badge{background:var(--rec);color:#fff;font-size:12px;padding:0 8px;border-radius:10px;line-height:20px}
.id{margin-left:auto;color:var(--muted);font:12px ui-monospace,monospace}
.card img{width:100%;border:1px solid var(--line);border-radius:6px;display:block;background:#fff}
.meta{margin:0;color:var(--muted);font-size:12px}dl{margin:0;display:grid;grid-template-columns:6.5em 1fr;gap:2px 8px}dt{color:var(--muted)}dd{margin:0}
textarea{width:100%;min-height:56px;resize:vertical;font:inherit;padding:8px;border:1px solid var(--line);border-radius:6px}
textarea:focus{outline:2px solid var(--accent);outline-offset:-1px}
.bar{position:fixed;left:0;right:0;bottom:0;background:#fff;border-top:1px solid var(--line);padding:12px 16px;display:flex;gap:12px;align-items:center;justify-content:center}
button{font:inherit;padding:8px 18px;border:0;border-radius:6px;background:var(--accent);color:#fff;cursor:pointer}
#state{color:var(--muted)}pre{white-space:pre-wrap;background:#fff;border:1px solid var(--line);border-radius:6px;padding:10px}
</style></head><body><main>
<h1>${esc(page.title)}</h1>
${page.lead ? `<div class="lead">${page.lead}</div>` : ""}
<p class="lead">点图看原图。有意见写在图下面的框里，最后点底部按钮一次复制，贴回会话。</p>
${page.groups.map(group).join("\n")}
</main><div class="bar"><button id="copy">复制全部反馈</button><span id="state">还没写反馈</span></div>
<script>
const areas=[...document.querySelectorAll("textarea")],state=document.getElementById("state"),title=${JSON.stringify(page.title)};
const count=()=>areas.filter(a=>a.value.trim()).length;
areas.forEach(a=>a.addEventListener("input",()=>{const n=count();state.textContent=n?"写了 "+n+" 条":"还没写反馈";}));
document.getElementById("copy").addEventListener("click",async()=>{
  const lines=areas.filter(a=>a.value.trim()).map(a=>"【"+a.dataset.id+" "+a.dataset.title+"】"+a.value.trim());
  const text=lines.length?title+" 反馈：\\n"+lines.join("\\n"):title+"：都没问题";
  try{await navigator.clipboard.writeText(text);state.textContent="已复制 "+lines.length+" 条，贴回会话就行";}
  catch{state.textContent="复制失败，请手动选中下面的文字";const p=document.createElement("pre");p.textContent=text;document.querySelector("main").append(p);}
});
</script></body></html>`;
fs.writeFileSync(path.join(WORK, "index.html"), html);
console.log("写好评审页：", page.groups.reduce((n, g) => n + g.cards.length, 0), "张卡片 → http://localhost:8791/readme-shots/");
