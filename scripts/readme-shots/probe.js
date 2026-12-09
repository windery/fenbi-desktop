
/* ── 截图用的临时探针：run.mjs 跑的时候追加到 page/init-debug.js 末尾，跑完还原；不进任何构建 ──
 * 每 0.5 秒把就绪状态和要打码的元素位置报到 127.0.0.1:8799。只报位置、类名和固定标签，不报账号文字。
 * __DUMP_TEXT__ 为 true 时，额外报第一道题的文字（只在试跑里挑标记偏移用，偏移的算法和 highlight.js 一样）。 */
(function () {
  var DUMP_TEXT = __DUMP_TEXT__;
  /* __SCROLL__ 为 true 时，解析页就绪后把第一道题滚到视口顶上（只滚一次） */
  var SCROLL = __SCROLL__;
  var start = Date.now(), scrolled = false;
  function send(m) {
    try { new Image().src = "http://127.0.0.1:8799/log?m=" + encodeURIComponent(m); } catch (e) {}
  }
  function rc(r) { return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; }
  function rect(el) { return el ? rc(el.getBoundingClientRect()) : null; }
  function cls(el) {
    var c = typeof el.className === "string" ? el.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
    return el.tagName.toLowerCase() + (c ? "." + c : "");
  }
  var lastMutation = Date.now();
  /* 注入时（document start）documentElement 可能还是 null：等它出现再挂观察器 */
  var observing = false;
  function observe() {
    if (observing || !document.documentElement) return;
    observing = true;
    new MutationObserver(function () { lastMutation = Date.now(); }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  }

  function textNodes(root) {
    var w = document.createTreeWalker(root, 4), out = [];
    for (var n = w.nextNode(); n; n = w.nextNode()) out.push(n);
    return out;
  }
  /* 文字等于（或以它开头的）label 的文字节点：自己的矩形 + 往上 6 层祖先的类名和矩形 */
  function label(name, exact) {
    return textNodes(document.body).filter(function (n) {
      var t = n.data.trim();
      return exact ? t === name : t.indexOf(name) === 0;
    }).slice(0, 4).map(function (n) {
      var range = document.createRange();
      range.selectNodeContents(n);
      var chain = [];
      for (var el = n.parentElement, i = 0; i < 7 && el; i++, el = el.parentElement) chain.push([cls(el), rect(el)]);
      return { t: rc(range.getBoundingClientRect()), len: n.data.trim().length, chain: chain };
    });
  }
  function kids(el) {
    return el ? Array.prototype.map.call(el.children, function (k) { return [cls(k), rect(k)]; }) : null;
  }
  function imgs() {
    return Array.prototype.filter.call(document.images, function (im) {
      var r = im.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0;
    }).map(function (im) {
      return [cls(im), rect(im), im.complete, (im.src.match(/^https?:\/\/[^/]+/) || [""])[0]];
    });
  }
  var dumped = false;
  send("HELLO " + location.host + location.pathname);
  setInterval(function () {
    observe();
    if (!document.body) return;
    try { tick(); } catch (e) { send("ERR " + e.message); }
  }, 500);
  function tick() {
    var s = {
      host: location.host, path: location.pathname, vis: document.visibilityState,
      iw: innerWidth, ih: innerHeight, sy: Math.round(scrollY), quiet: Date.now() - lastMutation, age: Date.now() - start,
      imgsDone: Array.prototype.every.call(document.images, function (im) { return im.complete; }),
    };
    if (/catalog/.test(location.pathname)) {
      s.kind = "catalog";
      s.exam = label("事考笔试", false);
      var examEl = s.exam.length ? textNodes(document.body).filter(function (n) { return n.data.trim().indexOf("事考笔试") === 0; })[0].parentElement : null;
      s.examKids = kids(examEl);
      s.examParentKids = kids(examEl && examEl.parentElement);
      s.history = label("练习历史", true);
      s.rows = ["预测分", "错题", "笔记", "收藏"].map(function (n) { return [n, label(n, true)]; });
      s.imgs = imgs();
    }
    if (/\/ti\/exam\/solution\//.test(location.pathname)) {
      s.kind = "solution";
      var first = document.querySelector("app-ti");
      if (SCROLL && !scrolled && first && document.querySelector("app-result-common") && s.age > 5000) {
        scrolled = true;
        first.scrollIntoView({ block: "start" });
        /* 页面顶上有一条吸顶的标题栏（约 60px），往回滚一点，让题号「1. 单选题」露在它下面 */
        window.scrollBy(0, -80);
      }
      s.scrolled = scrolled;
      s.ti = Array.prototype.map.call(document.querySelectorAll("app-ti"), rect);
      s.qc = rect(document.querySelector("app-question-choice"));
      s.overall = rect(document.querySelector("app-solution-overall"));
      s.result = rect(document.querySelector("app-result-common"));
      s.resultKids = kids(document.querySelector("app-result-common"));
      s.discuss = label("题目讨论", false);
      s.imgs = imgs();
      s.hl = ["fenbi-mark-1", "fenbi-mark-2", "fenbi-mark-3"].map(function (n) {
        var h = CSS.highlights && CSS.highlights.get(n);
        return h ? h.size : -1;
      });
      /* 每处标记的矩形（核对画在哪） */
      s.hlRects = [];
      ["fenbi-mark-1", "fenbi-mark-2", "fenbi-mark-3"].forEach(function (n, c) {
        var h = CSS.highlights && CSS.highlights.get(n);
        if (h) h.forEach(function (r) { s.hlRects.push([c, rc(r.getBoundingClientRect())]); });
      });
      if (DUMP_TEXT && !dumped && document.querySelector("app-ti app-solution-choice") && s.age > 5000) {
        dumped = true;
        var nodes = textNodes(document.querySelector("app-ti"));
        var all = nodes.map(function (n) { return n.data; }).join("");
        for (var i = 0; i < all.length && i < 6000; i += 400) send("TEXT " + i + " " + all.slice(i, i + 400));
        send("TEXTEND " + all.length);
      }
    }
    send("SHOT " + JSON.stringify(s));
  }
})();
