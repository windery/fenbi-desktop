(function () {
  "use strict";

  var keys = window.__fenbiKeys;
  var invoke = window.__TAURI_INTERNALS__ && window.__TAURI_INTERNALS__.invoke;
  var svgNS = "http://www.w3.org/2000/svg";
  var host = document.createElement("div");
  var bar = document.createElement("div");
  bar.className = "fenbi-toolbar";
  host.appendChild(bar);
  document.body.appendChild(host);

  var revision = -1;
  var requestId = 0;
  var currentState = "loading";
  var hasUpdate = false;
  var settingsOpen = false;
  var practicePage = false;
  var settingsPage = null;
  /* 设置页面（feature-settings.js 画的对话框）：界面只在设置页面开着时有，
   * 数据和保存队列（featureStore）跟着这个工具栏 WebView 活着，关掉设置页面再打开不会丢、不会被旧队列盖掉。
   * 工具栏一启动就读一次：按钮上的快捷键提示和这里的快捷键匹配要按用户改过的键位，每次存下后重画提示。 */
  var features = null;
  var featureStore = window.__fenbiFeatureStore(call);
  /* 设置页面上次停在哪一页：只记在这次运行里，重启应用后从第一页开始。有没看过的新版时打开直接停在「关于」。 */
  var lastPage = "mark";
  /* 「关于」那一页的状态。check 只管手动检查：idle / checking / ok / error；
     已知的新版记在 newerVersion，启动时查到的和手动查到的都算。 */
  var currentVersion = "";
  var newerVersion = null;
  var check = "idle";
  var checkRun = 0;
  var card = null;
  var status = null;
  var toggleLabel = null;
  var hoveredHint = null;
  var errorText = "";
  var errorTimer = null;

  var ACTIONS = [
    { action: "back", text: "返回上一页" },
    { action: "forward", text: "前进" },
    { action: "reload", text: "刷新" },
    { action: "catalog", text: "回题库" },
  ];
  var ICON_PATHS = {
    back: ["M11.8 4.5 6.4 10l5.4 5.5", "M6.5 10h10.8"],
    forward: ["m8.2 4.5 5.4 5.5-5.4 5.5", "M13.5 10H2.7"],
    reload: ["M15.5 8A6 6 0 1 0 16 11", "M15.5 3.8V8h-4.2"],
    catalog: ["M3.5 4.5c2.4-.6 4.4-.4 6.5.6v10.8c-2.1-1-4.1-1.2-6.5-.6z", "M16.5 4.5c-2.4-.6-4.4-.4-6.5.6v10.8c2.1-1 4.1-1.2 6.5-.6z"],
    up: ["m5.2 12.4 4.8-4.8 4.8 4.8"],
    down: ["m5.2 7.6 4.8 4.8 4.8-4.8"],
    chevron: ["m11.8 5.2-4.8 4.8 4.8 4.8"],
    settings: [
      "M10 2.5v2.2M10 15.3v2.2M2.5 10h2.2M15.3 10h2.2M4.7 4.7l1.6 1.6M13.7 13.7l1.6 1.6M4.7 15.3l1.6-1.6M13.7 6.3l1.6-1.6",
      "M10 5.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6z",
      "M10 8.2a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6z",
    ],
  };

  function icon(name) {
    var svg = document.createElementNS(svgNS, "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.8");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (var i = 0; i < ICON_PATHS[name].length; i++) {
      var path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", ICON_PATHS[name][i]);
      svg.appendChild(path);
    }
    return svg;
  }

  function call(command, args) {
    if (!invoke) return Promise.reject(new Error("Tauri invoke unavailable"));
    try {
      return Promise.resolve(invoke(command, args));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  /* 往状态位（或收起时的把手文字）里写一句；换笔颜色的回应前面画一个那种颜色的小圆点。 */
  function fill(node, text, color) {
    node.textContent = "";
    if (!color) {
      node.textContent = text;
      return;
    }
    var swatch = node.appendChild(el("span", "fenbi-toolbar-swatch"));
    swatch.setAttribute("aria-hidden", "true");
    swatch.style.background = color;
    node.appendChild(el("span", "", text));
  }

  function paintStatus() {
    var noticeText = notice ? HINTS[notice.kind](notice.value) : "";
    var kind = errorText ? "error" : noticeText ? "notice" : "hint";
    var color = kind === "notice" ? notice.color : null;
    if (status) {
      fill(status, errorText || noticeText || (hoveredHint ? hoveredHint() : ""), color);
      status.setAttribute("data-kind", kind);
    }
    /* 收起时没有状态位：报错和页面操作的回应写在「展开」把手上，报错是红字。 */
    if (currentState === "collapsed" && toggleLabel) {
      fill(toggleLabel, errorText || noticeText || "展开", color);
      toggleLabel.setAttribute("data-kind", kind);
    }
  }

  function showHint(label) {
    hoveredHint = label;
    paintStatus();
  }
  function clearHint() {
    hoveredHint = null;
    paintStatus();
  }
  function clearError() {
    if (errorTimer !== null) clearTimeout(errorTimer);
    errorTimer = null;
    errorText = "";
    paintStatus();
  }
  function showError(text, ms) {
    errorText = text;
    paintStatus();
    if (errorTimer !== null) clearTimeout(errorTimer);
    errorTimer = setTimeout(clearError, ms);
  }
  /* 粉笔页面操作的回应（Rust 的 page_hint，只传 HINTS 里的 kind 和一个小整数）：画在状态位上，过一会儿自己消失。
   * 文案在这里按当前键位拼，页面没法往工具栏上写任意文字。kind 和 toolbar.rs 的 PAGE_HINTS 一一对应（Rust 测试锁住）。
   * n 是页面带来的小整数；有键位的半句在显示时按页面和当前设置生成。 */
  var HINTS = {
    marksHidden: function () { return "划词标记已隐藏" + keySuffix("toggleMarks", "按", "显示"); },
    marksShown: function () { return "划词标记已显示"; },
    penColor: function (n) { return "之后标记用第 " + (n + 1) + " 种颜色"; },
    markUndone: function () { return "已撤销上一步标记"; },
    nothingToUndo: function () { return "没有可以撤销的标记"; },
    questionCleared: function (n) { return "已清除本题 " + n + " 处标记" + keySuffix("undoMark", "按", "撤销"); },
    noQuestion: function () { return "屏幕上没有可以操作的题目，先滚到题目那里"; },
    hoverQuestion: function () { return "先把鼠标移到要操作的题目上"; },
    firstQuestion: function () { return "已经是第一题"; },
    lastQuestion: function () { return "已经是最后一题"; },
    collected: function () { return "已点本题的收藏" + keySuffix("collect", "再按", "撤回"); },
    flagged: function () { return "已点本题的标记" + keySuffix("flag", "再按", "撤回"); },
    solutionToggled: function (n) { return (n ? "已展开" : "已收起") + "这道题的解析" + keySuffix("solution", "再按", n ? "收起" : "展开"); },
    leaveBlocked: function () { return "笔记还没保存，先保存或取消再离开"; },
    leaveConfirm: function () { return "笔记还没保存，再点一次就离开本页"; },
  };
  var notice = null;
  var noticeTimer = null;
  function showNotice(kind, value, color) {
    notice = { kind: kind, value: value, color: color };
    paintStatus();
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () {
      noticeTimer = null;
      notice = null;
      paintStatus();
    }, 3000);
  }

  function report(error) {
    console.error("工具栏操作失败", error);
    showError("操作未完成，请重试", 4000);
  }

  function applySnapshot(snapshot) {
    if (snapshot[0] < revision) return;
    revision = snapshot[0];
    hasUpdate = snapshot[2] === true;
    settingsOpen = snapshot[3] === true;
    practicePage = snapshot[4] === true;
    /* 设置页面本来就开着时，Rust 叫重读多半是版本有了变化（启动时的检查这会儿才查到新版）：「关于」跟着重读。 */
    var wasOpen = !!settingsPage;
    render(snapshot[1] ? "collapsed" : "expanded");
    if (wasOpen && settingsPage) readVersion();
    if (features) features.dot("about", hasUpdate);
  }

  function refresh() {
    var thisRequest = ++requestId;
    return call("toolbar_state").then(applySnapshot).catch(function (error) {
      console.error("工具栏状态读取失败", error);
      if (thisRequest === requestId) render("error");
    });
  }

  /* 设置页面开着时，工具栏上只有齿轮能用；Rust 那边也同样拒绝，这里先拦一道。 */
  function runShortcut(action) {
    if (action === "settings") {
      toggleSettings();
      return;
    }
    if (settingsOpen) return;
    clearError();
    var command = action === "toggle" ? "toggle_toolbar" : "toolbar_action";
    call(command, { action: action }).catch(report);
  }

  /* 有没看过的新版时的提示：展开时在齿轮上、收起时在「展开」把手旁的红点。 */
  function addUpdateDot(button) {
    if (!hasUpdate) return;
    var dot = document.createElement("span");
    dot.className = "fenbi-toolbar-dot";
    dot.setAttribute("aria-hidden", "true");
    button.appendChild(dot);
  }

  /* 工具栏这边开关设置页面（齿轮、设置页面侧栏的「‹ 返回刷题」、Esc、工具栏获得焦点时按的快捷键）。这些都是用户在本地工具栏里
   * 真的按的，粉笔页面造不出来：用户自己关掉设置页面时，「关于」页上的新版正显示着，就算看过了新版（深审 #1 及定向复核）。
   * 粉笔页面经快捷键入口开关设置页面（init.js → toggle_settings）不算，开着多久都不算。 */
  function toggleSettings() {
    clearError();
    if (settingsOpen && updateShown()) markSeen();
    call("toggle_settings").catch(report);
  }

  function markSeen() {
    call("mark_update_seen").then(refresh, function (error) {
      console.error("记下已看过的新版失败", error);
    });
  }

  /* 当前平台每个动作的键位：Rust 确认存下的设置里的，还没读到时按快捷键表的默认。 */
  function bound(mac) {
    return keys.bindings(featureStore.confirmed(), mac);
  }

  /* 提示只使用已绑定、当前应显示的键。设置还没读到时按默认开处理。 */
  function hintKey(action) {
    var saved = featureStore.confirmed();
    if (practicePage && !(saved && saved.shortcuts && saved.shortcuts.hidePracticeKeyHints === false)) return "";
    var mac = keys.isMac();
    var shortcut = bound(mac)[action];
    return shortcut ? keys.label(shortcut, mac) : "";
  }

  function keySuffix(action, verb, result) {
    var key = hintKey(action);
    return key ? "，" + verb + " " + key + " " + result : "";
  }

  function addButtonHint(button, text, action) {
    function label() {
      var key = hintKey(action);
      return key ? text + " (" + key + ")" : text;
    }
    var name = label();
    button.setAttribute("title", name);
    button.setAttribute("aria-label", name);
    button.addEventListener("mouseenter", function () { showHint(label); });
    button.addEventListener("mouseleave", clearHint);
    button.addEventListener("focus", function () { showHint(label); });
    button.addEventListener("blur", clearHint);
  }

  function actionButton(item) {
    var button = document.createElement("button");
    button.className = "fenbi-toolbar-btn";
    button.setAttribute("type", "button");
    button.setAttribute("data-fenbi-action", item.action);
    button.appendChild(icon(item.action));
    addButtonHint(button, item.text, item.action);
    button.addEventListener("click", function () { runShortcut(item.action); });
    return button;
  }

  /* 齿轮开关设置页面：Rust 把这个 WebView 撑满窗口，设置页面画在工具栏下面。 */
  function settingsButton() {
    var button = document.createElement("button");
    button.className = "fenbi-toolbar-btn fenbi-toolbar-settings";
    button.setAttribute("type", "button");
    button.setAttribute("aria-pressed", settingsOpen ? "true" : "false");
    button.appendChild(icon("settings"));
    addUpdateDot(button);
    addButtonHint(button, "设置", "settings");
    button.addEventListener("click", toggleSettings);
    return button;
  }

  /* 设置页面是全屏页面，用原生模态对话框打开（feature-settings.js 画，样子照 DESIGN.md）：开着时顶上的工具栏点不了，关它靠「‹ 返回刷题」、Esc 或快捷键。
   * 「关于」那一页的内容在这里画，版本号和检查更新的逻辑都在这个文件里。 */
  function buildSettingsPage() {
    /* 打开时停的这一页也算「上次那页」：因为新版停在「关于」、没切页就关掉的，下次照样停在「关于」。 */
    lastPage = hasUpdate ? "about" : lastPage;
    features = window.__fenbiFeatureSettings({
      store: featureStore,
      call: call,
      keys: keys,
      about: buildAbout(),
      page: lastPage,
      onClose: toggleSettings,
      onPage: function (page) {
        lastPage = page;
        paintCard();
      },
    });
    var dialog = features.element;
    features.dot("about", hasUpdate);
    /* Esc 平时由下面 window 上的按键处理先接住（录键、提问时一层层退），不会走到这里；
     * 别的「关闭请求」（读屏软件的手势等）也一样走包装层自己的关法，让 Rust 知道设置页面关了。 */
    dialog.addEventListener("cancel", function (event) {
      event.preventDefault();
      if (dialog === settingsPage) toggleSettings();
    });
    /* 万一对话框被浏览器自己关掉（拦不住的连续关闭请求）：照样告诉 Rust，免得窗口停在空白的设置页面上。 */
    dialog.addEventListener("close", function () {
      if (dialog === settingsPage && settingsOpen) toggleSettings();
    });
    features.load();
    return dialog;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  /* 「关于」：图标、名称、版本号，检查更新的结果跟在版本号后面，下面一行 GitHub 地址；有新版时按钮换成「下载 v…」。会变的部分留在 card 里，由 paintCard 填。 */
  function buildAbout() {
    var wrap = el("div", "fenbi-about");
    var image = el("img", "fenbi-about-icon");
    image.setAttribute("src", "app-icon.png");
    image.setAttribute("alt", "");
    image.setAttribute("width", "64");
    image.setAttribute("height", "64");
    var text = el("div", "fenbi-about-text");
    text.appendChild(el("div", "fenbi-about-name", "粉笔刷题"));
    var line = text.appendChild(el("div", "fenbi-about-ver"));
    var version = line.appendChild(el("span", "fenbi-about-num"));
    /* 结果的位置一直在，读屏软件才会在结果出来时播报。 */
    var result = line.appendChild(el("span", "fenbi-about-result"));
    result.setAttribute("role", "status");
    /* 网址写死在 Rust（open_repo_page），这里只显示、不传网址。 */
    var repo = text.appendChild(el("button", "fenbi-link fenbi-about-repo", "github.com/windery/fenbi-desktop"));
    repo.setAttribute("type", "button");
    repo.addEventListener("click", function () {
      clearError();
      call("open_repo_page").catch(report);
    });
    var button = el("button", "fenbi-btn fenbi-check");
    button.setAttribute("type", "button");
    button.addEventListener("click", function () {
      if (shownKind === "update") download();
      else checkUpdate();
    });
    wrap.appendChild(image);
    wrap.appendChild(text);
    wrap.appendChild(button);
    card = { version: version, result: result, button: button };
    paintCard();
    return wrap;
  }

  var RESULTS = {
    ok: "· 已是最新",
    error: "· 检查失败，请稍后再试",
  };

  /* 「关于」页上的新版此刻显示着没有（设置页面开着、停在「关于」、写着「新版 v…」）。 */
  var shownKind = null;
  function updateShown() {
    return !!card && shownKind === "update" && !!features && features.page() === "about";
  }

  function download() {
    clearError();
    call("open_release_page").catch(report);
    /* 点了「下载」一定是用户自己看到了新版。 */
    markSeen();
  }

  function paintCard() {
    if (!card) return;
    card.version.textContent = currentVersion ? "v" + currentVersion : "";
    var checking = check === "checking";
    var kind = RESULTS[check] ? check : newerVersion && !checking ? "update" : null;
    shownKind = kind;
    card.result.textContent = kind ? RESULTS[kind] || "· 新版 v" + newerVersion : "";
    card.result.setAttribute("data-kind", kind || "");
    card.button.textContent = "";
    if (checking) {
      var spinner = card.button.appendChild(el("span", "fenbi-spinner"));
      spinner.setAttribute("aria-hidden", "true");
    }
    var update = kind === "update";
    card.button.appendChild(el("span", "", checking ? "检查中…" : update ? "下载 v" + newerVersion : "检查更新"));
    card.button.className = "fenbi-btn fenbi-check" + (update ? " fenbi-btn-primary" : "");
    card.button.setAttribute("aria-disabled", checking ? "true" : "false");
  }

  /* 打开设置页面时读一次版本号。上一次留下的「已是最新」「失败」不带进来。 */
  function loadSettingsInfo() {
    check = "idle";
    checkRun++;
    readVersion();
  }

  /* 读当前版本和已知的新版；不碰手动检查的结果（「已是最新」「失败」照样留着）。 */
  function readVersion() {
    call("settings_info").then(function (info) {
      currentVersion = info[0];
      newerVersion = info[1] || null;
      paintCard();
    }).catch(function (error) {
      console.error("版本号读取失败", error);
    });
  }

  function checkUpdate() {
    if (check === "checking") return;
    var run = ++checkRun;
    check = "checking";
    paintCard();
    call("check_update").then(function (found) {
      if (found) newerVersion = found;
      if (run !== checkRun) return;
      check = found ? "idle" : "ok";
    }, function (error) {
      console.error("检查更新失败", error);
      if (run === checkRun) check = "error";
    }).then(paintCard);
  }

  function toggleButton(state) {
    var expanded = state === "expanded";
    var text = (expanded ? "收起" : "展开") + "工具栏" + (!expanded && hasUpdate ? "（有新版）" : "");
    var button = document.createElement("button");
    button.className = "fenbi-toolbar-toggle";
    button.setAttribute("type", "button");
    button.setAttribute("aria-expanded", expanded ? "true" : "false");
    button.appendChild(icon(expanded ? "up" : "down"));
    if (!expanded) {
      toggleLabel = document.createElement("span");
      toggleLabel.className = "fenbi-toolbar-toggle-label";
      button.appendChild(toggleLabel);
      addUpdateDot(button);
    }
    addButtonHint(button, text, "toggle");
    button.addEventListener("click", function (event) {
      if (event.stopPropagation) event.stopPropagation();
      runShortcut("toggle");
    });
    return button;
  }

  function render(state) {
    if (state !== currentState) hoveredHint = null;
    currentState = state;
    status = null;
    toggleLabel = null;
    host.setAttribute("data-fenbi-toolbar", state);
    bar.textContent = "";
    /* 设置页面开着就画（工具栏收没收起都一样，收起时用快捷键也能打开），关掉后回到原来的收起 / 展开。
     * 开着时不重画它：重画会丢掉键盘焦点和正在显示的检查结果。 */
    var wantSettings = settingsOpen && (state === "expanded" || state === "collapsed");
    if (wantSettings) host.setAttribute("data-fenbi-settings", "");
    else host.removeAttribute("data-fenbi-settings");
    if (settingsPage && !wantSettings) {
      var closing = settingsPage;
      settingsPage = null;
      if (features) features.detach();
      if (closing.open && closing.close) closing.close();
      host.removeChild(closing);
      features = null;
      card = null;
    } else if (wantSettings && !settingsPage) {
      settingsPage = host.appendChild(buildSettingsPage());
      /* 模态打开：顶上的工具栏和对话框外面的灰底都点不了，焦点留在对话框里。 */
      if (settingsPage.showModal) settingsPage.showModal();
      loadSettingsInfo();
    }
    if (state === "loading") {
      /* 一般几毫秒就读到了；过 300ms 还没读到才写字，免得一闪。 */
      if (!slowLoading) return;
      var loading = document.createElement("span");
      loading.className = "fenbi-toolbar-loading";
      loading.textContent = "正在读取工具栏";
      bar.appendChild(loading);
      return;
    }
    if (state === "error") {
      var retry = document.createElement("button");
      retry.className = "fenbi-toolbar-retry";
      retry.setAttribute("type", "button");
      retry.textContent = "工具栏加载失败，点击重试";
      retry.addEventListener("click", refresh);
      bar.appendChild(retry);
      return;
    }

    /* 设置页面开着时顶栏只留齿轮：返回、刷新这些此刻点不了，画出来只是一排死按钮。 */
    if (wantSettings) {
      status = document.createElement("span");
      status.className = "fenbi-toolbar-status";
      status.setAttribute("role", "status");
      bar.appendChild(status);
      bar.appendChild(settingsButton());
      paintStatus();
      return;
    }
    if (state === "expanded") {
      var actions = document.createElement("div");
      actions.className = "fenbi-toolbar-actions";
      ACTIONS.forEach(function (item) {
        if (item.action === "reload" || item.action === "catalog") {
          var divider = document.createElement("span");
          divider.className = "fenbi-toolbar-divider";
          divider.setAttribute("aria-hidden", "true");
          actions.appendChild(divider);
        }
        actions.appendChild(actionButton(item));
      });
      bar.appendChild(actions);
      status = document.createElement("span");
      status.className = "fenbi-toolbar-status";
      status.setAttribute("role", "status");
      bar.appendChild(status);
      bar.appendChild(settingsButton());
    }
    bar.appendChild(toggleButton(state));
    paintStatus();
  }

  bar.addEventListener("click", function (event) {
    if (currentState === "collapsed" && event.target === bar) runShortcut("toggle");
  });
  window.__fenbiRefreshToolbar = refresh;
  window.__fenbiApplyToolbarState = function (snapshot) {
    requestId++;
    applySnapshot(snapshot);
  };
  /* Rust 让工具栏提示一句（目前只有划词标记没存上，marks.rs 的 notify_toolbar）。
   * 提示画在工具栏的状态位上，粉笔页面里不加任何东西；比按钮报错多停一会儿。 */
  window.__fenbiShowError = function (text) {
    showError(String(text), 8000);
  };
  window.__fenbiShowHint = function (kind, n) {
    if (!Object.prototype.hasOwnProperty.call(HINTS, kind)) return;
    var value = Number(n) || 0;
    var color = null;
    if (kind === "penColor") {
      var saved = featureStore.confirmed();
      color = (saved && saved.highlight && saved.highlight.colors[value]) || null;
    }
    showNotice(kind, value, color);
  };
  function isPlainEscape(event) {
    return event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  }
  window.addEventListener("keydown", function (event) {
    /* 输入法正在组字（快捷键页的搜索框里打拼音）：Esc 是取消候选词，回车是上屏，都交给输入法。
     * WebKit 里这时 key 还是 "Escape"、isComposing 常常已经是 false，只有 keyCode 是 229。 */
    if (event.isComposing || event.keyCode === 229) return;
    if (features && features.handleKey(event)) return;
    var closing = settingsOpen && isPlainEscape(event);
    var mine = bound(keys.isMac());
    var action = keys.match(event, mine, "toolbar");
    /* 用户把工具栏动作改成不带 ⌘ / Ctrl / Alt 的键时，在设置页面的输入框里不拦（不然打不了字）。 */
    if (action && keys.plain(mine[action]) && keys.typing(event)) action = "";
    if (!closing && !action) return;
    event.preventDefault();
    event.stopPropagation();
    if (closing) toggleSettings();
    else runShortcut(action);
  }, true);

  /* 浏览器自带按键（Backspace 后退、刷新、打印…）兜底屏蔽，和粉笔页面同一份规则（shortcuts.js 的 nativeBlocked）。
   * 设置页面的录入框在上面 window 的捕获阶段先吃掉按键（录 Backspace 清空、录 F5 都不受影响）。 */
  keys.guardNative();

  /* 设置读到、每次存下之后：工具栏按钮上的快捷键提示按新键位重画（设置页面开着时不重建它，见 render）。 */
  featureStore.listen(function () {
    if (currentState === "expanded" || currentState === "collapsed") render(currentState);
  });

  var slowLoading = false;
  setTimeout(function () {
    slowLoading = true;
    if (currentState === "loading") render("loading");
  }, 300);
  render("loading");
  refresh();
  featureStore.load(function () {});
})();
