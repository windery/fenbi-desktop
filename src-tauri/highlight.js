/* 粉笔刷题 wrapper —— 做题页的划词标记
 *
 * 由 src-tauri/src/lib.rs 和 init.js 一起拼进 initialization_script，每个粉笔页面都带，
 * 但只在 spa.fenbi.com 的做题页（和设置里开着「解析页显示标记」时它的解析页）生效：每次操作时按当前地址判断
 * （站点是 SPA，换页不重载）。
 *
 * 边界（AGENTS.md「包装层的边界」、docs/adr/0004）：
 *   - 只用 CSS Custom Highlight API（CSS.highlights / Highlight / Range）叠底色，
 *     不往页面插元素、不改站点节点和属性；唯一加进页面的是一条 ::highlight() 样式。
 *     登记表 CSS.highlights 在同一个文档里，站点脚本看得到它（只是不会去读）。
 *   - 不读题目数据：只看选区在哪、文字节点有多长（算题内偏移），不取选中的文字。
 *   - 不记日志、不联网、不调站点接口。
 *   - 按练习落盘（2026-11-28 用户授权放开，仅限划词标记）：只经 read_practice_marks /
 *     write_practice_marks 两条命令交给 Rust（marks.rs）存，只存「第几道题 + 题内文字偏移 + 颜色」，
 *     不存选中的文字；设置里「记住标记」关着时一条命令都不发。练习由 Rust 从页面当前地址认定；
 *     命令带上发起时的练习键只作声明，和 Rust 按地址认出来的不一致就被拒（回 moved），绝不写到别的练习上。
 *     每个页面同一时间最多一笔写在路上，在路上时的新改动等回执到了再按最新整份发出；
 *     被 moved 拒掉的那份直接丢掉、不留不重试：回到那份练习时磁盘存档是唯一真相，读回什么就画什么。
 *     代价是改完不到一次写盘往返就换练习的那一笔会丢（ADR 0004 写明并接受）。
 *     写盘失败由 Rust 在工具栏上提示，这里不往页面加任何提示。
 *   - 每个文档在收到 Rust 推来的最新设置（page-settings.js 的 ready）之前什么都不做。
 *   - 站点 SPA 换练习时，在确认页面上的题目属于新练习（旧题目全部卸下，或出现了新题目）之前，
 *     不恢复、不标记、不删改，免得把新练习的存档画到旧题目上、或在旧题目上删掉新练习的记录。
 *   - 浏览器不支持 CSS.highlights 时整个功能不出现。
 *   - 焦点在输入框、文本框、可编辑区域里，或在站点的弹层（对话框、弹窗）里时一律不拦键、不标记；
 *     只在真的生效时 preventDefault。右键只在点中的就是那处标记所在的题目时才处理。
 *
 * 操作（键位在设置页面的「划词标记」一组里改，定义在 toolbar/shortcuts.js 的快捷键表；颜色在「划词标记」一组）：
 *   拖选题目文字松手          按当前笔色标记，并取消选区让底色露出来；这次拖选不再触发站点的点击（不会误选选项）。
 *                           设置成「选中后按键标记」时改成选中后按标记键（默认 H）；
 *                           那时没有选区、鼠标停在一处标记上按标记键，给这处换下一种颜色
 *   右键点一处标记            删掉这一处，不弹菜单；不在标记上的右键照常
 *   Shift+右键点一处标记      这一处换下一种颜色（3 色循环）
 *   按住 ⌥ / Alt 拖选          不标记，原生选区留着（只想选字、复制时用）
 *   松手标记后按 ⌘C / Ctrl+C   复制刚标的那段文字（见 offerCopy）
 *   切换标记颜色键（默认 C）       之后新标的用下一种颜色
 *   显示 / 隐藏键（默认 V）    隐藏全部标记（数据留着），再按恢复；隐藏时又拖选松手（或按键模式下选中按标记键）
 *                           就自动恢复显示并照常标上，别的操作在隐藏时不生效
 *   清除本题标记键（默认 mac Shift+⌫、Windows / Linux Shift+Delete）
 *                           清掉鼠标所在那道题的全部标记；页面上找不到题目容器
 *                           （站点改版）时只清掉本页画着的，不动存档
 *   撤销键（默认 ⌘Z / Ctrl+Z）  回到上一步：标记、右键删除、Shift+右键换色、清本题、按键换色各算一步，
 *                           每份练习在内存里留最近 20 步（只留题号 + 偏移 + 颜色的数字记录）
 * 按键有回应：显示 / 隐藏、换笔色、清本题、撤销经 Rust 的 page_hint 在工具栏上回一句固定提示（文案在 toolbar.js 的 HINTS）。
 * 鼠标指着草稿纸或弹层时，清本题、标记键、撤销都不动、不拦键（草稿纸整幅盖在题干上，按键是给它的）。
 * 解析页（/ti/exam/solution/<id>，和练习页同一个 id、同一份标记）：做题时的标记照样画出来，也能接着标、删、换色，
 * 存回同一份练习。只在用选择题组件（app-solution-choice）画的题目里生效：选择题在两边的题号、标题和题干选项一模一样
 * （题内偏移对得上），解析、统计都排在题干后面；别的题型两边的组件不同，偏移未必对得上，不画、不标。
 * 鼠标离开这个 WebView（移到工具栏、窗口外）或窗口失焦后，悬停类按键都不再生效。
 */
(function () {
  "use strict";

  if (location.hostname !== "spa.fenbi.com") return;
  var CSSApi = typeof CSS !== "undefined" ? CSS : null;
  if (!CSSApi || !CSSApi.highlights || typeof Highlight !== "function") return;
  var source = window.__fenbiSettings;
  if (!source) return;
  var invoke = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
  /* 快捷键表（toolbar/shortcuts.js，lib.rs 拼在这个脚本前面）。 */
  var KEYS = window.__fenbiKeys;
  if (!KEYS) return;
  var MAC = KEYS.isMac();

  /* 做题页：2026-11-28 在真实页面上核实过的两种地址（spa.fenbi.com），加上练习的解析页。
   *   /ti/exam/exercise/<id>   练习（从「练习历史 → 继续做题」进入）
   *   /ti/exam/solution/<id>   这份练习的解析页：交卷后站点 navigate(["exam/solution", key])，key 和练习页同一个
   *                            （2026-11-29 读站点脚本核实），所以算同一份练习「exercise:<id>」
   *   /ti/memorize/<id>        背题
   * 路径必须正好是一个 id（字母、数字、_、-，最长 64；允许结尾的 /，查询串不看）。/tiku 下的旧做题页没有核实，不写。
   * 这是 marks.rs 的 practice_of 同一条规则的页面侧副本（Rust 那边才是权威，按调用方地址认定练习），
   * tests/fixtures/practice-urls.json 锁住两边一致。存标记时「exercise:<id>」「memorize:<id>」分开。 */
  var PRACTICE_PATH = /^\/ti\/(exam\/exercise|exam\/solution|memorize)\/([A-Za-z0-9_-]{1,64})\/?$/;
  /* 解析页上划词只在选择题里生效（见文件头）。 */
  var REVIEW_SCOPE = "app-solution-choice";

  /* 一道题的容器：做题页上每道题一个 <app-ti>，整页是长列表（实测 15 题 15 个）。 */
  var QUESTION_SELECTOR = "app-ti";

  /* 底色上的字色按底色亮度定：浅底用深字、深底用白字（用户把标记颜色调深时字照样读得清，不跟站点主题走）。 */
  var DARK_TEXT = "#1f2328";
  var LIGHT_TEXT = "#ffffff";
  /* 亮度（0.299r + 0.587g + 0.114b，0–255）低于这个就算深底。 */
  var DARK_BACKGROUND = 145;
  /* 每份练习在内存里留几步可撤销的快照。 */
  var UNDO_LIMIT = 20;
  /* 松手标记后按复制键：把刚标的那段塞回选区，最多等这么久等浏览器复制（见 offerCopy）。 */
  var COPY_WAIT_MS = 1000;
  var HOVER_LINE = "underline 2px #e8590c";
  var NAMES = ["fenbi-mark-1", "fenbi-mark-2", "fenbi-mark-3"];
  var HOVER_NAME = "fenbi-mark-hover";
  /* TreeWalker 只看文字节点（NodeFilter.SHOW_TEXT）。 */
  var SHOW_TEXT = 4;
  /* 隔多久看一次：地址变了没有（站点用 pushState 换页不发事件），还有没恢复上的标记要不要再找。 */
  var WATCH_MS = 500;
  var settings = source.get().highlight;
  /* 当前这一页：{ practice, review }（review = 解析页），不在做题页为 null。练习相同、换了页（练习页交卷到解析页）也算换页。 */
  var view = null;
  /* 当前页面的全部标记：{ range, origin, color, spot }。range 是活的 Range（浏览器画它、取它的矩形），
   * origin 是标记时的四个边界，用来认出站点改过节点；color 是颜色下标；
   * spot 是 { q: 第几道题, start, end: 题内文字偏移 }，存盘和站点重绘后恢复用（算不出来时为 null）。 */
  var marks = [];
  /* 存过但还没画上的标记：[题号, 起, 止, 颜色]。题目文字画出来后按偏移恢复；对不上的一直留着（照样存回去），
   * 不因为一次没找到就当成删掉——站点常常先挂空的题目容器、过一会儿才填文字。 */
  var pending = [];
  var groups = null;
  var hoverGroup = null;
  var style = null;
  var hovered = null;
  var pointer = null;
  var hidden = false;
  var pen = 0;
  /* 当前练习（exercise:<id> / memorize:<id>），不在做题页时为 null。 */
  var practice = null;
  /* 这份练习存的标记读回来了没有。 */
  var loaded = false;
  /* 这份练习有还没发出的改动（读回来之前、过渡中、上一笔写还在路上时的改动都先记在这里）。
   * 发的时候按页面此刻的标记算整份，所以在路上时连改几次只发最新的那一份。换练习时清掉。 */
  var dirty = false;
  /* 有一笔写在路上（不管是哪份练习的）：回执到了（成功、失败、被拒都算）才发下一笔。 */
  var writing = false;
  /* 在路上的那笔写结算（回执到了，不管结果）时兑现。读档要等它：否则回到同一份练习时，
   * 读档可能先于这笔写到 Rust，读回它正要删掉的旧标记，下一笔整份写又把旧标记写回去。 */
  var writeSettled = Promise.resolve();
  /* 在路上的那笔写是哪份练习的：只有读同一份练习时才要等它。 */
  var writingPractice = null;
  var loadRun = 0;
  var loadFailed = false;
  /* Rust 那边的存储代次：读回来时拿到，写入时带上；「清除全部」后 Rust 推来新代次。 */
  var generation = 0;
  var lastPath = null;
  /* known：地址还没变时最后一次看到的题目容器（每次题目有增删、而地址还是上次那个时更新，过渡中也照样更新）。
   * 换练习时其中还挂在页面上的就是上一页的（stale）。它们全部卸下、或出现了不在这里面的新题目之前，
   * 算「过渡中」（waiting）：不恢复、不标、不删改、不写。新题目出现后旧的还没卸下时，旧的不算题目。
   * 站点在改地址的同一刻就换好了题目（换练习前没来得及看一眼）时，换上的不在 known 里，不会被当成旧的。
   * 过渡中也要记：A 换视图的过渡里 A 新视图的题目挂上了、页面还没检查，地址又先切到 B 时，
   * 这些题目是上一页的；不记下来就会被当成 B 的，B 的存档画到它们上面，在上面清本题会删掉 B 的存档（WP-91）。 */
  var known = [];
  var stale = null;
  var waiting = false;
  /* 题目里的节点或文字变过（MutationObserver）。待恢复的只在变过之后才重新找，免得每 500ms 扫一遍文字节点。 */
  var observer = null;
  var domChanged = true;
  /* 本次左键手势：按下时的选区边界。松手时选区和它不一样，才是这次拖出来的。 */
  var press = null;
  var suppressClick = false;
  /* 撤销栈：每一步只记这一步实际改了哪些记录（records() 的格式，只有数字）：{ added, removed }。
   * 不存整份快照：读档回执晚于这一步时，快照里没有读回来的旧记录，回到快照会把它们一起删掉（PR #22 第 1 轮 #1）。
   * 只属于当前练习，换练习、清除全部时清空。 */
  var undoStack = [];
  /* 松手即标记时刚标上的那段（Range）：之后按系统复制键时塞回选区让浏览器原生复制。下次按下鼠标、换页、清除时忘掉。 */
  var copyable = null;

  /* 地址 → { practice, review }；解析页在设置里关了「解析页显示标记」时不算。 */
  function pageOf(path) {
    var match = PRACTICE_PATH.exec(path);
    if (!match) return null;
    var review = match[1] === "exam/solution";
    if (review && !settings.review) return null;
    return { practice: (match[1] === "memorize" ? "memorize:" : "exercise:") + match[2], review: review };
  }

  function practiceOf(path) {
    var page = pageOf(path);
    return page ? page.practice : null;
  }

  function onPracticePage() {
    return !!pageOf(location.pathname);
  }

  function samePage(a, b) {
    return a === b || (!!a && !!b && a.practice === b.practice && a.review === b.review);
  }

  /* 这道题能不能画、能不能标：解析页上只认选择题。 */
  function usable(question) {
    return !view || !view.review || !!(question && question.querySelector && question.querySelector(REVIEW_SCOPE));
  }

  /* 换练习后还在过渡中时也不算生效：页面上的题目还是上一份练习的。 */
  function active() {
    return source.ready() && settings.enabled && onPracticePage() && !waiting;
  }

  function remembering() {
    return !!(settings.enabled && settings.remember && invoke);
  }

  function call(command, args) {
    try {
      return Promise.resolve(invoke(command, args));
    } catch (e) {
      return Promise.reject(e);
    }
  }

  /* 在工具栏上回一句固定提示（toolbar.rs 的 PAGE_HINTS）。只是回应，失败了不影响操作本身，静默忽略。 */
  function hint(kind, value) {
    if (!invoke) return;
    call("page_hint", { kind: kind, value: value || 0 }).then(null, function () {});
  }

  /* ── 画 ─────────────────────────────────────────────── */

  /* 隐藏（或关掉划词）时整条样式清空：几组高亮照旧登记着，只是没有样式就不画。
   * 不能用 CSS.highlights.delete 拿掉登记：WKWebView 拿掉登记后不重画这些文字，标记一直留在屏幕上，
   * 按 V 看起来就是「不生效」（WP-84 第 6 点的根因，2026-11-29 在应用内核里实测：登记表从 4 组变成 0 组，底色不消失；
   * 改写这条样式立刻重画）。 */
  function textOn(color) {
    var hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color || "");
    if (!hex) return DARK_TEXT;
    var luma = 0.299 * parseInt(hex[1], 16) + 0.587 * parseInt(hex[2], 16) + 0.114 * parseInt(hex[3], 16);
    return luma < DARK_BACKGROUND ? LIGHT_TEXT : DARK_TEXT;
  }

  function paintStyle() {
    if (!style) return;
    if (!settings.enabled || hidden) {
      style.textContent = "";
      return;
    }
    var css = "";
    for (var i = 0; i < NAMES.length; i++) {
      css +=
        "::highlight(" + NAMES[i] + ") { background-color: " + settings.colors[i] +
        "; color: " + textOn(settings.colors[i]) + "; }\n";
    }
    css += "::highlight(" + HOVER_NAME + ") { text-decoration: " + HOVER_LINE + "; }\n";
    style.textContent = css;
  }

  /* 显示 / 隐藏只改样式（见 paintStyle）；几组高亮第一次标记时登记一次，之后一直登记着。 */
  function applyVisibility() {
    if (!groups) return;
    paintStyle();
  }

  function setHidden(value) {
    hidden = value;
    if (hidden) setHovered(null);
    applyVisibility();
    hint(hidden ? "marksHidden" : "marksShown");
  }

  function ensureRegistered() {
    if (groups) return;
    groups = [];
    for (var i = 0; i < NAMES.length; i++) groups.push(new Highlight());
    hoverGroup = new Highlight();
    hoverGroup.priority = 1;
    for (var j = 0; j < NAMES.length; j++) CSSApi.highlights.set(NAMES[j], groups[j]);
    CSSApi.highlights.set(HOVER_NAME, hoverGroup);
    try {
      style = document.createElement("style");
      style.setAttribute("data-fenbi-wrapper", "highlight");
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {}
    paintStyle();
  }

  function setHovered(mark) {
    if (hovered === mark) return;
    hovered = mark;
    if (!hoverGroup) return;
    hoverGroup.clear();
    if (mark) hoverGroup.add(mark.range);
  }

  /* ── 题内偏移 ─────────────────────────────────────────── */

  /* 页面上的题目，按顺序。换练习后新题目出现、旧题目还没卸下的那一会儿，旧的不算。 */
  function questions() {
    var all = document.querySelectorAll(QUESTION_SELECTOR);
    if (!stale) return all;
    return Array.prototype.filter.call(all, function (el) {
      return stale.indexOf(el) < 0;
    });
  }

  function closestQuestion(node) {
    var el = node && node.nodeType === 1 ? node : node && node.parentElement;
    return el && el.closest ? el.closest(QUESTION_SELECTOR) : null;
  }

  function textNodes(root) {
    var walker = document.createTreeWalker(root, SHOW_TEXT);
    var nodes = [];
    for (var node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node);
    return nodes;
  }

  /* 边界（container, offset）落在文字节点 text 的前面吗：元素边界指的是「第 offset 个子节点之前」。 */
  function boundaryBefore(container, offset, text) {
    var child = container.childNodes[offset];
    if (child) return child === text || child.contains(text) || !!(child.compareDocumentPosition(text) & 4);
    return !container.contains(text) && !!(container.compareDocumentPosition(text) & 4);
  }

  /* 边界在 root 的文字里是第几个字符。只用文字节点的长度，不取文字。 */
  function offsetIn(root, container, offset) {
    var total = 0;
    var nodes = textNodes(root);
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      if (container === node) return total + offset;
      if (container.nodeType === 1 && boundaryBefore(container, offset, node)) return total;
      total += node.length;
    }
    return container.nodeType === 1 ? total : -1;
  }

  function spotOf(range) {
    var root = closestQuestion(range.startContainer);
    if (!root) return null;
    var q = Array.prototype.indexOf.call(questions(), root);
    var start = offsetIn(root, range.startContainer, range.startOffset);
    var end = offsetIn(root, range.endContainer, range.endOffset);
    if (q < 0 || start < 0 || end <= start) return null;
    return { q: q, start: start, end: end };
  }

  /* 按题内偏移在 root 里重建 Range；文字比偏移短（站点改了这道题）就返回 null。
   * nodes 是 root 里的文字节点（同一道题的多条标记共用一份，不必每条都扫一遍）。 */
  function rangeAt(nodes, start, end) {
    var total = 0;
    var from = null;
    var to = null;
    for (var i = 0; i < nodes.length && !to; i++) {
      var length = nodes[i].length;
      if (!from && start < total + length) from = [nodes[i], start - total];
      if (from && end <= total + length) to = [nodes[i], end - total];
      total += length;
    }
    if (!from || !to) return null;
    var range = document.createRange();
    range.setStart(from[0], from[1]);
    range.setEnd(to[0], to[1]);
    return range;
  }

  function sameSpot(a, record) {
    return !!a && a.q === record[0] && a.start === record[1] && a.end === record[2];
  }

  /* ── 标记的增删 ───────────────────────────────────────── */

  function addMark(range, color, spot) {
    ensureRegistered();
    var mark = {
      range: range,
      origin: {
        startContainer: range.startContainer,
        startOffset: range.startOffset,
        endContainer: range.endContainer,
        endOffset: range.endOffset,
      },
      color: color,
      spot: spot,
    };
    marks.push(mark);
    groups[color].add(range);
    return mark;
  }

  function removeMark(mark) {
    var at = marks.indexOf(mark);
    if (at < 0) return;
    marks.splice(at, 1);
    groups[mark.color].delete(mark.range);
    if (hovered === mark) setHovered(null);
  }

  function clearLive() {
    for (var i = marks.length - 1; i >= 0; i--) removeMark(marks[i]);
  }

  function nextColor(mark) {
    groups[mark.color].delete(mark.range);
    mark.color = (mark.color + 1) % NAMES.length;
    groups[mark.color].add(mark.range);
  }

  function sameRange(a, b) {
    return (
      a.startContainer === b.startContainer &&
      a.startOffset === b.startOffset &&
      a.endContainer === b.endContainer &&
      a.endOffset === b.endOffset
    );
  }

  /* ── 存与读 ─────────────────────────────────────────── */

  function records() {
    var list = [];
    for (var i = 0; i < marks.length; i++) {
      var spot = marks[i].spot;
      if (spot) list.push([spot.q, spot.start, spot.end, marks[i].color]);
    }
    for (var j = 0; j < pending.length; j++) {
      var known = false;
      for (var k = 0; k < list.length && !known; k++) known = sameSpot({ q: list[k][0], start: list[k][1], end: list[k][2] }, pending[j]);
      if (!known) list.push(pending[j]);
    }
    return list;
  }

  /* 把一批记录并进待恢复的（和画着的、已在待恢复里的重复就跳过）。
   * 跳过的那条是读档回来之前用户在同一位置新标的盖住了它：把它补进最早那一步「加了这个位置」的撤销记录里，
   * 当作那一步删掉的——撤到那一步时放回存档里的原记录（原色），不会因为「这一步加的拿掉」就把这个位置清空、
   * 写出空列表删掉整份存档（PR #22 第 2 轮审查 #1）。 */
  function merge(list) {
    for (var i = 0; list && i < list.length; i++) {
      var record = list[i];
      if (!validRecord(record)) continue;
      var known = false;
      for (var j = 0; j < marks.length && !known; j++) known = sameSpot(marks[j].spot, record);
      for (var k = 0; k < pending.length && !known; k++) known = sameSpot({ q: pending[k][0], start: pending[k][1], end: pending[k][2] }, record);
      if (!known) pending.push(record.slice());
      else keepAsBaseline(record);
    }
  }

  function atSpot(list, record) {
    return list.some(function (r) {
      return r[0] === record[0] && r[1] === record[1] && r[2] === record[2];
    });
  }

  function keepAsBaseline(record) {
    for (var i = 0; i < undoStack.length; i++) {
      var change = undoStack[i];
      if (atSpot(change.added, record) && !atSpot(change.removed, record)) {
        change.removed.push(record.slice());
        return;
      }
    }
  }

  /* 记下「这份练习改过了」，能发就发。 */
  function save() {
    if (!practice || !remembering()) return;
    dirty = true;
    flush();
  }

  function sameRecord(a, b) {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  }

  /* list 里有、other 里没有的记录。 */
  function without(list, other) {
    return list.filter(function (record) {
      return !other.some(function (o) {
        return sameRecord(record, o);
      });
    });
  }

  /* 做一步改动（edit 返回真值才算动过），把这一步前后记录的差压进撤销栈（只留最近 UNDO_LIMIT 步）。
   * 算不出题号的标记不在记录里，差是空的就不进栈：撤销键不会撤一步看不出变化的。 */
  function step(edit) {
    var before = records();
    var changed = edit();
    if (!changed) return changed;
    var after = records();
    var change = { added: without(after, before), removed: without(before, after) };
    if (change.added.length || change.removed.length) {
      undoStack.push(change);
      if (undoStack.length > UNDO_LIMIT) undoStack.shift();
    }
    return changed;
  }

  /* 撤掉一条记录：画着的就摘掉，还在待恢复里的就拿掉。 */
  function dropRecord(record) {
    for (var i = marks.length - 1; i >= 0; i--) {
      var mark = marks[i];
      if (sameSpot(mark.spot, record) && mark.color === record[3]) return removeMark(mark);
    }
    pending = pending.filter(function (p) {
      return !sameRecord(p, record);
    });
  }

  /* 回到上一步：只逆转这一步自己的改动——拿掉它加的、放回它删的（按偏移重新画上），照常走写盘。
   * 这一步之外的记录（例如这一步之后才读回来的存档）原样不动。
   * 算不出题号的标记（站点改版、页面上没有题目容器）不在记录里，撤销不动它们。 */
  function undo() {
    var change = undoStack.pop();
    change.added.forEach(dropRecord);
    change.removed.forEach(function (record) {
      pending.push(record.slice());
    });
    resolvePending();
    save();
  }

  /* 把这份练习此刻的整份标记写给 Rust，带上发起时的练习键和代次。同一时间最多一笔在路上：
   * 回执到了再看还有没有没发出的改动，有就按最新整份再发一笔（中间连改几次也只发一笔，不会有回执乱序覆盖）。
   *   - 被 moved 拒（请求在路上时站点换了练习）：那一份丢掉，不留不重试；换练习时 dirty 已经清掉，
   *     之后的 dirty 只会是新练习（或回来之后）的改动，照常发。
   *   - 写失败（超限、磁盘）：页面上的标记照旧留着，Rust 在工具栏上提示；下一次改动按整份再写，没存上的一起带上。
   *   - 代次过时（刚清除全部）：作废，Rust 推来的清除已经处理了页面。
   * 存档还没读回来、过渡中（题目还是上一份练习的）、地址已经换了而还没 sync 时都先不发，dirty 留着；
   * 读回来、过渡结束时主动发出（load 和 sync 里调这里），不等下一次改动。 */
  function flush() {
    if (!dirty || writing || !loaded || waiting || !practice || !remembering()) return;
    if (practiceOf(location.pathname) !== practice) return;
    dirty = false;
    writing = true;
    writingPractice = practice;
    var done = function () {
      writing = false;
      flush();
    };
    writeSettled = call("write_practice_marks", { practice: practice, generation: generation, marks: records() }).then(done, done);
  }

  function validRecord(record) {
    if (!record || record.length !== 4) return false;
    for (var i = 0; i < 4; i++) {
      if (typeof record[i] !== "number" || record[i] < 0 || record[i] % 1) return false;
    }
    return record[1] < record[2] && record[3] < NAMES.length;
  }

  /* 读回这份练习存的标记：请求带上练习键，Rust 按当前地址认练习、不一致就拒；回 [代次, 实际读的练习, 标记]，
   * 读的不是这份就不用。磁盘存档就是这份练习的真相：没有没发出的改动时，界面就是读回来的这些；
   * 读回来之前就标了（dirty）时，新标的和存着的按位置合并后整份写回（读回来之前看不到存着的，不能当成删了）。
   * 读失败就不写，免得盖掉存着的，下一次 watch 再读。回来时已经换了练习、或中间清除过全部（loadRun 变了），这次结果作废。
   * 在路上的那笔写正是这份练习的，就先等它结算再读（见 writeSettled），读回的才是这笔写之后的存档。 */
  function load(id) {
    var run = ++loadRun;
    loadFailed = false;
    var skipped = {};
    var reading =
      writing && writingPractice === id
        ? writeSettled.then(function () {
            if (run !== loadRun || practice !== id) return skipped;
            return call("read_practice_marks", { practice: id });
          })
        : call("read_practice_marks", { practice: id });
    reading.then(function (reply) {
      if (reply === skipped) return;
      if (run !== loadRun || practice !== id || practiceOf(location.pathname) !== id) return;
      if (!reply || typeof reply[0] !== "number" || reply[1] !== id) {
        loadFailed = true;
        return;
      }
      generation = reply[0];
      loaded = true;
      merge(reply[2]);
      resolvePending();
      flush();
    }, function () {
      if (run === loadRun && practice === id) loadFailed = true;
    });
  }

  /* 换了练习（或离开做题页）：清掉页面上的标记，读新练习存的。
   * 地址变之前看到的题目还挂在页面上，那些是上一页的：先进入过渡，等它们卸下或新题目出现。 */
  /* samePath：地址没变，只是设置换了（开关「解析页显示标记」）：页面上的题目就是这一页的，不进过渡。
   * 同一份练习换视图（练习页 ↔ 解析页，练习键不变）：页面此刻的整份标记（画着的 + 没画上的）就是这份练习最新的真相，
   * 连同「还有没发出的改动」一起带到新视图（carry），代次不变、不重新读档——在路上那笔写的回执还没到时，
   * 读回来的是那笔之前的旧快照，会丢掉之后新标的、复活之后删掉的（WP-87 #1）。带过来的改动照旧单飞：
   * 等在路上那笔结算后再按这份整份写出。「清除全部」会清掉带过来的这份（见 __fenbiClearMarks），旧代次的不会再写回。
   * 换视图前存档还没读回来时，带过来的只是读回前新标的，照旧读档合并。 */
  /* 上一次换页还在过渡中（unsettled）又换了：这期间挂上的题目可能和地址变化落在同一个任务里，
   * 观察器回调交付时地址已是新的，没被记进 known（WP-94）。此刻挂着的题目归属说不清，全部当上一页的，
   * 等新题目出现再算换好——宁可晚画，也不能把这一页的存档画到、写到上一页的题目上。
   * 没在过渡中时照旧只把 known 里的当旧的：站点改地址的同一刻换好题目是常态（见 #2 的测试）。 */
  function switchPractice(nextView, samePath) {
    var next = nextView ? nextView.practice : null;
    var unsettled = waiting;
    var carry = next && next === practice && remembering() ? { records: records(), dirty: dirty, loaded: loaded } : null;
    if (next !== practice) undoStack = [];
    copyable = null;
    clearLive();
    pending = [];
    view = nextView;
    practice = next;
    dirty = false;
    loadRun++;
    loadFailed = false;
    stale = null;
    waiting = false;
    var old = samePath
      ? []
      : unsettled
        ? Array.prototype.slice.call(document.querySelectorAll(QUESTION_SELECTOR))
        : known.filter(function (el) {
            return el.isConnected;
          });
    if (next && old.length) {
      stale = old;
      waiting = true;
    }
    domChanged = true;
    if (carry) {
      pending = carry.records;
      dirty = carry.dirty;
      loaded = carry.loaded;
    } else {
      loaded = !(next && remembering());
    }
    if (!loaded) load(next);
  }

  function rememberQuestions() {
    known = Array.prototype.slice.call(document.querySelectorAll(QUESTION_SELECTOR));
  }

  /* 过渡中：上一页的题目全部卸下，或出现了不是上一页的题目，就算换好了。 */
  function settle() {
    if (!stale) return;
    stale = stale.filter(function (el) {
      return el.isConnected;
    });
    if (!stale.length) {
      stale = null;
      waiting = false;
    } else if (questions().length) {
      waiting = false;
    }
    if (!waiting) rememberQuestions();
  }

  /* 把存着的标记按偏移画上去。题目或文字还没画出来、偏移对不上的都留着，等题目里的节点变了再找；
   * 不写盘：一次没找到不代表删了，写空会把存档抹掉。和已有标记重复的直接去掉（存的内容不变）。
   * 同一道题的文字节点只扫一遍，多条标记共用。 */
  function resolvePending() {
    if (!pending.length || !active()) return;
    var all = questions();
    var index = {};
    var keep = [];
    for (var i = 0; i < pending.length; i++) {
      var record = pending[i];
      var root = all[record[0]];
      var duplicate = false;
      for (var j = 0; j < marks.length && !duplicate; j++) duplicate = sameSpot(marks[j].spot, record);
      if (duplicate) continue;
      if (root && !usable(root)) root = null;
      if (root && !index[record[0]]) index[record[0]] = textNodes(root);
      var range = root ? rangeAt(index[record[0]], record[1], record[2]) : null;
      if (range) addMark(range, record[3], { q: record[0], start: record[1], end: record[2] });
      else keep.push(record);
    }
    pending = keep;
  }

  /* 站点换页或把题目节点换掉之后，范围就失效了。活 Range 在节点被摘时会把边界挪到父节点，
   * 范围不一定塌、两端也还在文档里，所以拿标记时记下的边界比对：边界变了就算失效。
   * 失效的标记退回「待恢复」，等站点画出新节点后按偏移重新画上；算不出偏移的直接丢掉。 */
  function prune() {
    for (var i = marks.length - 1; i >= 0; i--) {
      var mark = marks[i];
      if (
        !sameRange(mark.range, mark.origin) ||
        mark.range.collapsed ||
        !mark.origin.startContainer.isConnected ||
        !mark.origin.endContainer.isConnected
      ) {
        removeMark(mark);
        if (mark.spot) pending.push([mark.spot.q, mark.spot.start, mark.spot.end, mark.color]);
        domChanged = true;
      }
    }
  }

  /* 题目里的节点或文字有没有变：变动落在某道题里，或增删的节点本身是（或含有）题目容器。 */
  function touchesQuestion(nodes) {
    for (var i = 0; nodes && i < nodes.length; i++) {
      var node = nodes[i];
      if (!node || node.nodeType !== 1) continue;
      if (node.closest && node.closest(QUESTION_SELECTOR) === node) return true;
      if (node.querySelector && node.querySelector(QUESTION_SELECTOR)) return true;
    }
    return false;
  }

  /* 题目里有变动：记下来（待恢复的、过渡中的下次再看）；地址还是上次那个时顺便记下现在的题目容器。 */
  function watchDom() {
    if (observer || typeof MutationObserver !== "function") return;
    observer = new MutationObserver(function (list) {
      var relevant = false;
      for (var i = 0; i < list.length && !relevant; i++) {
        var record = list[i];
        relevant = !!closestQuestion(record.target) || touchesQuestion(record.addedNodes) || touchesQuestion(record.removedNodes);
      }
      if (!relevant) return;
      domChanged = true;
      if (location.pathname === lastPath) rememberQuestions();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }

  /* 每次操作、鼠标移动、滚动、前进后退时先跑一遍；站点用 pushState 换页不发事件，watch 定时补上。
   * 收到最新设置之前什么都不做。重新找待恢复的、看过渡有没有结束，都只在题目里的节点变过之后做
   * （没有 MutationObserver 时每次都做）。 */
  function sync() {
    if (!source.ready()) return;
    watchDom();
    var samePath = location.pathname === lastPath;
    lastPath = location.pathname;
    var next = pageOf(location.pathname);
    if (!samePage(next, view)) switchPractice(next, samePath);
    if (!observer) domChanged = true;
    if (domChanged) settle();
    if (!waiting && (!observer || !samePath)) rememberQuestions();
    prune();
    if (domChanged && active()) {
      domChanged = false;
      resolvePending();
    }
    flush();
    if (loadFailed && practice && !loaded && remembering() && !waiting) load(practice);
  }

  /* ── 操作 ─────────────────────────────────────────────── */

  /* 鼠标下面的那一处标记；有重叠时取后标的那处（画在上面）。 */
  function markAt(x, y) {
    for (var i = marks.length - 1; i >= 0; i--) {
      var rects = marks[i].range.getClientRects();
      for (var j = 0; j < rects.length; j++) {
        var r = rects[j];
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return marks[i];
      }
    }
    return null;
  }

  function markAtPointer() {
    return pointer ? markAt(pointer.x, pointer.y) : null;
  }

  function selectedRange() {
    var selection = window.getSelection ? window.getSelection() : null;
    if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
    var range = selection.getRangeAt(0);
    return range.collapsed ? null : { selection: selection, range: range };
  }

  /* 一处标记只能属于一道题，否则「清当前题」会误删或删不掉：起点要落在某道题里，
   * 终点在同一道题里。全选这类两端都在题外的选区也不算。页面上认不出题目容器
   * （站点改版）时不做这道检查（这时的标记算不出题号，不存盘）。
   * 换练习后新题目已经出来、旧题目还没卸下时，旧题目不算题目（和恢复用的 questions() 同一套）：在上面拖选放行、不标、不写。 */
  function withinOneQuestion(range) {
    if (!document.querySelector(QUESTION_SELECTOR)) return !(view && view.review);
    var question = closestQuestion(range.startContainer);
    if (!question || question !== closestQuestion(range.endContainer) || !usable(question)) return false;
    return !stale || stale.indexOf(question) < 0;
  }

  /* 把选区标成当前笔色；选区正好是已有的一处就不重复标（按键模式下给它换色）。
   * 标完取消选区，否则站点的蓝色选中态盖在底色上面，看不见标的是什么颜色。 */
  function markPicked(picked, recolorSame) {
    if (!withinOneQuestion(picked.range)) return false;
    var existing = null;
    for (var i = 0; i < marks.length; i++) {
      if (sameRange(marks[i].range, picked.range)) existing = marks[i];
    }
    step(function () {
      if (!existing) addMark(picked.range.cloneRange(), pen, spotOf(picked.range));
      else if (recolorSame) nextColor(existing);
      return true;
    });
    picked.selection.removeAllRanges();
    save();
    return true;
  }

  /* 按键模式的标记键：有选区就标；没有选区时给鼠标下面那一处换色。 */
  function markByKey() {
    var picked = selectedRange();
    if (picked) return markPicked(picked, true);
    var under = markAtPointer();
    if (!under) return false;
    step(function () {
      nextColor(under);
      return true;
    });
    save();
    return true;
  }

  /* 「当前题」= 鼠标所在的那道题（<app-ti>）。鼠标不在任何一道题上、或已经离开内容区就不动。
   * 只有指针命中具体某道题，才删这道题存着的标记。页面上一个 <app-ti> 都没有（站点改版，或题目还没画出来）时
   * 只清掉本页画着的、不写盘：存档里的那些用户看不见，不能被一键抹掉，题目画出来后照常恢复。
   * 返回清掉了几处（0 = 没动）。没有题目容器时清掉的标记算不出题号、不在撤销记录里，这一下不进撤销栈。 */
  function clearQuestion() {
    if ((!marks.length && !pending.length) || !pointer) return 0;
    if (!questions().length) {
      var live = marks.length;
      clearLive();
      return live;
    }
    var question = closestQuestion(pointerTarget());
    if (!question || !usable(question)) return 0;
    var q = Array.prototype.indexOf.call(questions(), question);
    var removed = step(function () {
      var count = 0;
      for (var i = marks.length - 1; i >= 0; i--) {
        if (question.contains(marks[i].range.startContainer)) {
          removeMark(marks[i]);
          count++;
        }
      }
      var waitingCount = pending.length;
      pending = pending.filter(function (record) {
        return record[0] !== q;
      });
      return count + waitingCount - pending.length;
    });
    if (removed) {
      copyable = null;
      save();
    }
    return removed;
  }

  /* 鼠标指着的元素。 */
  function pointerTarget() {
    return pointer && document.elementFromPoint ? document.elementFromPoint(pointer.x, pointer.y) : null;
  }

  /* 正在打字（文本框、可编辑区域）、在站点弹层里：判断和题目快捷键共用 shortcuts.js 的同一份。 */
  var typing = KEYS.typing;
  var inLayer = KEYS.inLayer;

  /* 右键真的点在这处标记所在的题目文字上：命中的元素在同一个 <app-ti> 里，且不在弹层里。
   * 只按坐标找标记的话，盖在标记上面的弹层按钮被右键时会删掉背后的标记。 */
  function pointsAtMark(e, mark) {
    var target = e.target && e.target.nodeType ? e.target : null;
    if (!target && document.elementFromPoint) target = document.elementFromPoint(e.clientX, e.clientY);
    if (!target || inLayer(target)) return false;
    var question = closestQuestion(mark.range.startContainer);
    return !question || question.contains(target);
  }

  /* 鼠标指着草稿纸或弹层：作用在「鼠标下面」的按键（清本题、标记键、撤销）让给它，不动、不拦。 */
  function pointerInLayer() {
    var target = pointerTarget();
    return !!target && inLayer(target);
  }

  /* 松手即标记会立刻清掉选区（让底色露出来），于是系统复制键复制不到东西。按下系统复制键、此刻没有选区、
   * 刚标的那段还挂在页面上时，在捕获阶段把它塞回选区、不 preventDefault，让浏览器照常复制；下一拍再清掉选区。
   * 时序假设：系统复制键的 keydown 先到页面（捕获阶段的 window 监听最先），之后浏览器 / 系统菜单才按「此刻的选区」复制。
   * 不读文字：只是把 Range 交还给选区，复制由浏览器自己做。 */
  function offerCopy() {
    var range = copyable;
    if (!range || range.collapsed || !range.startContainer.isConnected || !range.endContainer.isConnected) return;
    var selection = window.getSelection ? window.getSelection() : null;
    if (!selection || (selection.rangeCount && !selection.isCollapsed)) return;
    var placed = range.cloneRange();
    selection.removeAllRanges();
    selection.addRange(placed);
    /* 什么时候把选区收回去：等浏览器真的复制了（copy 事件）再收。macOS 上 ⌘C 先进页面的 keydown，
     * 页面没拦时 WKWebView 再把它交回菜单栏的「复制」，菜单的复制命令要绕 UI 进程一圈才回到页面，
     * 下一拍（setTimeout 0）就收选区可能赶在它前面，复制到的是空的。没等到 copy（例如别的脚本拦了）就 1 秒后收。
     * 只收自己放回的那个选区：等的这段时间里用户又选了别的（⌥ 拖选、双击选词），就不动它。 */
    var done = false;
    function release() {
      if (done) return;
      done = true;
      document.removeEventListener("copy", onCopy, true);
      clearTimeout(fallback);
      if (selection.rangeCount === 1 && sameRange(selection.getRangeAt(0), placed)) selection.removeAllRanges();
    }
    function onCopy() {
      setTimeout(release, 0);
    }
    document.addEventListener("copy", onCopy, true);
    var fallback = setTimeout(release, COPY_WAIT_MS);
  }

  /* 撤销键：没得撤时回一句「没有可以撤销的标记」，但不拦键（让给页面上别的撤销）。 */
  function onUndoKey() {
    if (!undoStack.length) {
      hint("nothingToUndo");
      return false;
    }
    undo();
    copyable = null;
    hint("markUndone");
    return true;
  }

  /* 隐藏时按键模式的标记键：有选区就取消隐藏、照常标上；没有选区不动（看不见的标记不换色）。 */
  function markWhileHidden() {
    var picked = selectedRange();
    if (!picked || !withinOneQuestion(picked.range)) return false;
    setHidden(false);
    return markPicked(picked, true);
  }

  /* 只认用户真的按的键：页面脚本造的键盘事件不能借划词去清本题、隐藏或改存档。 */
  function onKeyDown(e) {
    if (!e.isTrusted || e.defaultPrevented || e.isComposing || e.repeat) return;
    sync();
    if (!active() || typing(e) || inLayer(e.target) || inLayer(document.activeElement)) return;
    if (KEYS.hits(e, MAC ? "Meta+KeyC" : "Ctrl+KeyC")) {
      offerCopy();
      return;
    }

    var keys = KEYS.bindings(source.get(), MAC);
    var done = false;
    if (KEYS.hits(e, keys.toggleMarks)) {
      setHidden(!hidden);
      done = true;
    } else if (settings.mode === "key" && KEYS.hits(e, keys.markKey)) {
      if (pointerInLayer()) return;
      done = hidden ? markWhileHidden() : markByKey();
    } else if (hidden) {
      return;
    } else if (KEYS.hits(e, keys.nextColor)) {
      pen = (pen + 1) % NAMES.length;
      hint("penColor", pen);
      done = true;
    } else if (KEYS.hits(e, keys.clearQuestion)) {
      if (pointerInLayer()) return;
      var cleared = clearQuestion();
      if (cleared) hint("questionCleared", cleared);
      done = cleared > 0;
    } else if (KEYS.hits(e, keys.undoMark)) {
      if (pointerInLayer()) return;
      done = onUndoKey();
    }
    if (done) {
      e.preventDefault();
      if (!hidden) setHovered(markAtPointer());
    }
  }

  function boundaries() {
    var picked = selectedRange();
    if (!picked) return null;
    var r = picked.range;
    return [r.startContainer, r.startOffset, r.endContainer, r.endOffset];
  }

  /* Shift+右键按在一处标记上（换色手势）：拦下这次 mousedown 的默认行为。否则 WebKit 把 Shift+按下当成
   * 「把选区延伸到这里」，从上一次单击的位置拉出一片原生选区（WKWebView 实测）。别的按下都不拦。 */
  function onMouseDown(e) {
    copyable = null;
    if (e.button === 2) {
      if (!e.shiftKey) return;
      sync();
      if (!active() || hidden) return;
      var mark = markAt(e.clientX, e.clientY);
      if (mark && pointsAtMark(e, mark)) e.preventDefault();
      return;
    }
    if (e.button !== 0) return;
    suppressClick = false;
    press = { before: boundaries() };
  }

  /* 松手即标记：只标这次按下到松开之间拖出来的选区。按下前就有、没变过的选区（比如站点的按钮用
   * mousedown.preventDefault() 保住了旧选区）不算，那次点击照常交给站点。
   * 标上了就吞掉紧跟着的那次 click：拖选的起止点落在选项上时，
   * 浏览器会在松手后对它们的公共祖先发 click，站点会当成点了选项。
   * 按住 ⌥ / Alt 松手：不标，原生选区留着（只想选字、复制）。标记被隐藏着时照常标上，并取消隐藏。 */
  function onMouseUp(e) {
    if (e.button !== 0) return;
    var gesture = press;
    press = null;
    sync();
    if (settings.mode !== "release" || !active() || e.altKey || typing(e) || !gesture) return;
    var now = boundaries();
    var before = gesture.before;
    if (!now || (before && before[0] === now[0] && before[1] === now[1] && before[2] === now[2] && before[3] === now[3])) return;
    var picked = selectedRange();
    var range = picked.range.cloneRange();
    var wasHidden = hidden;
    if (!markPicked(picked, false)) return;
    suppressClick = true;
    copyable = range;
    if (wasHidden) setHidden(false);
  }

  function onClick(e) {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  /* 右键点在标记上：删掉这一处（Shift+右键换色），不弹菜单。不在标记上就什么都不做，菜单照常。
   * 处理了就取消选区：macOS 的 WebKit 在发 contextmenu 之前先选中右键处的词（WKWebView 实测，拦不掉），
   * 蓝色选中态会盖在刚换的颜色上（和拖选标完取消选区同一个理由）。 */
  function onContextMenu(e) {
    sync();
    if (!active() || hidden) return;
    var mark = markAt(e.clientX, e.clientY);
    if (!mark || !pointsAtMark(e, mark)) return;
    e.preventDefault();
    e.stopPropagation();
    step(function () {
      if (e.shiftKey) nextColor(mark);
      else removeMark(mark);
      return true;
    });
    var selection = window.getSelection ? window.getSelection() : null;
    if (selection) selection.removeAllRanges();
    save();
    setHovered(markAtPointer());
  }

  function refresh() {
    sync();
    if (marks.length && !hidden) setHovered(markAtPointer());
  }

  function onPointer(e) {
    pointer = { x: e.clientX, y: e.clientY };
    refresh();
  }

  /* 鼠标离开这个 WebView（工具栏是另一个 WebView）或窗口失焦：忘掉指针，
   * 否则内容区还留着键盘焦点，按 Shift+Delete 会清掉鼠标早已不在上面的那道题。 */
  function forgetPointer() {
    pointer = null;
    setHovered(null);
  }

  /* Rust 推来设置（文档提交、加载完成时各一次，之后每次保存一次）：换颜色、开关、记住与否立即生效。
   * 刚打开「记住标记」时先读回存着的再合并写入（和画着的按位置去重）。
   * 刚关掉时作废还在路上的读取，还没恢复上的存档记录也先不管（不画），重新打开时再读。 */
  source.subscribe(function (next) {
    var wasRemembering = remembering();
    settings = next.highlight;
    paintStyle();
    if (!settings.enabled) setHovered(null);
    applyVisibility();
    if (wasRemembering && !remembering()) {
      loadRun++;
      loadFailed = false;
      pending = [];
      loaded = true;
      dirty = false;
    }
    if (!wasRemembering && remembering() && practice) {
      loaded = false;
      dirty = marks.length > 0;
      load(practice);
    }
    domChanged = true;
    sync();
  });

  /* 设置页面点了「清除全部标记」：Rust 已经清掉了文件、把代次加了一。这里清掉画着的、待恢复的、待保存的，
   * 作废还在路上的读取（loadRun），换上新代次——之后的写入只含清除之后新标的；
   * 清除之前发出的写入 Rust 按旧代次拒绝。 */
  window.__fenbiClearMarks = function (next) {
    clearLive();
    undoStack = [];
    copyable = null;
    pending = [];
    dirty = false;
    loadRun++;
    loadFailed = false;
    loaded = true;
    if (typeof next === "number") generation = next;
  };

  /* 站点 pushState 换练习不发事件：定时看一眼地址，变了就 sync（换练习、读存档、恢复），不等鼠标动。
   * 还有没恢复上的标记、或还在过渡中时，题目里的节点变过才再看一次；没读成的存档在这里重读，没发出的改动在这里补发。
   * 地址没变、什么都不用等时只比一次地址。 */
  function watch() {
    if (
      location.pathname !== lastPath ||
      ((pending.length || waiting) && domChanged) ||
      (loadFailed && practice) ||
      (dirty && !writing && loaded && !waiting)
    ) {
      sync();
    }
  }

  var PASSIVE = { capture: true, passive: true };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("mousedown", onMouseDown, true);
  window.addEventListener("mouseup", onMouseUp, PASSIVE);
  window.addEventListener("click", onClick, true);
  window.addEventListener("contextmenu", onContextMenu, true);
  window.addEventListener("mousemove", onPointer, PASSIVE);
  window.addEventListener("scroll", refresh, PASSIVE);
  window.addEventListener("popstate", refresh);
  window.addEventListener(
    "mouseout",
    function (e) {
      if (!e.relatedTarget) forgetPointer();
    },
    PASSIVE
  );
  window.addEventListener("blur", forgetPointer);
  setInterval(watch, WATCH_MS);
  sync();
})();
