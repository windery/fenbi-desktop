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
  var settingsPage = null;
  /* 设置页面里「版本与更新」下面的几组（feature-settings.js）：界面只在设置页面开着时有，
   * 数据和保存队列（featureStore）跟着这个工具栏 WebView 活着，关掉设置页面再打开不会丢、不会被旧队列盖掉。
   * 工具栏一启动就读一次：按钮上的快捷键提示和这里的快捷键匹配要按用户改过的键位，每次存下后重画提示。 */
  var features = null;
  var featureStore = window.__fenbiFeatureStore(call);
  /* 「版本与更新」卡片的状态。check 只管手动检查：idle / checking / ok / error；
     已知的新版记在 newerVersion，启动时查到的和手动查到的都算。 */
  var currentVersion = "";
  var newerVersion = null;
  var check = "idle";
  var checkRun = 0;
  var card = null;
  /* 设置页面那一列和其中「版本与更新」一组：平时放最底下，有新版时挪到最上面。 */
  var column = null;
  var updateGroup = null;
  var updateOnTop = false;
  var status = null;
  var toggleLabel = null;
  var hintText = "";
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
    var kind = errorText ? "error" : noticeText ? "notice" : "hint";
    var color = kind === "notice" ? noticeColor : null;
    if (status) {
      fill(status, errorText || noticeText || hintText, color);
      status.setAttribute("data-kind", kind);
    }
    /* 收起时没有状态位：报错和页面操作的回应写在「展开」把手上，报错是红字。 */
    if (currentState === "collapsed" && toggleLabel) {
      fill(toggleLabel, errorText || noticeText || "展开", color);
      toggleLabel.setAttribute("data-kind", kind);
    }
  }

  function showHint(text) {
    hintText = text;
    paintStatus();
  }
  function clearHint() {
    hintText = "";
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
   * 每条是 function (n, key)：n 是页面带来的小整数，key(id) 是这个动作当前的键位文字（未设置时是「未设置」）。 */
  var HINTS = {
    marksHidden: function (n, key) { return "划词标记已隐藏，按 " + key("toggleMarks") + " 显示"; },
    marksShown: function () { return "划词标记已显示"; },
    penColor: function (n) { return "之后标记用第 " + (n + 1) + " 种颜色"; },
    markUndone: function () { return "已撤销上一步标记"; },
    nothingToUndo: function () { return "没有可以撤销的标记"; },
    questionCleared: function (n, key) { return "已清除本题 " + n + " 处标记，按 " + key("undoMark") + " 撤销"; },
    hoverQuestion: function () { return "先把鼠标移到要操作的题目上"; },
    firstQuestion: function () { return "已经是第一题"; },
    lastQuestion: function () { return "已经是最后一题"; },
    collected: function (n, key) { return "已点本题的收藏，再按 " + key("collect") + " 撤回"; },
    flagged: function (n, key) { return "已点本题的标记，再按 " + key("flag") + " 撤回"; },
    leaveBlocked: function () { return "笔记还没保存，先保存或取消再离开"; },
    leaveConfirm: function () { return "笔记还没保存，再点一次就离开本页"; },
  };
  var noticeText = "";
  var noticeColor = null;
  var noticeTimer = null;
  function showNotice(text, ms, color) {
    noticeText = text;
    noticeColor = color || null;
    paintStatus();
    if (noticeTimer !== null) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(function () {
      noticeTimer = null;
      noticeText = "";
      noticeColor = null;
      paintStatus();
    }, ms);
  }

  function report(error) {
    console.error("工具栏操作失败", error);
    showError("操作未完成，请重试", 4000);
  }

  function refresh() {
    var thisRequest = ++requestId;
    return call("toolbar_state").then(function (snapshot) {
      if (snapshot[0] < revision) return;
      revision = snapshot[0];
      hasUpdate = snapshot[2] === true;
      settingsOpen = snapshot[3] === true;
      /* 设置页面本来就开着时，Rust 叫重读多半是版本有了变化（启动时的检查这会儿才查到新版）：版本卡片跟着重读。 */
      var wasOpen = !!settingsPage;
      render(snapshot[1] ? "collapsed" : "expanded");
      if (wasOpen && settingsPage) readVersion();
    }).catch(function (error) {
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

  /* 这次设置页面是不是用户在工具栏这边打开的（齿轮、标题行箭头、工具栏获得焦点时按的快捷键）。
   * 粉笔页面也能经快捷键入口开关设置页面（init.js → toggle_settings），那种打开不算用户看过新版（深审 #1）。 */
  var openedHere = false;
  function toggleSettings() {
    clearError();
    openedHere = !settingsOpen;
    call("toggle_settings").catch(report);
  }

  function addHintEvents(button, text) {
    button.addEventListener("mouseenter", function () { showHint(text); });
    button.addEventListener("mouseleave", clearHint);
    button.addEventListener("focus", function () { showHint(text); });
    button.addEventListener("blur", clearHint);
  }

  /* 当前平台每个动作的键位：Rust 确认存下的设置里的，还没读到时按快捷键表的默认。 */
  function bound(mac) {
    return keys.bindings(featureStore.confirmed(), mac);
  }

  /* 按钮提示「返回 (⌘[)」；这个动作未设置快捷键时只写名字。 */
  function withKey(text, shortcut, mac) {
    return shortcut ? text + " (" + keys.label(shortcut, mac) + ")" : text;
  }

  function actionButton(item, mac) {
    var label = withKey(item.text, bound(mac)[item.action], mac);
    var button = document.createElement("button");
    button.className = "fenbi-toolbar-btn";
    button.setAttribute("type", "button");
    button.setAttribute("data-fenbi-action", item.action);
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.appendChild(icon(item.action));
    addHintEvents(button, label);
    button.addEventListener("click", function () { runShortcut(item.action); });
    return button;
  }

  /* 齿轮开关设置页面：Rust 把这个 WebView 撑满窗口，设置页面画在工具栏下面。 */
  function settingsButton(mac) {
    var label = withKey("设置", bound(mac).settings, mac);
    var button = document.createElement("button");
    button.className = "fenbi-toolbar-btn fenbi-toolbar-settings";
    button.setAttribute("type", "button");
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", settingsOpen ? "true" : "false");
    button.appendChild(icon("settings"));
    addUpdateDot(button);
    addHintEvents(button, label);
    button.addEventListener("click", toggleSettings);
    return button;
  }

  /* 设置页面的骨架照 DESIGN.md：标题行是关闭箭头紧挨「设置」；「版本与更新」平时在最底下（paintCard 按有没有新版摆）。 */
  function buildSettingsPage() {
    var page = document.createElement("main");
    page.className = "fenbi-settings";
    column = document.createElement("div");
    column.className = "fenbi-settings-col";
    var head = document.createElement("div");
    head.className = "fenbi-settings-head";
    var back = document.createElement("button");
    back.className = "fenbi-settings-back";
    back.setAttribute("type", "button");
    back.setAttribute("title", "关闭设置 (Esc)");
    back.setAttribute("aria-label", "关闭设置 (Esc)");
    back.appendChild(icon("chevron"));
    back.addEventListener("click", toggleSettings);
    var title = document.createElement("h1");
    title.className = "fenbi-settings-title";
    title.textContent = "设置";
    head.appendChild(back);
    head.appendChild(title);
    column.appendChild(head);
    features = window.__fenbiFeatureSettings({ store: featureStore, call: call, keys: keys });
    column.appendChild(features.element);
    updateOnTop = false;
    column.appendChild(buildUpdateGroup());
    features.load();
    page.appendChild(column);
    return page;
  }

  /* 有新版时「版本与更新」置顶，没有时放最底下。 */
  function placeUpdateGroup() {
    if (!column || !updateGroup || !features) return;
    var top = !!newerVersion;
    if (top === updateOnTop) return;
    column.removeChild(updateGroup);
    if (top) column.insertBefore(updateGroup, features.element);
    else column.appendChild(updateGroup);
    updateOnTop = top;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  /* 「版本与更新」一组：组名加一张卡片。会变的部分留在 card 里，由 paintCard 填。 */
  function buildUpdateGroup() {
    var group = el("section", "fenbi-settings-section");
    group.appendChild(el("h2", "fenbi-settings-group", "版本与更新"));
    var box = el("div", "fenbi-card");
    var row = el("div", "fenbi-card-row");
    var image = el("img", "fenbi-card-icon");
    image.setAttribute("src", "app-icon.png");
    image.setAttribute("alt", "");
    image.setAttribute("width", "40");
    image.setAttribute("height", "40");
    var text = el("div", "fenbi-card-text");
    text.appendChild(el("div", "fenbi-card-name", "粉笔刷题"));
    var version = text.appendChild(el("div", "fenbi-card-sub"));
    var button = el("button", "fenbi-btn fenbi-check");
    button.setAttribute("type", "button");
    button.addEventListener("click", checkUpdate);
    row.appendChild(image);
    row.appendChild(text);
    row.appendChild(button);
    box.appendChild(row);
    /* 结果行的容器一直在，读屏软件才会在结果出来时播报。 */
    var slot = box.appendChild(el("div", "fenbi-result-slot"));
    slot.setAttribute("role", "status");
    group.appendChild(box);
    updateGroup = group;
    card = { version: version, button: button, slot: slot };
    paintCard();
    return group;
  }

  var RESULTS = {
    ok: "已是最新版本",
    error: "检查更新失败，请稍后再试",
  };

  /* 「发现新版」那一行在设置页面上显示满这么久，才算用户看过了（红点消失、记进 seen-version）。
   * 只算用户在工具栏这边打开的设置页面（openedHere）：粉笔页面也能用快捷键入口开关设置页面，
   * 它打开、开着多久都不算（WP-96 深审 #1）。另外点「前往下载」直接算。 */
  var SEEN_AFTER_MS = 1500;
  var seenTimer = null;
  function stopSeenTimer() {
    if (seenTimer !== null) clearTimeout(seenTimer);
    seenTimer = null;
  }
  function watchSeen(shown) {
    if (!shown) {
      stopSeenTimer();
      return;
    }
    if (seenTimer !== null || !hasUpdate || !openedHere) return;
    seenTimer = setTimeout(function () {
      seenTimer = null;
      if (!card) return;
      call("mark_update_seen").then(refresh, function (error) {
        console.error("记下已看过的新版失败", error);
      });
    }, SEEN_AFTER_MS);
  }

  function paintCard() {
    if (!card) return;
    placeUpdateGroup();
    card.version.textContent = currentVersion ? "当前版本 v" + currentVersion : "";
    var checking = check === "checking";
    card.button.textContent = "";
    if (checking) {
      var spinner = card.button.appendChild(el("span", "fenbi-spinner"));
      spinner.setAttribute("aria-hidden", "true");
    }
    card.button.appendChild(el("span", "", checking ? "正在检查更新…" : "检查更新"));
    card.button.setAttribute("aria-disabled", checking ? "true" : "false");

    var kind = RESULTS[check] ? check : newerVersion && !checking ? "update" : null;
    watchSeen(kind === "update");
    card.slot.textContent = "";
    if (!kind) return;
    var row = card.slot.appendChild(el("div", "fenbi-card-row fenbi-result"));
    row.setAttribute("data-kind", kind);
    row.appendChild(el("span", "fenbi-result-dot")).setAttribute("aria-hidden", "true");
    row.appendChild(el("span", "fenbi-result-text", RESULTS[kind] || "发现新版 v" + newerVersion));
    if (kind !== "update") return;
    var download = row.appendChild(el("button", "fenbi-btn fenbi-btn-primary fenbi-download", "前往下载 v" + newerVersion));
    download.setAttribute("type", "button");
    download.addEventListener("click", function () {
      clearError();
      call("open_release_page").catch(report);
      /* 点了「前往下载」一定是用户自己看到了新版。 */
      call("mark_update_seen").then(refresh, function (error) {
        console.error("记下已看过的新版失败", error);
      });
    });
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

  function toggleButton(state, mac) {
    var expanded = state === "expanded";
    var text = (expanded ? "收起" : "展开") + "工具栏" + (!expanded && hasUpdate ? "（有新版）" : "");
    var label = withKey(text, bound(mac).toggle, mac);
    var button = document.createElement("button");
    button.className = "fenbi-toolbar-toggle";
    button.setAttribute("type", "button");
    button.setAttribute("title", label);
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-expanded", expanded ? "true" : "false");
    button.appendChild(icon(expanded ? "up" : "down"));
    if (!expanded) {
      toggleLabel = document.createElement("span");
      toggleLabel.className = "fenbi-toolbar-toggle-label";
      button.appendChild(toggleLabel);
      addUpdateDot(button);
    }
    addHintEvents(button, label);
    button.addEventListener("click", function (event) {
      if (event.stopPropagation) event.stopPropagation();
      runShortcut("toggle");
    });
    return button;
  }

  function render(state) {
    if (state !== currentState) hintText = "";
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
      stopSeenTimer();
      openedHere = false;
      if (features) features.detach();
      host.removeChild(settingsPage);
      settingsPage = null;
      features = null;
      card = null;
      column = null;
      updateGroup = null;
    } else if (wantSettings && !settingsPage) {
      settingsPage = host.appendChild(buildSettingsPage());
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

    var mac = keys.isMac();
    /* 设置页面开着时顶栏只留齿轮：返回、刷新这些此刻点不了，画出来只是一排死按钮。 */
    if (wantSettings) {
      status = document.createElement("span");
      status.className = "fenbi-toolbar-status";
      status.setAttribute("role", "status");
      bar.appendChild(status);
      bar.appendChild(settingsButton(mac));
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
        actions.appendChild(actionButton(item, mac));
      });
      bar.appendChild(actions);
      status = document.createElement("span");
      status.className = "fenbi-toolbar-status";
      status.setAttribute("role", "status");
      bar.appendChild(status);
      bar.appendChild(settingsButton(mac));
    }
    bar.appendChild(toggleButton(state, mac));
    paintStatus();
  }

  bar.addEventListener("click", function (event) {
    if (currentState === "collapsed" && event.target === bar) runShortcut("toggle");
  });
  window.__fenbiRefreshToolbar = refresh;
  /* Rust 让工具栏提示一句（目前只有划词标记没存上，marks.rs 的 notify_toolbar）。
   * 提示画在工具栏的状态位上，粉笔页面里不加任何东西；比按钮报错多停一会儿。 */
  window.__fenbiShowError = function (text) {
    showError(String(text), 8000);
  };
  window.__fenbiShowHint = function (kind, n) {
    var make = Object.prototype.hasOwnProperty.call(HINTS, kind) ? HINTS[kind] : null;
    if (!make) return;
    var mac = keys.isMac();
    var mine = bound(mac);
    var value = Number(n) || 0;
    var color = null;
    if (kind === "penColor") {
      var saved = featureStore.confirmed();
      color = (saved && saved.highlight && saved.highlight.colors[value]) || null;
    }
    showNotice(make(value, function (id) { return keys.label(mine[id], mac); }), 3000, color);
  };
  function isPlainEscape(event) {
    return event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
  }
  window.addEventListener("keydown", function (event) {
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
