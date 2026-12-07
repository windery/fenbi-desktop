/* 粉笔刷题 wrapper —— 粉笔页面拿到的功能设置（划词标记、解析页分栏）
 *
 * 由 src-tauri/src/lib.rs 拼在 initialization_script 最前面；下面 current 的占位符由 Rust 换成
 * 启动时的设置（settings.rs，过了校验的 JSON）。之后 Rust 用 eval 推新值（settings.rs 的 apply_script）：
 * 每个文档提交时（PageLoadEvent::Started，三个平台都是新文档已经提交、页面资源还没加载完的时候）一次，
 * 加载完成时（Finished）再补一次，设置页面保存时一次。
 *
 * initialization_script 建 WebView 时就定死了：设置改过之后整页重载，新文档一开始拿到的还是启动时那份。
 * 所以 ready() 在收到这个文档的第一次推送之前是 false，划词脚本在那之前不处理输入、不读写标记；
 * 分栏样式先按启动时那份画，收到推送再改。提交时就推，页面上挂着一张迟迟不加载完的图片也不影响划词。
 * 推送如果早于这段脚本执行（平台先跑了 eval），值先放在 window.__fenbiLatestSettings，这里接过来。
 *
 * 粉笔页面没有任何读写设置的 IPC 权限：设置只从 Rust 这边单向推过来。
 * init.js（分栏）和 highlight.js（划词）在自己开头拿走 __fenbiSettings，订阅变化。
 */
(function () {
  "use strict";
  var current = __FENBI_SETTINGS__;
  var fresh = false;
  var listeners = [];
  if (window.__fenbiLatestSettings) {
    current = window.__fenbiLatestSettings;
    fresh = true;
  }
  try {
    delete window.__fenbiLatestSettings;
  } catch (e) {}
  /* 做题页：2026-11-28 在真实页面上核实过的两种地址（spa.fenbi.com），加上练习的解析页。
   *   /ti/exam/exercise/<id>   练习（从「练习历史 → 继续做题」进入）
   *   /ti/exam/solution/<id>   这份练习的解析页：交卷后站点 navigate(["exam/solution", key])，key 和练习页同一个
   *                            （2026-11-29 读站点脚本核实），所以算同一份练习「exercise:<id>」
   *   /ti/memorize/<id>        背题
   * 路径必须正好是一个 id（字母、数字、_、-，最长 64；允许结尾的 /，查询串不看）。/tiku 下的旧做题页没有核实，不写。
   * 这是 marks.rs 的 practice_of 同一条规则的页面侧副本（Rust 那边才是权威，按调用方地址认定练习），
   * tests/fixtures/practice-urls.json 锁住两边一致。存标记时「exercise:<id>」「memorize:<id>」分开。 */
  var PRACTICE_PATH = /^\/ti\/(exam\/exercise|exam\/solution|memorize)\/([A-Za-z0-9_-]{1,64})\/?$/;
  function practicePage(path) {
    var match = PRACTICE_PATH.exec(path);
    if (!match) return null;
    var review = match[1] === "exam/solution";
    return { practice: (match[1] === "memorize" ? "memorize:" : "exercise:") + match[2], review: review };
  }

  window.__fenbiSettings = {
    practicePage: practicePage,
    get: function () {
      return current;
    },
    ready: function () {
      return fresh;
    },
    subscribe: function (fn) {
      listeners.push(fn);
    },
  };
  window.__fenbiApplySettings = function (next) {
    current = next;
    fresh = true;
    for (var i = 0; i < listeners.length; i++) {
      try {
        listeners[i](next);
      } catch (e) {}
    }
  };

  // 整页导航由 on_page_load 通知。SPA 只在进出做题页时让工具栏重读，IPC 不带地址或练习 ID。
  if (location.hostname !== "spa.fenbi.com" || location.protocol !== "https:" || location.port) return;
  function doingQuestions() {
    var page = practicePage(location.pathname);
    return !!page && !page.review;
  }
  var wasPractice = doingQuestions();
  function routeChanged() {
    var practice = doingQuestions();
    if (wasPractice === practice) return;
    wasPractice = practice;
    var ipc = window.__TAURI_INTERNALS__;
    if (ipc) ipc.invoke("practice_page_changed").catch(function (error) {
      console.error("工具栏页面状态更新失败", error);
    });
  }
  // 粉笔通过 History API 切页。pushState / replaceState 不触发 popstate。
  ["pushState", "replaceState"].forEach(function (method) {
    var original = history[method];
    history[method] = function () {
      var result = original.apply(this, arguments);
      routeChanged();
      return result;
    };
  });
  // WebKit 分发 popstate 时原生 WKWebView.URL 还可能指向前一页；等这次遍历提交后再通知 Rust。
  window.addEventListener("popstate", function () { setTimeout(routeChanged, 0); });
})();
