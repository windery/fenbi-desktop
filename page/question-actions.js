/* 粉笔刷题 wrapper —— 题目快捷键、Esc 关弹层、解析默认展开 / 折叠，以及提示这些快捷键的按钮键位提示
 *
 * 按页面脚本包的清单（page/manifest.json）拼进 initialization_script，排在 shortcuts.js、init.js、highlight.js 后面，每个粉笔页面都带，
 * 只在 spa.fenbi.com 上生效。前三件事都是「替用户点一下粉笔页面上**已有**的按钮」，这是 WP-84 用户授权的新例外；
 * 按钮键位提示只加样式、什么都不点。理由和范围见 docs/adr/0005（按钮键位提示在它 2026-12-08 的补充里）：
 *   - 只点站点自己画出来的按钮（收藏、草稿、标记、解析的折叠箭头、答题卡、弹层的关闭 / 退出），不往页面插元素；
 *     加进页面的只有两条样式和当前题身上的一个 data-fenbi-current 属性（焦点环靠它画，WP-165 用户点名要的提示，样子见 ADR 0009）：
 *     一条管题号滚过去不被顶栏挡住的 scroll-margin 和当前题的焦点环；一条是按钮键位提示（鼠标停在收藏、草稿、标记本题上时，
 *     粉笔的悬停说明后面跟着这个动作现在的键；解析折叠箭头和答题卡粉笔没有说明，照粉笔的样子用伪元素补一个）。
 *   - 只在用户按了快捷键时点；唯一的例外是「答案展开方式」：用户在设置里选了全部展开 / 全部折叠，
 *     进解析页、出现新题时每道题按状态最多点一次它的折叠箭头，用户自己点过的那道（试卷类连同跟着变的整组）不再动；选「跟随粉笔」时完全不碰。
 *   - 不读题目数据（只看按钮在不在、折叠箭头的 class），不调站点接口、不联网、不存任何东西。
 *
 * 题目快捷键（键位在设置页面的「题目快捷键」一组里改，定义在 toolbar/shortcuts.js 的快捷键表，group 是 question）：
 *   收藏、草稿、标记、解析、笔记作用在哪道，看设置里的「题目定位」（shortcuts.locate，ADR 0010）：
 *   - 「鼠标」（默认）：鼠标指着的那道（questionAtPointer，只认用户真的移动的鼠标），页面上什么都不画。
 *   - 「当前题」（currentQuestion，WP-165；ADR 0009）：平时按滚动自动判断（readingQuestion）；点过或用快捷键操作过、
 *     翻到的那道就是它，直到用户自己滚动（滚轮、触摸、拖滚动条、翻页键）。页面上用焦点环标出它（贴着卡片边的一圈粉笔蓝淡线，
 *     DESIGN.md）。鼠标悬停不参与判断，标出的就是按键会作用的那道。
 *   上一题 / 下一题不看鼠标：「当前题」下从当前题数，「鼠标」下从按滚动判断的那道数（翻题途中从翻到的那道接着数）。
 *   答题卡点页面底部的答题卡。
 *   这道题上没有那个按钮（例如没开「标记」的练习、做题页没有笔记框）就什么都不做，按键照常交给页面。
 * Esc（固定，不带修饰键，不能改绑、没有开关）：关掉开着的放大图、提问老师 / 会员 / 确认弹窗、草稿；焦点在笔记框里时让它失焦（不丢已写的字，
 *   站点的笔记框失焦时内容没改就退出编辑，改了就留着「保存 / 取消」）。站点自己已经处理了 Esc（preventDefault）的不重复处理。
 *
 * 一律不拦的情况：不是用户真的按的键（页面脚本造的事件，isTrusted 为 false）；设置里关了做题快捷键（只管题目快捷键）；焦点在输入框里（Esc 在笔记框里除外）；站点弹层开着（Esc 除外）；
 * 输入法组字中；按住不放的自动重复；页面收到这个文档的第一次设置推送之前。只有真的点了按钮才 preventDefault。
 */
(function () {
  "use strict";

  /* 页面运行时（runtime.js）：是不是 spa.fenbi.com、往工具栏报一句话、插样式、鼠标位置。 */
  var runtime = window.__fenbiRuntime;
  var source = window.__fenbiSettings;
  var KEYS = window.__fenbiKeys;
  if (!runtime || !runtime.spa || !source || !KEYS) return;
  var MAC = KEYS.isMac();
  var hint = runtime.hint;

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
  /* 当前题身上的属性（不带值）：焦点环靠它画。 */
  var CURRENT_ATTR = "data-fenbi-current";
  /* 焦点环的颜色：粉笔标准蓝 #3c7cfc（粉笔样式变量 --color-bg-blue-standard，选中选项的字也是它）。 */
  var RING_RGB = "60, 124, 252";
  /* 焦点环的层级，照粉笔自己的层级表（2026-11-30 读真实页面）：吸顶标题栏 110 < 焦点环 111 < 题目弹窗 120、草稿 130、
   * 顶栏 200、弹窗 999+。不设层级时，环的上边会被解析页对错渐变头（.ti-container::before）和材料题吸顶标题栏盖住。 */
  var RING_LAYER = 111;
  /* 解析页一题一张的白卡（2026-11-30 读真实页面：圆角 8、overflow: hidden，题目在卡里上下各留 12 / 16、左右贴齐）。
   * 焦点环贴着这张卡的边画；不在这种卡里（材料题）就贴题目自己的边。 */
  var CARD = ".questions-single-container";
  var EXPAND_MS = 400;
  /* 点了一个折叠箭头后，等它的状态（class）真的变过来再看下一道，最多等这么久（站点改状态可能晚一拍，
   * 试卷类点一道连带改全部：状态没落地就看下一道，会以为下一道还没改、再点一次又翻回去）。 */
  var SETTLE_MAX_MS = 1500;
  var SETTLE_POLL_MS = 60;

  /* 读长题到一半按 E 收起后要保持在顶上的那道（keepTop），用户自己滚动、换页就不管了。 */
  var keeping = null;
  /* 用户选定的当前题：{ question, until, href }。用户点过、用快捷键操作过或翻到的那道（「鼠标」下只有翻到的那道，只在翻题途中用）。
   *   用户自己滚动（滚轮、触摸、拖滚动条、翻页键）、点在题外、整道滚出屏幕、换页（地址变了）或题目被换掉就作废，回到按滚动判断。
   *   操作过的那道留着，是为了「按了再按能收回」：收起长题的解析后页面变短，重新按滚动判断会换成下一道。
   *   until 之前不因看不见作废（上一题 / 下一题平滑滚动途中）。 */
  var chosen = null;
  /* 眼下带着焦点环的那道题，和等着下一帧重画焦点环的标记。 */
  var boxed = null;
  var boxedHref = null;
  /* 换页过渡：pageHref 是上次看到的地址，known 是那时页面上的题；地址变了，known 就是上一页的，
   * 在它们全部卸下（或 STALE_MAX_MS 过去）之前不认它们，免得收藏、标记写到上一页的题上（WP-173 #2）。
   * 地址变没变每次用到题目时自己看（questions()），页面运行时的换页通知只是让这一看不用等下一次定时扫描。
   * highlight.js 也有一套「换页后上一页的题不算」，两套故意不一样、不合成一套：这里认错题只是多点一下收藏 / 标记
   * （再按一下能撤回），一直停住却会让快捷键不动，所以最多认 3 秒、按整个地址认换页、看到的题目在每次用到时记；
   * 划词认错题会把存档画到、写到上一页的题上（写进磁盘，撤不回），所以那边没有超时、由 MutationObserver 跟着 DOM 记、只看路径。 */
  var pageHref = location.href;
  var known = [];
  var stale = null;
  var paintQueued = false;
  /* 注入过样式没有：styled 是管滚动和焦点环的那条，hinted 是按钮键位提示那条。关着做题快捷键启动时一条样式都不插。 */
  var styled = false;
  var hinted = false;

  function settings() {
    return source.get();
  }

  /* 题目定位是「鼠标」：没选「当前题」的都算（缺了、不认识的值 Rust 已按「鼠标」校验过）。 */
  function locateMouse() {
    var current = source.ready() ? settings() : null;
    return !(current && current.shortcuts && current.shortcuts.locate === "current");
  }

  /* 鼠标指着的那道题（指着吸顶的题号那一行也算；鼠标位置只认用户真的移动的，离开粉笔页面、窗口失焦就忘掉，见 runtime.js）；
   * 换页过渡期间上一页留下的题不算。 */
  function questionAtPointer() {
    var hit = runtime.pointerTarget();
    var question = hit && hit.closest ? hit.closest(QUESTION) : null;
    return question && questions().indexOf(question) >= 0 ? question : null;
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
      keeping = null;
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

  function choose(question, grace) {
    chosen = { question: question, until: Date.now() + (grace || 0), href: location.href };
    paintBox();
  }

  /* 用户自己滚动（滚轮、触摸、拖滚动条、翻页键）：选定的那道作废，回到按滚动判断；收起后不再把那道拉回顶上。 */
  function dropChosen() {
    keeping = null;
    if (chosen) {
      chosen = null;
      queuePaint();
    }
  }

  /* 滚轮、触摸只认用户真的做的（isTrusted），页面脚本造的事件清不掉选定的那道。 */
  function onUserScroll(e) {
    if (e && e.isTrusted) dropChosen();
  }

  function framesStep() {
    return !!chosen && Date.now() < chosen.until;
  }

  /* 标着的那道还算数：没被换掉、没换页、看得见、身上的属性还在（站点脚本改掉了就不算），
   * 还在顶栏下方的视口里（翻题滚动途中除外，那时标识本来就在屏幕外的目标上）。 */
  function boxValid() {
    return !!boxed && boxed.isConnected !== false && boxedHref === location.href && questions().indexOf(boxed) >= 0 &&
      shown(boxed) && boxed.getAttribute(CURRENT_ATTR) !== null && (inView(boxed) || framesStep());
  }

  /* 翻题从哪道数：「当前题」下是标着的那道（不算数了就当场重画再认）；「鼠标」下是翻题途中翻到的那道，否则按滚动判断。 */
  function committed() {
    if (locateMouse()) return framesStep() ? chosen.question : readingQuestion();
    if (!boxValid()) paintBox();
    return boxed;
  }

  /* 单题动作（收藏、草稿、标记、解析、笔记、清除本题标记）作用的那道：只认用户按键前已经看到焦点环的那道。
   * 环还没来得及挪（滚动后下一帧才重画、站点重排要等定时扫描）也按标着的算；标着的那道不算数了（滚出屏幕、
   * 被换掉、换页），这一下只把环挪到新的当前题上、不动，用户看到环再按（WP-171、WP-173 #1）。
   * 翻题平滑滚动途中，翻到的那道还没进屏幕时也不动。题目定位选「鼠标」时就是鼠标指着的那道。 */
  function actionTarget() {
    if (locateMouse()) return questionAtPointer();
    if (!boxValid()) {
      paintBox();
      return null;
    }
    return boxed && inView(boxed) ? boxed : null;
  }

  /* 元素有一部分在顶栏下方的视口里。 */
  function inView(el) {
    var rect = el.getBoundingClientRect();
    return rect.bottom > TOP_GAP && rect.top < viewHeight() && rect.bottom > rect.top;
  }

  function reducedMotion() {
    try {
      return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) {
      return false;
    }
  }

  /* 焦点环的四边 [top, right, bottom, left]：当前题在一题一张的白卡（CARD）里时，从题目往外扩到卡片边；
   * 否则贴题目自己的边。只量位置，不读题目内容。 */
  function ringEdges(question) {
    var edges = ["0", "0", "0", "0"];
    var card = question && question.closest ? question.closest(CARD) : null;
    if (!card) return edges;
    var c = card.getBoundingClientRect();
    var q = question.getBoundingClientRect();
    var gaps = [q.top - c.top, c.right - q.right, c.bottom - q.bottom, q.left - c.left];
    for (var i = 0; i < 4; i++) {
      var px = Math.round(gaps[i]);
      if (px > 0) edges[i] = "-" + px + "px";
    }
    return edges;
  }

  /* 管滚动和焦点环的那条样式：题号滚过去不被顶栏挡住；当前题的焦点环（DESIGN.md，ADR 0009）。
   * edges 是 ringEdges 量出的四边，不给就不画焦点环。用 ::before 绝对定位画（不占布局高度、不挪动页面），
   * 贴着卡片边走，正好落在卡片的圆角和 overflow: hidden 的边上、不被裁。一圈 1px 的淡线：不铺底色、没有柔光，
   * 卡片保持粉笔的白。量出的偏移只写进这条样式，不往页面加属性或元素。层级见 RING_LAYER。
   * 不占用 app-ti::after（粉笔用于题间分隔线）；不用 color-mix()、:has() 或 inset 简写，
   * 兼容支持的 macOS 10.15 老系统网页内核（WP-169 #4）。 */
  function ensureStyle(edges) {
    var text = QUESTION + " { scroll-margin-top: " + TOP_GAP + "px; }";
    if (edges) {
      var base = QUESTION + "[" + CURRENT_ATTR + "]";
      text +=
        "\n" + base + " { position: relative; }" +
        "\n" + base + '::before { content: ""; position: absolute; top: ' + edges[0] + "; right: " + edges[1] +
        "; bottom: " + edges[2] + "; left: " + edges[3] + "; z-index: " + RING_LAYER +
        "; border-radius: 8px; box-shadow: inset 0 0 0 1px rgba(" + RING_RGB + ", 0.25); pointer-events: none; }";
    }
    styled = true;
    runtime.style("question-actions", text);
  }

  /* 按钮键位提示（ADR 0005 补充，样子见 DESIGN.md）：鼠标停在题目快捷键对应的按钮上时，悬停说明后面跟一个小按键框，
   * 写着这个动作现在的键。全部写在单独一条样式里，不改粉笔的元素和说明里的字（粉笔的说明框只改了排法，见 fenbiTipRules）：
   *   - 收藏、草稿、标记本题：粉笔自己有悬停说明（body 下的 div.tooltip，2026-12-08 读真实解析页），见 fenbiTipRules。
   *   - 解析折叠箭头、答题卡：粉笔没有说明，照粉笔说明的样子补一个，见 tipRules、arrowRules、cardRules。
   * 每个选择器都带 :has()：不认 :has() 的老内核把这些规则都丢掉，整个按钮键位提示都不显示（CONTRIBUTING.md 左右分栏那条同理）。 */
  var FENBI_TIPPED = ["collect", "draft", "flag"];
  /* 粉笔说明的底色、字色、层级（2026-12-08 读真实页面：div.tooltip 的 z-index 是 160）。 */
  var TIP_BG = "#f1f4ff";
  var TIP_FG = "#5e6d8c";
  var TIP_LAYER = 160;
  /* 按键框：边用粉笔说明字色的 35%，跟着说明的配色走（负责人在原型里选定的样子）。 */
  var KEY_FACE = "padding: 0 4px; border: 1px solid rgba(94, 109, 140, 0.35); border-radius: 3px; font-size: 11px; line-height: 14px;";
  /* 补出来的说明淡入 0.2 秒，和粉笔的说明一样；系统开了「减少动态效果」就直接出现（DESIGN.md）。 */
  var FADE = "fenbi-key-hint-in";
  /* 补出来的说明里动作名和键之间的全角空格（1em 宽）：给盖上去的按键框留出和字之间的空当。 */
  var GAP = "\u2003";

  /* 文字写成 CSS 字符串（键位可能是 \ 这类字符）。 */
  function cssString(text) {
    return '"' + String(text).replace(/[\\"]/g, "\\$&") + '"';
  }

  /* 收藏、草稿、标记本题：body:has(<按钮>:hover) 认出鼠标停在哪个按钮上；粉笔的说明框排成反向的一行，
   * ::before 就落在粉笔的字后面。粉笔按插进去之后的宽度算位置，说明框照样居中。 */
  function fenbiTipRules(scope, keys) {
    var tips = [];
    var rules = [];
    FENBI_TIPPED.forEach(function (action) {
      if (!keys[action]) return; // 「未设置」：这个按钮的说明照粉笔原样
      var tip = "body:has(" + scope + " " + BUTTONS[action] + ":hover) > .tooltip";
      tips.push(tip);
      rules.push(tip + "::before { content: " + cssString(KEYS.label(keys[action], MAC)) + "; }");
    });
    if (!tips.length) return [];
    return [
      tips.join(",\n") + " { display: flex; flex-direction: row-reverse; align-items: center; }",
      tips.map(function (tip) { return tip + "::before"; }).join(",\n") + " { margin-left: 6px; " + KEY_FACE + " }",
    ].concat(rules);
  }

  /* 离 host 左边 x 像素的那条竖线，写成 right 的值（x 是负数就在 host 左边外面）。 */
  function rightAt(x) {
    return x < 0 ? "calc(100% + " + -x + "px)" : "calc(100% - " + x + "px)";
  }

  /* 补出来的说明（解析折叠箭头、答题卡）。一个元素只有两个伪元素：
   *   ::before 是说明框：粉笔说明的样子，小三角（5px × 10px）画在朝按钮那一边的透明边框里（conic-gradient）。
   *     框里写着动作名和键：键只是占位，把框撑到刚好放下按键框。
   *   ::after 是按键框：铺说明的底色，盖在占位的键上。
   * 说明框靠右边定位、按键框跟着右边走，所以不用知道字有多宽。右内边距 12px：按键框比占位的键宽出约 10px，
   * 居中盖上去后，按键框右边离说明框右边 7px，和三个按钮的说明一样。
   * place 说的都是按 host 的盒子量的像素：right 是说明框右外沿离 host 左边多远；
   *   side 是 left（说明在按钮左边，小三角在右边框里、上下居中）时，top 是说明框的上边；
   *   side 是 above（说明在按钮上方，小三角在下边框里）时，above 是说明框下外沿高出 host 上边多少，triangle 是小三角离说明框右边多远。 */
  function tipRules(host, label, key, place) {
    var left = place.side === "left";
    var shared = "position: absolute; z-index: " + TIP_LAYER + "; pointer-events: none; white-space: nowrap; box-sizing: content-box;" +
      " font-weight: 400; color: " + TIP_FG + "; animation: " + FADE + " 0.2s;";
    var edge = left
      ? "border-right: 5px solid transparent; border-radius: 4px 9px 9px 4px / 4px; background: conic-gradient(from 225deg at 100% 50%, " +
        TIP_BG + " 25%, transparent 0) right center / 5px 10px no-repeat border-box, " + TIP_BG + " padding-box; top: " + place.top + "px;"
      : "border-bottom: 5px solid transparent; border-radius: 4px / 4px 4px 9px 9px; background: conic-gradient(from -45deg at 50% 100%, " +
        TIP_BG + " 25%, transparent 0) right " + place.triangle + "px bottom / 10px 5px no-repeat border-box, " + TIP_BG + " padding-box;" +
        " bottom: calc(100% + " + place.above + "px);";
    /* 按键框和说明的字同一行（让过小三角的边框和 2px 内边距），右边离说明框内沿 7px。 */
    var keyAt = left
      ? "top: " + (place.top + 2) + "px; right: " + rightAt(place.right - 5 - 7) + ";"
      : "bottom: calc(100% + " + (place.above + 5 + 2) + "px); right: " + rightAt(place.right - 7) + ";";
    return [
      host + "::before { content: " + cssString(label + GAP + key) + "; " + shared +
        " padding: 2px 12px 2px 7px; font-size: 12px; line-height: 16px; letter-spacing: normal; " + edge + " right: " + rightAt(place.right) + "; }",
      host + "::after { content: " + cssString(key) + "; " + shared + " " + KEY_FACE + " background: " + TIP_BG + "; " + keyAt + " }",
    ];
  }

  /* 解析折叠箭头（2026-12-08 读真实解析页：28×34 的方块，28 高的图标贴着顶边，是 .result-common-container 的直接子元素）。
   * 说明往左弹：解析折叠时粉笔把 .result-common-container 缩到 60px 高、裁掉超出的，箭头下面只剩 9px，往下弹会被裁掉；
   * 往左弹只占箭头旁边 20px 高，展开、折叠都放得下。说明框和图标上下居中（top 4px），小三角的尖离箭头 5px。
   * 跟着状态写：展开着写「收起解析」，折叠着（带 toggle-btn-active）写「展开解析」。
   * 挂在箭头自己的伪元素上，靠外层 .result-common-container:has(> .toggle-btn:hover) 认出悬停，这样和别的规则一样，老内核整条丢掉。 */
  function arrowRules(scope, keys) {
    if (!keys.solution) return [];
    var key = KEYS.label(keys.solution, MAC);
    var host = scope + " app-result-common .result-common-container:has(> .toggle-btn:hover) > .toggle-btn";
    return tipRules(host, "收起解析", key, { side: "left", right: -5, top: 4 })
      .concat(host + "." + COLLAPSED + "::before { content: " + cssString("展开解析" + GAP + key) + "; }");
  }

  /* 答题卡（2026-12-08 读真实解析页）：说明往上弹，不分题目定位（页面上只有一张答题卡），名字取快捷键表里的。
   * 标签自己的 ::after 被粉笔占了，两个框挂在外层 .answer-card-content（position: relative）的伪元素上。
   * 标签元素上面有一截透明区，露出来的部分（path.main-bg）在 .answer-card-content 上方 47px、横跨 0–168px：
   * 小三角的尖在它上面 5px（above 52），以露出部分的中间（84px）为中心——默认「答题卡 A」约 74px 宽，右边放在 121px，
   * 小三角离右边 32px；键更长时框往左长，小三角仍对着标签中间。 */
  function cardRules(keys) {
    if (!keys.answerCard) return [];
    return tipRules("app-answer-card .answer-card-content:has(> .answer-card-tag:hover)", KEYS.find("answerCard").name,
      KEYS.label(keys.answerCard, MAC), { side: "above", right: 121, above: 52, triangle: 32 });
  }

  /* 做题快捷键开着才提示（还没收到设置推送时按键也不管用，同样不提示）；某个动作的键是「未设置」，那个按钮不带键。 */
  function keyHintCss() {
    var current = source.ready() ? settings() : null;
    if (!current || !current.shortcuts || !current.shortcuts.question) return "";
    var keys = KEYS.bindings(current, MAC);
    /* 题目定位选「当前题」时按键只作用在焦点环那道，别的题的说明带键会误导。 */
    var scope = locateMouse() ? QUESTION : QUESTION + "[" + CURRENT_ATTR + "]";
    var rules = fenbiTipRules(scope, keys).concat(arrowRules(scope, keys), cardRules(keys));
    if (!rules.length) return "";
    return rules.concat("@media (prefers-reduced-motion: no-preference) { @keyframes " + FADE + " { from { opacity: 0; } } }").join("\n");
  }

  /* 没有要提示的键、也从没插过这条样式时不插（关着做题快捷键启动时页面上不多一条空样式）。 */
  function paintKeyHints() {
    var css = keyHintCss();
    if (!css && !hinted) return;
    hinted = true;
    runtime.style("key-hints", css);
  }

  /* 把焦点环挪到当前题上（设置里关了做题快捷键、或题目定位选「鼠标」，就撤掉属性并清掉焦点环样式）。 */
  function paintBox() {
    paintQueued = false;
    var current = source.ready() ? settings() : null;
    var on = !!(current && current.shortcuts && current.shortcuts.question) && !locateMouse();
    var question = on ? currentQuestion() : null;
    if (boxed && boxed !== question && boxed.removeAttribute) boxed.removeAttribute(CURRENT_ATTR);
    boxed = question;
    boxedHref = location.href;
    if (!on) {
      if (styled) ensureStyle(null);
      return;
    }
    if (!question) return;
    ensureStyle(ringEdges(question));
    if (question.getAttribute(CURRENT_ATTR) === null) question.setAttribute(CURRENT_ATTR, "");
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
    ensureStyle(locateMouse() ? null : ringEdges(all[target]));
    choose(all[target], CHOSEN_GRACE_MS);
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
    var mouse = locateMouse();
    var question = actionTarget();
    if (!question) {
      /* 「当前题」下翻题平滑滚动途中（翻到的那道还没进屏幕）、或这一下刚把焦点环挪到新的当前题上，都不提示：焦点环就是回应，再按就行。 */
      if (mouse) {
        if (document.querySelector(QUESTION)) hint("hoverQuestion");
      } else if (!framesStep() && !boxed && document.querySelector(QUESTION)) hint("noQuestion");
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
    /* 「当前题」下操作过的这道留作当前题：页面因此变短、变长时，再按还是它。「鼠标」下再按看鼠标底下是哪道。 */
    if (done && !mouse && !(chosen && chosen.question === question)) choose(question, 0);
    return done;
  }

  /* 试卷类解析收起一道会连带收起整组，上面的题晚一点才缩短，刚滚回顶上的这道又会被带出屏幕（WP-171 建议）。
   * 等布局稳下来（和答案展开方式一样最多 1.5 秒）再看两次，它的开头又跑到顶栏上面就再滚回来；
   * 用户自己滚动、换页就不管了；「当前题」下点了别的题（当前题不再是它）也不管了。 */
  function keepTop(question) {
    keeping = question;
    [300, SETTLE_MAX_MS].forEach(function (ms) {
      setTimeout(function () {
        if (keeping !== question || question.isConnected === false) return;
        if (!locateMouse() && (!chosen || chosen.question !== question)) return;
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
    } else if ((chosen || keeping) && /^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End|Space)$/.test(e.code)) {
      // 交还给页面的键可能触发原生滚动，即使它绑定了当前不可用的动作。
      dropChosen();
    }
  }

  function onKeyDownLate(e) {
    if (!e.isTrusted || KEYS.handled(e) || e.isComposing || e.repeat || !source.ready()) return;
    if (!KEYS.hits(e, "Escape")) return;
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
   * 题目定位选「鼠标」时点题不起作用（只作废翻题途中的那道）。
   * 认的是完成了的主键点击（click），不是按下（pointerdown）：触屏从题上开始滑动、按下后取消的手势不算点选，
   * 照旧跟着滚动走（WP-173 #3）。只认用户真的点的（isTrusted），页面脚本造的点击挪不动当前题。 */
  function pick(e) {
    if (e.button !== undefined && e.button !== 0) return;
    var question = e.target && e.target.closest ? e.target.closest(QUESTION) : null;
    if (question && questions().indexOf(question) >= 0 && !locateMouse()) choose(question, 0);
    else {
      chosen = null; // 按下时多半已经作废了（按在题外），这里兜底
      paintBox(); // 点一下是一次性的动作，焦点环当场挪回去，不等下一帧
    }
  }

  /* 按下鼠标或手指（拖滚动条、触屏开始滑动）：选定的那道作废，和滚轮一样。按在题里不算：接着的点击会选它，
   * 不先作废，焦点环就不会在按下和松开之间闪到别的题上；触屏从题里开始滑动，随后的 touchmove 照样作废。 */
  function onPointerDown(e) {
    if (e.isTrusted && !(e.target && e.target.closest && e.target.closest(QUESTION))) dropChosen();
  }

  /* highlight.js 的「清除本题标记」也认单题动作的那道（同一件事处处一样）：「当前题」下是标着的那道，「鼠标」下是鼠标指着的那道。
   * 做题快捷键关着时返回 undefined，划词照旧看鼠标指着的那道（页面运行时记的鼠标位置）。
   * 只读、不可改写：页面脚本换不掉它。 */
  try {
    Object.defineProperty(window, "__fenbiCurrentQuestion", {
      value: function () {
        var current = source.ready() ? settings() : null;
        return current && current.shortcuts && current.shortcuts.question ? actionTarget() : undefined;
      },
    });
  } catch (e) {}

  /* 看一遍页面：答案展开方式点该点的折叠箭头，焦点环挪到当前题上，按钮键位提示按设置重写（内容没变不重写）。
   * 设置变了、换页、定时扫描都走它。 */
  function rescan() {
    if (!again) expandPass();
    paintBox();
    paintKeyHints();
  }
  source.subscribe(rescan);
  runtime.onRouteChange(rescan);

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
  setInterval(rescan, EXPAND_MS);
})();
