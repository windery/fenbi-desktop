/* 粉笔刷题 wrapper —— 题目快捷键、Esc 关弹层、解析默认展开 / 折叠
 *
 * 由 src-tauri/src/lib.rs 拼进 initialization_script（排在 shortcuts.js、init.js、highlight.js 后面），每个粉笔页面都带，
 * 只在 spa.fenbi.com 上生效。这三件事都是「替用户点一下粉笔页面上**已有**的按钮」，这是 WP-84 用户授权的新例外，
 * 理由和范围见 docs/adr/0005：
 *   - 只点站点自己画出来的按钮（收藏、草稿、标记、解析的折叠箭头、答题卡、弹层的关闭 / 退出），不往页面插元素、
 *     不改站点节点；唯一加进页面的是一条 scroll-margin 样式（上一题 / 下一题滚过去时不被顶栏挡住）。
 *   - 只在用户按了快捷键时点；唯一的例外是「答案展开方式」：用户在设置里选了全部展开 / 全部折叠，
 *     进解析页、出现新题时每道题按状态最多点一次它的折叠箭头，用户自己点过的那道（试卷类连同跟着变的整组）不再动；选「跟随粉笔」时完全不碰。
 *   - 不读题目数据（只看按钮在不在、折叠箭头的 class），不调站点接口、不联网、不存任何东西。
 *
 * 题目快捷键（键位在设置页面的「题目快捷键」一组里改，定义在 toolbar/shortcuts.js 的快捷键表，group 是 question）：
 *   收藏、草稿、标记、解析和笔记作用在鼠标指着的那道题（<app-ti>）上。
 *   鼠标没指着任何一道题（或停着没动、页面已经滚过，见 pointing）时，草稿、解析和笔记作用在正在读的那道题上
 *   （readingQuestion，设置里「鼠标没指着题时，用正在读的题」，默认开，2026-11-30 用户授权，WP-165）；
 *   收藏、标记会改账号数据，仍然只认鼠标底下的题。
 *   上一题 / 下一题按阅读位置（视口顶上那道题）滚过去；答题卡点页面底部的答题卡。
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
  /* 鼠标指着的那道题里点哪个按钮（2026-11-29 读站点当日脚本的 app-ti 模板：题号右边一排 li.tool，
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
  var STEP_TARGET_MS = 450;
  /* 鼠标没指着题目时也能作用在正在读的那道题上的动作（草稿、解析、笔记）。 */
  var READING_ACTIONS = { draft: true, solution: true, note: true };
  var EXPAND_MS = 400;
  /* 点了一个折叠箭头后，等它的状态（class）真的变过来再看下一道，最多等这么久（站点改状态可能晚一拍，
   * 试卷类点一道连带改全部：状态没落地就看下一道，会以为下一道还没改、再点一次又翻回去）。 */
  var SETTLE_MAX_MS = 1500;
  var SETTLE_POLL_MS = 60;

  var pointer = null;
  /* 鼠标最后一次真的挪动（坐标变了）和页面最后一次滚动排在第几（同一个计数，比先后）。网页内核在页面滚动、窗口切到前台时会在鼠标原地补发
   * mousemove（坐标不变），那不算用户挪了鼠标。 */
  var events = 0;
  var movedAt = 0;
  var scrolledAt = 0;
  var stepTarget = null;
  /* 上一次按正在读的题操作的那道。收起长题的解析后页面变短，重新算「正在读的题」会换成下一道，再按就收不回来；
   * 所以它还露在屏幕上、用户也没自己滚动或翻题时，接着用它。 */
  var lastReading = null;
  var style = null;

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

  function questionAtPointer() {
    if (!pointer || !document.elementFromPoint) return null;
    var hit = document.elementFromPoint(pointer.x, pointer.y);
    return hit && hit.closest ? hit.closest(QUESTION) : null;
  }

  /* 用户眼下还在用鼠标指题：鼠标在页面里，而且滚动之后真的挪过。鼠标停着不动、页面滚过去（按 J / K、翻页键、
   * 滚轮），鼠标底下早换了一道题，那不是用户指的。 */
  function pointing() {
    return !!pointer && movedAt > scrolledAt;
  }

  function viewHeight() {
    return window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
  }

  /* 正在读的那道题：刚按了上一题 / 下一题、还在滚过去时是滚向的那道；否则是顶栏下方第一道「还露着至少一半」的题
   * （比视口高的长题按露出半屏算）。只剩一条边露在顶栏下面的上一道不算，免得作用到刚读完、已经滚走的题。
   * 一道都不够格（页面上没有题、题还没画出来）就是 null，按键照常交给页面并提示指向题目。 */
  function readingQuestion() {
    if (stepTarget && Date.now() < stepTarget.until && stepTarget.question.isConnected !== false) return stepTarget.question;
    if (lastReading && lastReading.isConnected !== false && shown(lastReading) && inView(lastReading)) return lastReading;
    var height = viewHeight();
    var all = document.querySelectorAll(QUESTION);
    for (var i = 0; i < all.length; i++) {
      var rect = all[i].getBoundingClientRect();
      if (rect.top >= height) return null;
      var visible = Math.min(rect.bottom, height) - Math.max(rect.top, TOP_GAP);
      if (visible <= 0 || !shown(all[i])) continue;
      if (visible >= Math.min(rect.bottom - rect.top, height - TOP_GAP) / 2) return all[i];
    }
    return null;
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

  function ensureStyle() {
    if (style) return;
    try {
      style = document.createElement("style");
      style.setAttribute("data-fenbi-wrapper", "question-actions");
      style.textContent = QUESTION + " { scroll-margin-top: " + TOP_GAP + "px; }";
      (document.head || document.documentElement).appendChild(style);
    } catch (e) {}
  }

  /* 第一块还有内容露在顶栏下方的题目。它也可能还在视口下方。 */
  function readingIndex(all) {
    for (var i = 0; i < all.length; i++) {
      var rect = all[i].getBoundingClientRect();
      if (rect.bottom > TOP_GAP + 1 && rect.bottom > rect.top && shown(all[i])) return i;
    }
    return -1;
  }

  /* 用户自己滚动（滚轮、触摸、拖滚动条、翻页键）或翻题：连按的目标和上一次的「正在读的题」都作废。 */
  function forgetStep() {
    stepTarget = null;
    lastReading = null;
  }

  /* 连按时以正在滚向的题为起点。手动滚动、题目被替换或超过连按间隔后，重新按阅读位置算。 */
  function step(delta) {
    var all = document.querySelectorAll(QUESTION);
    if (!all.length) return false;
    var target;
    if (stepTarget && Date.now() < stepTarget.until && all[stepTarget.index] === stepTarget.question) {
      target = stepTarget.index + delta;
    } else {
      var current = readingIndex(all);
      if (current < 0) current = all.length - 1;
      target = current + delta;
      if (delta < 0 && all[current].getBoundingClientRect().top < TOP_GAP - 4) target = current;
    }
    if (target < 0 || target >= all.length) {
      hint(delta < 0 ? "firstQuestion" : "lastQuestion");
      return false;
    }
    stepTarget = { index: target, question: all[target], until: Date.now() + STEP_TARGET_MS };
    lastReading = null;
    ensureStyle();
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

  function runQuestion(action, current) {
    if (action === "prev") return step(-1);
    if (action === "next") return step(1);
    if (action === "answerCard") return click(document.querySelector(ANSWER_CARD));
    var reading = READING_ACTIONS[action] && current.shortcuts.followReading;
    var question = !reading || pointing() ? questionAtPointer() : null;
    if (question) reading = false;
    else if (reading) {
      question = readingQuestion();
      reading = !!question;
      lastReading = question;
    }
    if (!question) {
      if (document.querySelector(QUESTION)) hint("hoverQuestion");
      return false;
    }
    if (action === "note") return editNote(question);
    var button = question.querySelector(BUTTONS[action]);
    if (action === "solution" && button) {
      userToggled(button);
      /* 按正在读的题点的、箭头又不在视口里：展开 / 收起的变化可能看不见，工具栏回一句（1 展开、0 收起）。 */
      if (reading && !inView(button)) hint("solutionToggled", hasClass(button, COLLAPSED) ? 1 : 0);
    }
    if (!click(button)) return false;
    if (action === "collect") hint("collected");
    if (action === "flag") hint("flagged");
    return true;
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
        !openCloser() && runQuestion(action, current)) {
      e.preventDefault();
      e.stopPropagation();
    } else if ((stepTarget || lastReading) && /^(ArrowUp|ArrowDown|PageUp|PageDown|Home|End|Space)$/.test(e.code)) {
      // 交还给页面的键可能触发原生滚动，即使它绑定了当前不可用的动作。
      forgetStep();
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
  }

  function onPointer(e) {
    if (pointer && (pointer.x !== e.clientX || pointer.y !== e.clientY)) movedAt = ++events;
    pointer = { x: e.clientX, y: e.clientY };
  }

  function onScroll() {
    scrolledAt = ++events;
  }

  /* 鼠标离开这个 WebView（移到工具栏、窗口外）或窗口失焦：忘掉指针，题目快捷键不再作用在早已不指着的那道题上。 */
  function forgetPointer() {
    pointer = null;
  }

  source.subscribe(function () {
    if (!again) expandPass();
  });

  var PASSIVE = { capture: true, passive: true };
  window.addEventListener("wheel", forgetStep, PASSIVE);
  window.addEventListener("touchmove", forgetStep, PASSIVE);
  window.addEventListener("pointerdown", forgetStep, PASSIVE);
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keydown", onKeyDownLate, false);
  window.addEventListener("click", onClick, PASSIVE);
  window.addEventListener("mousemove", onPointer, PASSIVE);
  window.addEventListener("scroll", onScroll, PASSIVE);
  window.addEventListener(
    "mouseout",
    function (e) {
      if (!e.relatedTarget) forgetPointer();
    },
    PASSIVE
  );
  window.addEventListener("blur", forgetPointer);
  setInterval(function () {
    if (!again) expandPass();
  }, EXPAND_MS);
})();
