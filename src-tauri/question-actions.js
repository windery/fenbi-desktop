/* 粉笔刷题 wrapper —— 题目快捷键、Esc 关弹层、解析默认展开 / 折叠
 *
 * 由 src-tauri/src/lib.rs 拼进 initialization_script（排在 shortcuts.js、init.js、highlight.js 后面），每个粉笔页面都带，
 * 只在 spa.fenbi.com 上生效。这三件事都是「替用户点一下粉笔页面上**已有**的按钮」，这是 WP-84 用户授权的新例外，
 * 理由和范围见 docs/adr/0005：
 *   - 只点站点自己画出来的按钮（收藏、草稿、标记、解析的折叠箭头、答题卡、弹层的关闭 / 退出），不往页面插元素；
 *     加进页面的只有一条样式（题号滚过去不被顶栏挡住的 scroll-margin、当前题标识）和当前题身上的一个
 *     data-fenbi-current 属性（当前题标识靠它画，WP-165 / WP-179 用户点名要的提示）。
 *   - 只在用户按了快捷键时点；唯一的例外是「答案展开方式」：用户在设置里选了全部展开 / 全部折叠，
 *     进解析页、出现新题时每道题按状态最多点一次它的折叠箭头，用户自己点过的那道（试卷类连同跟着变的整组）不再动；选「跟随粉笔」时完全不碰。
 *   - 不读题目数据（只看按钮在不在、折叠箭头的 class），不调站点接口、不联网、不存任何东西。
 *
 * 题目快捷键（键位在设置页面的「题目快捷键」一组里改，定义在 toolbar/shortcuts.js 的快捷键表，group 是 question）：
 *   收藏、草稿、标记、解析、笔记、上一题 / 下一题都以「当前题」为准（currentQuestion，2026-11-30 用户授权，WP-165）：
 *   没点过题时按滚动自动判断（readingQuestion），点了某道题就是那道（滚出屏幕、换页后恢复自动判断）；
 *   设置里开着「标出当前题」时，页面上用极淡浅色衬底标出它（点选锁定时加一圈 1px 细边，WP-179）。鼠标悬停不参与判断，标出的就是按键会作用的那道。
 *   答题卡点页面底部的答题卡。
 *   这道题上没有那个按钮（例如没开「标记」的练习、做题页没有笔记框）就什么都不做，按键照常交给页面。
 * Esc（closeLayer）：关掉开着的放大图、提问老师 / 会员 / 确认弹窗、草稿；焦点在笔记框里时让它失焦（不丢已写的字，
 *   站点的笔记框失焦时内容没改就退出编辑，改了就留着「保存 / 取消」）。站点自己已经处理了 Esc（preventDefault）的不重复处理。
 *
 * 一律不拦的情况：不是用户真的按的键（页面脚本造的事件，isTrusted 为 false）；设置里关了对应开关；焦点在输入框里（Esc 在笔记框里除外）；站点弹层开着（Esc 除外）；
 * 输入法组字中；按住不放的自动重复；页面收到这个文档的第一次设置推送之前。只有真的点了按钮才 preventDefault。
 */
(function () {
  "use strict";

  if (location.hostname !== "spa.fenbi.com") return;
  var source = window.__fenbiSettings;
  var KEYS = window.__fenbiKeys;
  if (!source || !KEYS) return;
  var MAC = KEYS.isMac();

  var QUESTION = "app-ti";
  /* 当前题里点哪个按钮（2026-11-29 读站点当日脚本的 app-ti 模板：题号右边一排 li.tool，
   * 依次是 remove-wrong / mark / draft / collect / ask-teacher；解析的折叠箭头是 app-result-common 里的 .toggle-btn）。 */
  var BUTTONS = {
    collect: ".title-right .collect",
    draft: ".title-right .draft",
    flag: ".title-right .mark",
    solution: "app-result-common .toggle-btn",
  };
  /* 解析页每道题「笔记」一节里的笔记框（app-solution-note）：点一下进入编辑。 */
  var NOTE = "app-solution-note textarea.solution-note-editor";
  /* 页面底部的答题卡（app-answer-card），点标签展开 / 收起。 */
  var ANSWER_CARD = "app-answer-card .answer-card-tag";
  /* Esc 依次找这些弹层自己的关闭按钮，点第一个看得见的：放大图在最上面，草稿在题目上。 */
  var CLOSERS = [
    "app-image-preview .image-preview-operations .close",
    "app-modal-ask-teacher .close-button",
    "app-modal-html .modal-close",
    "app-modal-member .modal-close",
    "app-modal-common .btn-cancel",
    "app-draft .tool-item.exit",
  ];
  /* 折叠箭头带这个 class 时解析是折叠着的（app-result-common 模板：ngClass {"toggle-btn-active": collapse}）。 */
  var COLLAPSED = "toggle-btn-active";
  /* 顶栏（app-nav-header）的高度留出来，上一题 / 下一题滚过去时题号不被挡住。 */
  var TOP_GAP = 72;
  /* 按上一题 / 下一题选中的那道，平滑滚动途中还没进视口，这么久之内不因「看不见」作废。 */
  var CHOSEN_GRACE_MS = 1000;
  /* 站点 SPA 换页后，上一页的题还挂在页面上最多认这么久是上一页的（一般在新题画出来之前就卸掉了）。 */
  var STALE_MAX_MS = 3000;
  /* 当前题身上的属性：标识靠它画。值是 chosen（用户点选锁定的）或 auto（按滚动跟随的）。 */
  var CURRENT_ATTR = "data-fenbi-current";
  /* 4 种预设色按浅底感知等响校准的透明度：[跟随衬底, 锁定衬底, 锁定 1px 圆角内细实线]（DESIGN.md，WP-179）。
   * 校验通过但不在预设表里的 #rrggbb 按默认蓝的透明度套用。 */
  var DEFAULT_MARKER_ALPHA = [0.032, 0.042, 0.24];
  var MARKER_ALPHA = {
    "#285fb8": DEFAULT_MARKER_ALPHA,
    "#2b8a3e": [0.034, 0.044, 0.24],
    "#e8590c": [0.028, 0.036, 0.21],
    "#7048e8": [0.032, 0.034, 0.18],
  };
  var EXPAND_MS = 400;
  /* 点了一个折叠箭头后，等它的状态（class）真的变过来再看下一道，最多等这么久（站点改状态可能晚一拍，
   * 试卷类点一道连带改全部：状态没落地就看下一道，会以为下一道还没改、再点一次又翻回去）。 */
  var SETTLE_MAX_MS = 1500;
  var SETTLE_POLL_MS = 60;

  /* 用户选定的当前题：{ question, hard, until, href }。
   *   hard：用户点了这道题。滚动不作废，整道滚出屏幕、换页（地址变了）或题目被换掉才作废。
   *   不 hard：刚用快捷键操作过或翻到的那道。用户自己滚动（滚轮、触摸、翻页键）也作废——
   *     留着它是为了「按了再按能收回」：收起长题的解析后页面变短，重新按滚动判断会换成下一道。
   *   until 之前不因看不见作废（上一题 / 下一题平滑滚动途中）。 */
  var chosen = null;
  /* 眼下带着当前题标识的那道题，和等着下一帧重画标识的标记。 */
  var boxed = null;
  var boxedHref = null;
  /* 换页过渡：pageHref 是上次看到的地址，known 是那时页面上的题；地址变了，known 就是上一页的，
   * 在它们全部卸下（或 STALE_MAX_MS 过去）之前不认它们，免得收藏、标记写到上一页的题上（WP-173 #2）。 */
  var pageHref = location.href;
  var known = [];
  var stale = null;
  var paintQueued = false;
  var style = null;
  var styleText = "";

  function settings() {
    return source.get();
  }

  function hasClass(el, name) {
    return (" " + (typeof el.className === "string" ? el.className : "") + " ").indexOf(" " + name + " ") >= 0;
  }

  /* 看得见：有盒子，自己和祖先都没被设成透明或隐藏（站点的弹层退场动画会留下透明的节点）。 */
  function shown(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false;
    for (var at = el; at && at.nodeType === 1; at = at.parentElement) {
      var css = window.getComputedStyle ? window.getComputedStyle(at) : null;
      if (css && (css.visibility === "hidden" || css.opacity === "0" || css.display === "none")) return false;
    }
    return true;
  }

  function openCloser() {
    for (var i = 0; i < CLOSERS.length; i++) {
      var found = document.querySelectorAll(CLOSERS[i]);
      for (var j = 0; j < found.length; j++) if (shown(found[j])) return found[j];
    }
    return null;
  }

  function viewHeight() {
    return window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
  }

  /* 按滚动判断的当前题：顶栏下方第一道「还露着至少一半」的题（比视口高的长题按露出半屏算）。
   * 只剩一条边露在顶栏下面的上一道不算，免得作用到刚读完、已经滚走的题。
   * 一道都不够格（页面上没有题、题还没画出来、都在视口外）就是 null。 */
  /* 这一页的题：页面上的 <app-ti>，换页过渡期间去掉上一页留下的那些。 */
  function questions() {
    var all = Array.prototype.slice.call(document.querySelectorAll(QUESTION));
    if (location.href !== pageHref) {
      pageHref = location.href;
      stale = { nodes: known, until: Date.now() + STALE_MAX_MS };
      chosen = null;
    }
    known = all;
    if (!stale) return all;
    var left = all.filter(function (question) {
      return stale.nodes.indexOf(question) < 0;
    });
    if (left.length === all.length || Date.now() >= stale.until) {
      stale = null;
      return all;
    }
    return left;
  }

  function readingQuestion() {
    var height = viewHeight();
    var all = questions();
    for (var i = 0; i < all.length; i++) {
      var rect = all[i].getBoundingClientRect();
      if (rect.top >= height) return null;
      var visible = Math.min(rect.bottom, height) - Math.max(rect.top, TOP_GAP);
      if (visible <= 0 || !shown(all[i])) continue;
      if (visible >= Math.min(rect.bottom - rect.top, height - TOP_GAP) / 2) return all[i];
    }
    return null;
  }

  /* 当前题：用户选定的那道还在（没被换掉、没换页、看得见）就是它，否则按滚动判断。 */
  function currentQuestion() {
    questions(); // 先认一遍换页
    if (chosen) {
      var question = chosen.question;
      var gone = question.isConnected === false || chosen.href !== location.href || !shown(question);
      if (!gone && Date.now() >= chosen.until && !inView(question)) gone = true;
      if (!gone) return question;
      chosen = null;
    }
    return readingQuestion();
  }

  function choose(question, hard, grace) {
    chosen = { question: question, hard: hard, until: Date.now() + (grace || 0), href: location.href };
    paintBox();
  }

  /* 用户自己滚动（滚轮、触摸、翻页键）：快捷键留下的那道作废，点选的照留。 */
  function dropSoft() {
    if (chosen && !chosen.hard) {
      chosen = null;
      queuePaint();
    }
  }

  /* 滚轮、触摸只认用户真的做的（isTrusted），页面脚本造的事件清不掉快捷键留下的那道。 */
  function onUserScroll(e) {
    if (e && e.isTrusted) dropSoft();
  }

  function framesStep() {
    return !!chosen && !chosen.hard && Date.now() < chosen.until;
  }

  /* 标着的那道还算数：没被换掉、没换页、看得见、身上的属性还在（站点脚本改掉了就不算），
   * 还在顶栏下方的视口里（翻题滚动途中除外，那时标识本来就在屏幕外的目标上）。 */
  function boxValid() {
    return !!boxed && boxed.isConnected !== false && boxedHref === location.href && questions().indexOf(boxed) >= 0 &&
      shown(boxed) && boxed.getAttribute(CURRENT_ATTR) !== null && (inView(boxed) || framesStep());
  }

  function boxOn() {
    return !!settings().shortcuts.currentBox;
  }

  /* 翻题从哪道数：开着「标出当前题」时是标着的那道（不算数了就当场重画再认），关着时是当前题。 */
  function committed() {
    if (!boxOn()) return currentQuestion();
    if (!boxValid()) paintBox();
    return boxed;
  }

  /* 单题动作（收藏、草稿、标记、解析、笔记、清除本题标记）作用的那道。开着「标出当前题」时只认用户按键前已经看到标识的那道：
   * 标识还没来得及挪（滚动后下一帧才重画、站点重排要等定时扫描）也按标着的算；标着的那道不算数了（滚出屏幕、
   * 被换掉、换页），这一下只把标识挪到新的当前题上、不动，用户看到标识再按（WP-171、WP-173 #1）。
   * 翻题平滑滚动途中，翻到的那道还没进屏幕时也不动。关着时是当前题。 */
  function actionTarget() {
    var question;
    if (boxOn()) {
      if (!boxValid()) {
        paintBox();
        return null;
      }
      question = boxed;
    } else {
      question = currentQuestion();
    }
    return question && inView(question) ? question : null;
  }

  /* 元素有一部分在顶栏下方的视口里。 */
  function inView(el) {
    var rect = el.getBoundingClientRect();
    return rect.bottom > TOP_GAP && rect.top < viewHeight() && rect.bottom > rect.top;
  }

  function hint(kind, value) {
    var ipc = window.__TAURI_INTERNALS__;
    if (ipc) ipc.invoke("page_hint", { kind: kind, value: value || 0 }).catch(function () {
      console.error("题目快捷键提示发送失败", kind);
    });
  }

  function reducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) {
      return false;
    }
  }

  /* 按纯白底（255）把半透明衬底预混合为不透明实色 rgb(r, g, b)：
   * 材料题吸顶标题栏 .title.sticky 位于 z-index: 110 且滚动态需保持不透明（避免题干透出），不用 color-mix()。 */
  function blendOnWhite(r, g, b, alpha) {
    return Math.round(255 * (1 - alpha) + r * alpha) + ", " +
      Math.round(255 * (1 - alpha) + g * alpha) + ", " +
      Math.round(255 * (1 - alpha) + b * alpha);
  }

  /* 加进页面的唯一一条样式：题号滚过去不被顶栏挡住；当前题标识（B 弱化版，DESIGN.md，WP-179）。
   * 用 ::before 绝对定位画在卡片安全区内（不占布局高度、不挪动页面、不被卡片 overflow: hidden 裁切）；
   * 跟随（auto）只铺极淡衬底、无边线，点选锁定（chosen）衬底略深一格并加 1px 圆角内细实线、无光晕。
   * 材料题页 .ti-container > .title.sticky 自带不透明白底会盖住 ::before 顶部，同步用白底预混合实色覆盖其底色，
   * 并在锁定态用 inset 顶边补齐 1px 细实线；不占用 app-ti::after（粉笔用于题间分隔线）。
   * 颜色只收 #rrggbb（Rust 也按固定几种校验过），拼进样式前再看一遍；淡色用 rgba / 预混合 rgb 写，
   * 不用 color-mix()、:has() 或 inset 简写，兼容支持的 macOS 10.15 老系统网页内核（WP-169 #4）。 */
  function ensureStyle(color) {
    var text = QUESTION + " { scroll-margin-top: " + TOP_GAP + "px; }";
    /* 只收字符串：设置对象和站点脚本共用，换成带 toString 的对象可能校验时一个样、拼的时候另一个样（WP-173 建议）。
     * 衬底、吸顶标题栏实色和内边线都用校验出来的三段数字重新拼，不再拼原值。 */
    var hex = typeof color === "string" ? /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(color) : null;
    if (hex) {
      var r = parseInt(hex[1], 16);
      var g = parseInt(hex[2], 16);
      var b = parseInt(hex[3], 16);
      var rgb = r + ", " + g + ", " + b;
      var alpha = MARKER_ALPHA[color.toLowerCase()] || DEFAULT_MARKER_ALPHA;
      var autoSolid = blendOnWhite(r, g, b, alpha[0]);
      var chosenSolid = blendOnWhite(r, g, b, alpha[1]);
      var base = QUESTION + "[" + CURRENT_ATTR + "]";
      var locked = QUESTION + "[" + CURRENT_ATTR + '="chosen"]';
      var sticky = " .ti-container > .title.sticky";
      text +=
        "\n" + base + " { position: relative; }" +
        "\n" + base + '::before { content: ""; position: absolute; top: 0; right: 8px; bottom: 6px; left: 8px; border-radius: 6px; background-color: rgba(' + rgb + ", " + alpha[0] + "); box-shadow: none; pointer-events: none; transition: background-color 120ms ease-out, box-shadow 120ms ease-out; }" +
        "\n" + locked + "::before { background-color: rgba(" + rgb + ", " + alpha[1] + "); box-shadow: inset 0 0 0 1px rgba(" + rgb + ", " + alpha[2] + "); }" +
        "\n" + base + sticky + " { background-color: rgb(" + autoSolid + "); border-top-left-radius: 4px; border-top-right-radius: 4px; box-shadow: none; transition: background-color 120ms ease-out, box-shadow 120ms ease-out; }" +
        "\n" + locked + sticky + " { background-color: rgb(" + chosenSolid + "); box-shadow: inset 0 1px 0 0 rgba(" + rgb + ", " + alpha[2] + "); }" +
        "\n@media (prefers-reduced-motion: reduce) { " + base + "::before, " + base + sticky + " { transition: none; } }";
    }
    try {
      if (!style) {
        style = document.createElement("style");
        style.setAttribute("data-fenbi-wrapper", "question-actions");
        (document.head || document.documentElement).appendChild(style);
      }
      if (text !== styleText) style.textContent = styleText = text;
    } catch (e) {}
  }

  /* 把当前题标识挪到当前题上（设置里关了「标出当前题」或做题快捷键就撤掉属性并清掉标识样式）。
   * 点选锁定的设 chosen，按滚动跟随的设 auto。 */
  function paintBox() {
    paintQueued = false;
    var current = source.ready() ? settings() : null;
    var shortcuts = current && current.shortcuts;
    var on = !!(shortcuts && shortcuts.question && shortcuts.currentBox);
    var question = on ? currentQuestion() : null;
    if (boxed && boxed !== question && boxed.removeAttribute) boxed.removeAttribute(CURRENT_ATTR);
    boxed = question;
    boxedHref = location.href;
    if (!on) {
      if (style) ensureStyle(null);
      return;
    }
    if (!question) return;
    ensureStyle(shortcuts.currentColor);
    var mode = chosen && chosen.hard && chosen.question === question ? "chosen" : "auto";
    if (question.getAttribute(CURRENT_ATTR) !== mode) question.setAttribute(CURRENT_ATTR, mode);
  }

  function queuePaint() {
    if (paintQueued) return;
    paintQueued = true;
    (window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); })(paintBox);
  }

  function indexIn(all, question) {
    for (var i = 0; i < all.length; i++) if (all[i] === question) return i;
    return -1;
  }

  /* 从当前题（标着的那道）往前 / 往后一道，滚到顶上并把它定为当前题（连按时上一按的目标还在滚，也从它接着数）。
   * 上一题时当前题的开头已经滚过去了，先回到它的开头——上一按的目标还在滚过去时不算（往上滚的途中它的开头本来就在上面）。
   * 没有当前题（都滚出去了）按最后一道算。 */
  function step(delta) {
    var all = questions();
    if (!all.length) return false;
    var inFlight = framesStep();
    var at = indexIn(all, committed());
    if (at < 0) at = all.length - 1;
    var target = at + delta;
    if (delta < 0 && !inFlight && all[at].getBoundingClientRect().top < TOP_GAP - 4) target = at;
    if (target < 0 || target >= all.length) {
      hint(delta < 0 ? "firstQuestion" : "lastQuestion");
      return false;
    }
    ensureStyle(boxOn() ? settings().shortcuts.currentColor : null);
    choose(all[target], false, CHOSEN_GRACE_MS);
    all[target].scrollIntoView({ block: "start", behavior: reducedMotion() ? "auto" : "smooth" });
    return true;
  }

  function click(el) {
    if (!el) return false;
    el.click();
    return true;
  }

  /* 笔记：解析折叠着先展开（笔记框在折叠的那一块里），再点笔记框进入编辑、把焦点放进去。 */
  function editNote(question) {
    var box = question.querySelector(NOTE);
    if (!box) return false;
    var toggle = question.querySelector(BUTTONS.solution);
    var open = function () {
      box.click();
      if (box.focus) box.focus();
    };
    if (toggle && hasClass(toggle, COLLAPSED)) {
      userToggled(toggle);
      toggle.click();
      setTimeout(open, 200);
    } else {
      open();
    }
    return true;
  }

  function runQuestion(action) {
    if (action === "prev") return step(-1);
    if (action === "next") return step(1);
    if (action === "answerCard") return click(document.querySelector(ANSWER_CARD));
    var question = actionTarget();
    if (!question) {
      /* 翻题平滑滚动途中（翻到的那道还没进屏幕）、或这一下刚把标识挪到新的当前题上，都不提示：标识就是回应，再按就行。 */
      if (!framesStep() && !(boxOn() && boxed) && document.querySelector(QUESTION)) hint("noQuestion");
      return false;
    }
    var done;
    if (action === "note") done = editNote(question);
    else {
      var button = question.querySelector(BUTTONS[action]);
      var collapsing = false;
      if (action === "solution" && button) {
        userToggled(button);
        collapsing = !hasClass(button, COLLAPSED);
        /* 箭头不在视口里（长题的解析在屏幕外）：展开 / 收起的变化可能看不见，工具栏回一句（1 展开、0 收起）。 */
        if (!inView(button)) hint("solutionToggled", collapsing ? 0 : 1);
      }
      done = click(button);
      /* 读长题到一半按 E 收起：这道题的开头早滚过顶栏了，收起后整道会缩到屏幕上方、看不见，再按 E 就落到下一道。
       * 把它的开头滚回顶上，标识和下一次 E 都还在它身上（WP-169 #3）。 */
      if (done && collapsing && question.getBoundingClientRect().top < TOP_GAP - 4) {
        question.scrollIntoView({ block: "start", behavior: "auto" });
        keepTop(question);
      }
      if (done && action === "collect") hint("collected");
      if (done && action === "flag") hint("flagged");
    }
    /* 操作过的这道留作当前题：页面因此变短、变长时，再按还是它。点选的照旧是点选的。 */
    if (done && !(chosen && chosen.question === question)) choose(question, false, 0);
    return done;
  }

  /* 试卷类解析收起一道会连带收起整组，上面的题晚一点才缩短，刚滚回顶上的这道又会被带出屏幕（WP-171 建议）。
   * 等布局稳下来（和答案展开方式一样最多 1.5 秒）再看两次，它的开头又跑到顶栏上面就再滚回来；
   * 用户自己滚动、点了别的题、换页（当前题不再是它）就不管了。 */
  function keepTop(question) {
    [300, SETTLE_MAX_MS].forEach(function (ms) {
      setTimeout(function () {
        if (!chosen || chosen.question !== question || question.isConnected === false) return;
        if (question.getBoundingClientRect().top < TOP_GAP - 4) question.scrollIntoView({ block: "start", behavior: "auto" });
      }, ms);
    });
  }

  /* Esc：焦点在笔记框里就让它失焦；否则点开着的弹层自己的关闭按钮。 */
  function closeLayer() {
    var active = document.activeElement;
    if (active && active.matches && active.matches(NOTE)) {
      active.blur();
      return true;
    }
    return click(openCloser());
  }

  /* 两个按键入口都只认用户真的按的键（isTrusted）：页面脚本 dispatchEvent 造的键盘事件也会走到这里，
   * 不拦的话站点（或混进页面的脚本）就能借包装层去点收藏、标记、关弹层，超出 ADR 0005「用户按键时才点」的授权（WP-86 #2、WP-87 #2）。
   * 答案展开方式的自动点击是另一项授权（设置里选的），不经过按键。
   * 题目快捷键在捕获阶段先看一眼（站点在做题页不处理这些字母）；Esc 在冒泡阶段最后看：站点的放大图等自己处理了 Esc
   * （preventDefault）就不重复关。 */
  function onKeyDown(e) {
    if (!e.isTrusted || KEYS.handled(e) || e.isComposing || !source.ready()) return;
    var current = settings();
    if (!current.shortcuts || !current.shortcuts.question) return;
    var keys = KEYS.bindings(current, MAC);
    var action = !e.repeat && KEYS.match(e, keys, "question");
    if (action && !KEYS.typing(e) && !KEYS.inLayer(e.target) && !KEYS.inLayer(document.activeElement) &&
        !openCloser() && runQuestion(action)) {
      e.preventDefault();
      e.stopPropagation();
    } else if (chosen && !chosen.hard && /^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End|Space)$/.test(e.code)) {
      // 交还给页面的键可能触发原生滚动，即使它绑定了当前不可用的动作。
      dropSoft();
    }
  }

  function onKeyDownLate(e) {
    if (!e.isTrusted || KEYS.handled(e) || e.isComposing || e.repeat || !source.ready()) return;
    var current = settings();
    if (!current.shortcuts || !current.shortcuts.escape) return;
    var keys = KEYS.bindings(current, MAC);
    if (KEYS.match(e, keys, "page") !== "closeLayer") return;
    var active = document.activeElement;
    if (KEYS.typing(e) && !(active && active.matches && active.matches(NOTE))) return;
    if (closeLayer()) e.preventDefault();
  }

  /* ── 答案展开方式 ───────────────────────────────────────────
   * 每个折叠箭头最多点一次：状态已经是想要的、点过、或用户自己点过，就记进 handled，之后不再动。
   * 一次只点一个，点完等这次点击对应的状态落地（settling，最多 SETTLE_MAX_MS）再看下一道：试卷类的解析点一道会
   * 连带改全部（站点的 toggleAllQuestionCollapse），状态还没变过来就看下一道会把刚改好的又改回去（WP-86 建议 1）。
   * 用户自己点的（鼠标或快捷键）按整组记：点之前记下每个折叠箭头的状态，等用户点的那个状态落地（同样最多 SETTLE_MAX_MS），
   * 跟着变了的都算用户这一下改的，一起记进 handled。否则试卷类里用户点开第二题、全组跟着展开，
   * 自动扫描随后看到第一题「还没处理」又点一下，把全组翻回去（WP-90 建议 1）。等落地期间不自动点任何一个。
   * 设置换了就重新来一遍。 */
  var handled = new WeakSet();
  var mode = null;
  var again = null;
  var settling = null;
  /* 用户刚点的那一下：{ button, before: [[折叠箭头, 点之前是否折叠], …], until }。 */
  var manual = null;

  function userToggled(button) {
    handled.add(button);
    var before = [];
    var buttons = document.querySelectorAll(BUTTONS.solution);
    for (var i = 0; i < buttons.length; i++) before.push([buttons[i], hasClass(buttons[i], COLLAPSED)]);
    manual = { button: button, before: before, until: Date.now() + SETTLE_MAX_MS };
    if (again) clearTimeout(again);
    again = setTimeout(expandPass, SETTLE_POLL_MS);
  }

  /* 用户点的那个落地了没有；落地（或等不到了）就把跟着变了的都记进 handled。还在等返回 true。 */
  function waitManual() {
    if (!manual) return false;
    var mine = manual.button;
    var was = null;
    for (var i = 0; i < manual.before.length; i++) if (manual.before[i][0] === mine) was = manual.before[i][1];
    var landed = was === null || hasClass(mine, COLLAPSED) !== was;
    if (!landed && mine.isConnected !== false && Date.now() < manual.until) return true;
    for (var j = 0; j < manual.before.length; j++) {
      var entry = manual.before[j];
      if (hasClass(entry[0], COLLAPSED) !== entry[1]) handled.add(entry[0]);
    }
    manual = null;
    return false;
  }

  function expandPass() {
    again = null;
    if (!source.ready()) return;
    var want = settings().solution ? settings().solution.expand : "site";
    if (want !== mode) {
      mode = want;
      handled = new WeakSet();
      settling = null;
      manual = null;
    }
    if (want !== "expand" && want !== "collapse") return;
    if (waitManual()) {
      again = setTimeout(expandPass, SETTLE_POLL_MS);
      return;
    }
    if (settling) {
      var landed = hasClass(settling.button, COLLAPSED) === (want === "collapse");
      if (!landed && settling.button.isConnected !== false && Date.now() < settling.until) {
        again = setTimeout(expandPass, SETTLE_POLL_MS);
        return;
      }
      settling = null;
    }
    var buttons = document.querySelectorAll(BUTTONS.solution);
    for (var i = 0; i < buttons.length; i++) {
      var button = buttons[i];
      if (handled.has(button)) continue;
      handled.add(button);
      if (hasClass(button, COLLAPSED) === (want === "collapse")) continue;
      button.click();
      settling = { button: button, until: Date.now() + SETTLE_MAX_MS };
      again = setTimeout(expandPass, SETTLE_POLL_MS);
      return;
    }
  }

  /* 用户自己点了某道题的折叠箭头：这道题（试卷类连同跟着变的整组）以后不再按设置改。
   * 捕获阶段先于站点的处理，记下的是点之前的状态。 */
  function onClick(e) {
    if (!e.isTrusted) return;
    var target = e.target && e.target.closest ? e.target.closest(BUTTONS.solution) : null;
    if (target) userToggled(target);
    pick(e);
  }

  /* 用户点了某道题（题里任何地方，含它的按钮和草稿纸）：当前题定为这道。点在题目外面：回到按滚动判断。
   * 认的是完成了的主键点击（click），不是按下（pointerdown）：触屏从题上开始滑动、按下后取消的手势不算点选，
   * 照旧跟着滚动走（WP-173 #3）。只认用户真的点的（isTrusted），页面脚本造的点击挪不动当前题。 */
  function pick(e) {
    if (e.button !== undefined && e.button !== 0) return;
    var question = e.target && e.target.closest ? e.target.closest(QUESTION) : null;
    if (question && questions().indexOf(question) >= 0) choose(question, true, 0);
    else if (chosen) {
      chosen = null;
      paintBox(); // 点一下是一次性的动作，标识当场挪回去
    }
  }

  /* 按下鼠标或手指（拖滚动条、触屏开始滑动）：快捷键留下的那道作废，和滚轮一样；点选的照留。 */
  function onPointerDown(e) {
    if (e.isTrusted) dropSoft();
  }

  /* highlight.js 的「清除本题标记」也认这道当前题（同一件事处处一样）。做题快捷键关着时返回 undefined，划词照旧看鼠标。
   * 只读、不可改写：页面脚本换不掉它。 */
  try {
    Object.defineProperty(window, "__fenbiCurrentQuestion", {
      value: function () {
        var current = source.ready() ? settings() : null;
        return current && current.shortcuts && current.shortcuts.question ? actionTarget() : undefined;
      },
    });
  } catch (e) {}

  source.subscribe(function () {
    if (!again) expandPass();
    paintBox();
  });

  var PASSIVE = { capture: true, passive: true };
  window.addEventListener("wheel", onUserScroll, PASSIVE);
  window.addEventListener("touchmove", onUserScroll, PASSIVE);
  window.addEventListener("pointerdown", onPointerDown, PASSIVE);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keydown", onKeyDownLate, false);
  window.addEventListener("click", onClick, PASSIVE);
  window.addEventListener("scroll", queuePaint, PASSIVE);
  window.addEventListener("resize", queuePaint, PASSIVE);
  /* 站点换题、展开收起解析、出现新题都不发滚动事件：跟着展开方式的扫描一起，定时把标识挪到位。 */
  setInterval(function () {
    if (!again) expandPass();
    paintBox();
  }, EXPAND_MS);
})();
