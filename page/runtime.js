/* 粉笔刷题 wrapper —— 页面运行时：页面脚本包里几个脚本共用的那部分
 *
 * 排在页面脚本包（page/manifest.json）的最前面。后面的 init.js、highlight.js、question-actions.js 一开头拿走下面两个入口，
 * 只调它们的接口；原来各写一份、修一处其余几处不会跟着好的东西收在这里，改一处、测一处。
 * 只收至少两个脚本在用、规则真的一样的；只有一个脚本用的留在那个脚本里。
 *
 *   window.__fenbiSettings   功能设置：get() 当前这份，ready() 收到这个文档的第一次推送了没有，subscribe(fn) 订阅变化
 *   window.__fenbiRuntime    其余公用件（冻结的对象，页面脚本改不了里面的函数）：
 *     spa                    这个文档是不是 https://spa.fenbi.com（不带端口）：做题页、解析页都在这里，划词和题目快捷键只在这里生效
 *     practicePage(path)     做题页地址 → { practice, review }，不是做题页（或它的解析页）就是 null
 *     hint(kind, value)      往工具栏报一句固定的话（page_hint）
 *     style(name, css)       往页面插、改一条 <style data-fenbi-wrapper="name">
 *     pointer()              鼠标最后停在哪（只认用户真的移动的鼠标）：{ x, y }，不知道就是 null
 *     pointerTarget()        鼠标指着的元素，不知道就是 null
 *     onPointer(fn)          鼠标位置变了（真的移动、或忘掉）之后调 fn(pointer())
 *     onRouteChange(fn)      换页通知：地址变了以后在下一个任务里调 fn()（只在 spa.fenbi.com 上有）
 *
 * 边界照旧（AGENTS.md「包装层的边界」）：除了 style() 插的样式，不往页面插元素；不读题目数据、不调站点接口、不联网、不存东西。
 */
(function () {
  "use strict";

  /* ── 功能设置 ─────────────────────────────────────────────
   * 下面 current 的占位符由 Rust 换成启动时的设置（settings.rs，过了校验的 JSON）。之后 Rust 用 eval 推新值（settings.rs 的 apply_script）：
   * 每个文档提交时（PageLoadEvent::Started，三个平台都是新文档已经提交、页面资源还没加载完的时候）一次，
   * 加载完成时（Finished）再补一次，设置页面保存时一次。
   *
   * initialization_script 建 WebView 时就定死了：设置改过之后整页重载，新文档一开始拿到的还是启动时那份。
   * 所以 ready() 在收到这个文档的第一次推送之前是 false，划词和题目快捷键在那之前不处理输入、不读写标记；
   * 分栏样式先按启动时那份画，收到推送再改。提交时就推，页面上挂着一张迟迟不加载完的图片也不影响划词。
   * 推送如果早于这段脚本执行（平台先跑了 eval），值先放在 window.__fenbiLatestSettings，这里接过来。
   *
   * 粉笔页面没有任何读写设置的 IPC 权限：设置只从 Rust 这边单向推过来。 */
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

  window.__fenbiSettings = {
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

  /* ── spa.fenbi.com 和做题页地址 ──────────────────────────────
   * 做题页、解析页都在 https://spa.fenbi.com；协议和端口一起看，和 Rust 那边认练习的 marks.rs 的 practice_of 同一条线
   * （划词标记两条命令的权限也只给 https://spa.fenbi.com）。
   * 主机名在同一个文档里不会变（站点换页只改路径），所以算一次就够。 */
  var spa = location.hostname === "spa.fenbi.com" && location.protocol === "https:" && !location.port;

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

  /* ── 往工具栏报一句话 ─────────────────────────────────────
   * kind 只能是 toolbar.rs 的 PAGE_HINTS 里的几种，value 是一个小整数（颜色序号、清掉的处数），文案在 toolbar.js 的 HINTS。
   * 只是回应：没有 IPC、调用被拒或同步抛错都静默忽略，不影响操作本身，也不往控制台写（划词不记日志）。 */
  function hint(kind, value) {
    var ipc = window.__TAURI_INTERNALS__;
    if (!ipc || !ipc.invoke) return;
    try {
      Promise.resolve(ipc.invoke("page_hint", { kind: kind, value: value || 0 })).then(null, function () {});
    } catch (e) {}
  }

  /* ── 往页面插样式 ─────────────────────────────────────────
   * 每个名字一条 <style data-fenbi-wrapper="name">：第一次调用时插到 <head> 末尾（还没有 <head> 就插到根元素），
   * 之后只改它的内容，内容没变不重写。包装层往页面里加的东西除了这几条样式没有别的元素。 */
  var styles = {};
  function style(name, css) {
    try {
      var el = styles[name];
      if (!el) {
        el = styles[name] = document.createElement("style");
        el.setAttribute("data-fenbi-wrapper", name);
        (document.head || document.documentElement).appendChild(el);
      }
      if (el.textContent !== css) el.textContent = css;
    } catch (e) {}
  }

  /* ── 鼠标位置 ─────────────────────────────────────────────
   * 划词（悬停换色、清本题）和题目快捷键（题目定位选「鼠标」，ADR 0010）都看鼠标指着哪。
   * 只认用户真的移动的鼠标（isTrusted 的 mousemove）：页面脚本造的鼠标事件改不了按键作用在哪道题、哪处标记。
   * 鼠标离开这个 WebView（移到工具栏 WebView、窗口外：浏览器发 relatedTarget 为空的 mouseout）或窗口失焦时忘掉，
   * 按键不落到早已不指着的那道。忘掉不看 isTrusted：忘掉只会让按键不动，是安全的那一边。
   * 只在 spa.fenbi.com 上记（用它的两个脚本只在那里生效）。 */
  var pointer = null;
  var pointerListeners = [];
  function setPointer(next) {
    pointer = next;
    for (var i = 0; i < pointerListeners.length; i++) {
      try {
        pointerListeners[i](next);
      } catch (e) {}
    }
  }
  function pointerTarget() {
    return pointer && document.elementFromPoint ? document.elementFromPoint(pointer.x, pointer.y) : null;
  }
  if (spa) {
    var PASSIVE = { capture: true, passive: true };
    window.addEventListener(
      "mousemove",
      function (e) {
        if (e.isTrusted) setPointer({ x: e.clientX, y: e.clientY });
      },
      PASSIVE
    );
    window.addEventListener(
      "mouseout",
      function (e) {
        if (!e.relatedTarget) setPointer(null);
      },
      PASSIVE
    );
    window.addEventListener("blur", function () {
      setPointer(null);
    });
  }

  /* ── 换页通知 ─────────────────────────────────────────────
   * 粉笔是 SPA：换页只改地址（History API），不重载文档，pushState / replaceState 也不发事件。
   * 这里一处察觉地址变化，两件事用它：
   *   - 进出做题页时让工具栏重读（practice_page_changed，无参数，Rust 自己读页面地址）；整页导航由 on_page_load 通知，不归这里。
   *     在察觉的当下就发：站点调 pushState 的同一刻工具栏就开始重读。
   *   - onRouteChange(fn)：划词、题目快捷键订阅。地址变了以后在下一个任务里调 fn()，站点同一轮里接着做的渲染先跑完；
   *     同一个任务里连着改几次只调一次，调的时候地址可能已经又改回去了，订阅方按此刻的地址自己判断。
   *     订阅方处理用户的按键、点击时照样自己看一眼地址，通知只是不用等它们下一次定时检查。
   * 察觉的办法：站点调 pushState / replaceState 时当场看；浏览器前进后退（popstate）时等这次遍历提交后再看
   * （WebKit 分发 popstate 时原生 WKWebView.URL 还可能指向前一页，Rust 读到的会是旧地址）；
   * 不走 History API 的改动（例如 Navigation API）靠每 ROUTE_POLL_MS 比一次地址兜底。
   * 只在 spa.fenbi.com 上察觉（订阅它的两个脚本只在那里生效，做题页也只在那里）。 */
  var ROUTE_POLL_MS = 400;
  var routeListeners = [];
  var seenHref = location.href;
  var routeQueued = false;

  function doingQuestions() {
    var page = practicePage(location.pathname);
    return !!page && !page.review;
  }
  var wasPractice = doingQuestions();
  function practiceChanged() {
    var practice = doingQuestions();
    if (wasPractice === practice) return;
    wasPractice = practice;
    var ipc = window.__TAURI_INTERNALS__;
    if (ipc) ipc.invoke("practice_page_changed").catch(function (error) {
      console.error("工具栏页面状态更新失败", error);
    });
  }

  function notifyRoute() {
    routeQueued = false;
    for (var i = 0; i < routeListeners.length; i++) {
      try {
        routeListeners[i]();
      } catch (e) {}
    }
  }

  function lookRoute() {
    if (location.href === seenHref) return;
    seenHref = location.href;
    practiceChanged();
    if (routeQueued) return;
    routeQueued = true;
    setTimeout(notifyRoute, 0);
  }

  if (spa) {
    ["pushState", "replaceState"].forEach(function (method) {
      var original = history[method];
      history[method] = function () {
        var result = original.apply(this, arguments);
        lookRoute();
        return result;
      };
    });
    window.addEventListener("popstate", function () {
      setTimeout(lookRoute, 0);
    });
    setInterval(lookRoute, ROUTE_POLL_MS);
  }

  window.__fenbiRuntime = Object.freeze({
    spa: spa,
    practicePage: practicePage,
    hint: hint,
    style: style,
    pointer: function () {
      return pointer;
    },
    pointerTarget: pointerTarget,
    onPointer: function (fn) {
      pointerListeners.push(fn);
    },
    onRouteChange: function (fn) {
      routeListeners.push(fn);
    },
  });
})();
