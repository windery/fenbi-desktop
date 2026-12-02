/* 快捷键：**唯一的**键位定义和匹配、显示规则。
 *
 * 工具栏 WebView（toolbar/index.html）和粉笔页面（lib.rs 拼进 initialization_script，排在 init.js 前面）都加载这一份。
 * settings.rs 用 include_str! 读这个文件，把下面夹在注释中间的三段纯 JSON 切出来解析：
 *   - 快捷键表：每个动作的 id、分组、名称和 mac / Windows·Linux 的默认键位。Rust 拿它生成默认设置、
 *     认得哪些动作、校验存盘的键位；设置页面拿它画「划词标记」「题目快捷键」「工具栏快捷键」几组里的每一行键位；匹配和按钮提示都按它找。
 *   - 可用的特殊键：字母、数字、F1–F12 之外还能录哪些键（KeyboardEvent.code 写法）。
 *   - 系统快捷键：不能占的系统 / 编辑常用键。
 * 改格式前先看 settings.rs 的 parse_table。
 *
 * 键位写成「Ctrl+Alt+Shift+Meta+<KeyboardEvent.code>」的子集，修饰键按这个顺序、不重复；匹配时修饰键全等
 * （没写的必须没按）。用户改过的键位存在设置的 shortcuts.keys 里（每个动作 mac / win 各一份），
 * 没改过的按这张表的默认值；当前平台用哪份由 bindings() 决定。键位是空串表示「未设置」（老用户升级时被旧划词键占了，
 * 见 settings.rs 的 adopt_v2_keys）：hits() 永远不中、不占键位，提示文字写「未设置」。
 *
 * 曾经这里是两份实现：按钮提示手写一份，匹配逻辑另写一份，于是「收起 ⌃」写着一个根本没有绑定的键。
 * 现在提示文字（label）、匹配（hits / match）、录入校验（validCode）、Rust 落盘校验都从这里来。 */
(function () {
  "use strict";

  function isMacPlatform() {
    var probe = "";
    try {
      probe = (navigator && (navigator.platform || navigator.userAgent)) || "";
    } catch (e) {}
    return /Mac|iPhone|iPad|iPod/i.test(probe);
  }

  /* group：toolbar 工具栏（返回、前进…，全站都能用）；highlight 划词标记（做题页、解析页）；
   * question 题目快捷键（作用在鼠标指着的那道或当前题，看设置里的题目定位「快捷键作用于」，见 docs/adr/0010；替用户点粉笔页面上已有的按钮，见 docs/adr/0005）；
   * page 页面上的弹层（Esc 关闭草稿、放大图和弹窗）。
   * 默认键：工具栏的都带 ⌘ / Ctrl / Alt；划词和题目的是单键（站点做题页不处理这些字母，打字时一律不触发），
   * 只有「撤销标记」照系统习惯用 ⌘Z / Ctrl+Z（打字时同样不触发，归输入框自己撤销）。
   * name 是设置页面「快捷键」那一页里每一行的名称：那一页按「做题」「划词标记」「通用」分节，节名已经说过的不再重复
   * （「划词标记」节里写「显示 / 隐藏标记」，不写「显示 / 隐藏划词标记」）；切换显示状态的动作写出两头（「展开 / 收起解析」），
   * 开关一个面板的只写名词（「答题卡」）。 */
  var SHORTCUTS = /* 快捷键表 JSON 开始 */ [
    { "id": "back", "group": "toolbar", "name": "后退", "mac": "Meta+BracketLeft", "win": "Alt+ArrowLeft" },
    { "id": "forward", "group": "toolbar", "name": "前进", "mac": "Meta+BracketRight", "win": "Alt+ArrowRight" },
    { "id": "reload", "group": "toolbar", "name": "刷新", "mac": "Meta+KeyR", "win": "Ctrl+KeyR" },
    { "id": "catalog", "group": "toolbar", "name": "回题库", "mac": "Shift+Meta+BracketLeft", "win": "Ctrl+Shift+BracketLeft" },
    { "id": "toggle", "group": "toolbar", "name": "工具栏", "mac": "Shift+Meta+KeyB", "win": "Ctrl+Shift+KeyB" },
    { "id": "settings", "group": "toolbar", "name": "设置", "mac": "Meta+Comma", "win": "Ctrl+Comma" },
    { "id": "toggleMarks", "group": "highlight", "name": "显示 / 隐藏标记", "mac": "KeyV", "win": "KeyV" },
    { "id": "nextColor", "group": "highlight", "name": "切换颜色", "mac": "KeyC", "win": "KeyC" },
    { "id": "markKey", "group": "highlight", "name": "标记选中文字", "mac": "KeyH", "win": "KeyH" },
    { "id": "clearQuestion", "group": "highlight", "name": "清除本题标记", "mac": "Shift+Backspace", "win": "Shift+Delete" },
    { "id": "undoMark", "group": "highlight", "name": "撤销标记", "mac": "Meta+KeyZ", "win": "Ctrl+KeyZ" },
    { "id": "collect", "group": "question", "name": "收藏", "mac": "KeyS", "win": "KeyS" },
    { "id": "note", "group": "question", "name": "写笔记", "mac": "KeyN", "win": "KeyN" },
    { "id": "draft", "group": "question", "name": "草稿", "mac": "KeyD", "win": "KeyD" },
    { "id": "flag", "group": "question", "name": "标记本题", "mac": "KeyM", "win": "KeyM" },
    { "id": "solution", "group": "question", "name": "展开 / 收起解析", "mac": "KeyE", "win": "KeyE" },
    { "id": "prev", "group": "question", "name": "上一题", "mac": "KeyK", "win": "KeyK" },
    { "id": "next", "group": "question", "name": "下一题", "mac": "KeyJ", "win": "KeyJ" },
    { "id": "answerCard", "group": "question", "name": "答题卡", "mac": "KeyA", "win": "KeyA" },
    { "id": "closeLayer", "group": "page", "name": "关闭弹窗", "mac": "Escape", "win": "Escape" }
  ] /* 快捷键表 JSON 结束 */;

  /* 字母 KeyA–KeyZ、数字 Digit0–Digit9、F1–F12 之外能录的键。不收 Tab / 空格 / 回车：那是键盘操作页面的基本键。 */
  var NAMED_KEYS = /* 可用的特殊键 JSON 开始 */ [
    "BracketLeft", "BracketRight", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown",
    "Escape", "Delete", "Backspace", "Comma", "Period", "Slash", "Semicolon", "Quote",
    "Minus", "Equal", "Backquote", "Backslash"
  ] /* 可用的特殊键 JSON 结束 */;

  /* 不能占的系统 / 编辑常用键：mac 上是 ⌘ + 这些字母和重做 ⇧⌘Z，Windows / Linux 上是 Ctrl + 这些字母、
   * 重做 Ctrl+Y / Ctrl+Shift+Z 和 Alt+F4。重做键漏了的话能绑成「刷新」，在笔记框里一按重做就丢字（WP-86 #3）。 */
  var SYSTEM_SHORTCUTS = /* 系统快捷键 JSON 开始 */ {
    "mac": ["Meta+KeyA", "Meta+KeyC", "Meta+KeyH", "Meta+KeyM", "Meta+KeyN", "Meta+KeyQ", "Meta+KeyT", "Meta+KeyV", "Meta+KeyW", "Meta+KeyX", "Meta+KeyZ", "Shift+Meta+KeyZ"],
    "win": ["Ctrl+KeyA", "Ctrl+KeyC", "Ctrl+KeyH", "Ctrl+KeyM", "Ctrl+KeyN", "Ctrl+KeyQ", "Ctrl+KeyT", "Ctrl+KeyV", "Ctrl+KeyW", "Ctrl+KeyX", "Ctrl+KeyY", "Ctrl+KeyZ", "Ctrl+Shift+KeyZ", "Alt+F4"]
  } /* 系统快捷键 JSON 结束 */;

  var MODS = ["Ctrl", "Alt", "Shift", "Meta"];

  /* 按键上给用户看的字形（字母、数字、F 键直接写）。 */
  var FACES = {
    BracketLeft: "[", BracketRight: "]", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓",
    Escape: "Esc", Comma: ",", Period: ".", Slash: "/", Semicolon: ";", Quote: "'", Minus: "-", Equal: "=",
    Backquote: "`", Backslash: "\\",
  };
  var MAC_FACES = { Delete: "⌦", Backspace: "⌫" };
  var WIN_FACES = { Delete: "Delete", Backspace: "Backspace" };

  /* 提示文字里修饰键的写法和顺序：mac 照 Apple 菜单的写法 ⌃⌥⇧⌘、符号直接串接（⌘[ / ⇧⌘B），
   * Windows / Linux 用 + 串接、修饰键写英文（Alt+← / Ctrl+Shift+[）。第三列是读屏念的名字。 */
  var MAC_MODS = [["Ctrl", "⌃", "Control"], ["Alt", "⌥", "Option"], ["Shift", "⇧", "Shift"], ["Meta", "⌘", "Command"]];
  var WIN_MODS = [["Ctrl", "Ctrl", "Ctrl"], ["Alt", "Alt", "Alt"], ["Shift", "Shift", "Shift"], ["Meta", "Win", "Win"]];
  /* 读屏念键名：符号念出名字。 */
  var SPOKEN_FACES = { "⌫": "Delete", "⌦": "Forward Delete", "←": "左方向键", "→": "右方向键", "↑": "上方向键", "↓": "下方向键" };

  function validCode(code) {
    return /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2]))$/.test(code) || NAMED_KEYS.indexOf(code) >= 0;
  }

  /* 事件的物理键（KeyboardEvent.code）；拿不到 code 时按 key 推回去。 */
  var KEY_TO_CODE = {
    "[": "BracketLeft", "{": "BracketLeft", "]": "BracketRight", "}": "BracketRight",
    arrowleft: "ArrowLeft", arrowright: "ArrowRight", arrowup: "ArrowUp", arrowdown: "ArrowDown",
    escape: "Escape", esc: "Escape", delete: "Delete", backspace: "Backspace",
  };
  function codeOf(e) {
    if (e.code) return e.code;
    var key = typeof e.key === "string" ? e.key : "";
    if (/^[a-z]$/i.test(key)) return "Key" + key.toUpperCase();
    if (/^[0-9]$/.test(key)) return "Digit" + key;
    if (/^F([1-9]|1[0-2])$/.test(key)) return key;
    return KEY_TO_CODE[key.toLowerCase()] || key;
  }

  /* 按下的组合键写成「Ctrl+Alt+Shift+Meta+<code>」。 */
  function shortcutOf(e) {
    var flags = { Ctrl: e.ctrlKey, Alt: e.altKey, Shift: e.shiftKey, Meta: e.metaKey };
    var parts = [];
    for (var i = 0; i < MODS.length; i++) if (flags[MODS[i]]) parts.push(MODS[i]);
    parts.push(codeOf(e));
    return parts.join("+");
  }

  /* 事件是否恰好是这个键位：键相同，四个修饰键全等。 */
  function hits(e, shortcut) {
    if (!shortcut) return false;
    var parts = String(shortcut).split("+");
    var code = parts.pop();
    var mods = { Ctrl: false, Alt: false, Shift: false, Meta: false };
    for (var i = 0; i < parts.length; i++) mods[parts[i]] = true;
    return (
      codeOf(e) === code &&
      !!e.ctrlKey === mods.Ctrl &&
      !!e.altKey === mods.Alt &&
      !!e.shiftKey === mods.Shift &&
      !!e.metaKey === mods.Meta
    );
  }

  /* 有没有 ⌘ / Ctrl / Alt：没有的（单键、只带 Shift）打字时不能拦。 */
  function plain(shortcut) {
    return !/(^|\+)(Ctrl|Alt|Meta)\+/.test(String(shortcut));
  }

  /* 键位拆成一个个键：修饰键按平台的顺序在前，最后是键本身。spoken 为真时给读屏念的名字。 */
  function parts(shortcut, mac, spoken) {
    var list = String(shortcut).split("+");
    var code = list.pop();
    var face = FACES[code] || (mac ? MAC_FACES : WIN_FACES)[code] || code.replace(/^Key|^Digit/, "");
    var mods = mac ? MAC_MODS : WIN_MODS;
    var out = [];
    for (var i = 0; i < mods.length; i++) if (list.indexOf(mods[i][0]) >= 0) out.push(mods[i][spoken ? 2 : 1]);
    out.push(spoken ? SPOKEN_FACES[face] || face : face);
    return out;
  }

  /* 「Shift+Meta+KeyB」→ mac「⇧⌘B」/ Windows「Ctrl+Shift+B」；空串（未设置）→「未设置」。 */
  function label(shortcut, mac) {
    if (!shortcut) return "未设置";
    return parts(shortcut, mac).join(mac ? "" : "+");
  }

  /* 给读屏的念法：「Shift+Meta+KeyB」→ mac「Shift Command B」/ Windows「Ctrl Shift B」。 */
  function spoken(shortcut, mac) {
    if (!shortcut) return "未设置";
    return parts(shortcut, mac, true).join(" ");
  }

  /* 系统 / 编辑常用键不能占。唯一的例外是动作自己的默认键就是它（「撤销标记」默认 ⌘Z / Ctrl+Z：
   * 它只在没在打字时生效，打字时 ⌘Z 照常归输入框）。id 不传时不放行任何例外。settings.rs 的 validate_keys 同一条。 */
  function isSystem(shortcut, mac, id) {
    if (SYSTEM_SHORTCUTS[mac ? "mac" : "win"].indexOf(shortcut) < 0) return false;
    var own = id ? find(id) : null;
    return !own || own[mac ? "mac" : "win"] !== shortcut;
  }

  function find(id) {
    for (var i = 0; i < SHORTCUTS.length; i++) if (SHORTCUTS[i].id === id) return SHORTCUTS[i];
    return null;
  }

  /* 当前平台每个动作的键位：设置里存了就用存的（Rust 校验过；空串是「未设置」，照样用），没存按表里的默认值。 */
  function bindings(settings, mac) {
    var saved = (settings && settings.shortcuts && settings.shortcuts.keys) || {};
    var platform = mac ? "mac" : "win";
    var out = {};
    for (var i = 0; i < SHORTCUTS.length; i++) {
      var item = SHORTCUTS[i];
      var mine = saved[item.id];
      out[item.id] = mine && typeof mine[platform] === "string" ? mine[platform] : item[platform];
    }
    return out;
  }

  /* 这次按键是 group 这一组里的哪个动作（空串表示不是）。 */
  function match(e, keys, group) {
    for (var i = 0; i < SHORTCUTS.length; i++) {
      var item = SHORTCUTS[i];
      if (item.group === group && hits(e, keys[item.id])) return item.id;
    }
    return "";
  }

  var TEXT_INPUT_TYPES = /^(text|search|email|url|tel|password|number|date|datetime-local|month|time|week)$/i;

  /* 正在打字的地方：文本框、文字类输入框、可编辑区域。单选框/复选框不算——
   * 选了答案之后焦点停在选项的 radio 上，划词和题目快捷键照样要能用。 */
  function isEditable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    var tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") return TEXT_INPUT_TYPES.test(el.type || "text");
    return false;
  }

  function typing(e) {
    return isEditable(e.target) || isEditable(document.activeElement);
  }

  /* 多行输入：文本框、可编辑区域（笔记框这类，写了一大段还没保存）。 */
  function isMultiline(el) {
    return !!el && el.nodeType === 1 && (el.tagName === "TEXTAREA" || !!el.isContentEditable);
  }

  /* 正在多行输入里写东西：会离开当前文档的快捷键（刷新、返回…）这时不拦不执行，免得丢掉没保存的内容。 */
  function multiline(e) {
    return isMultiline(e.target) || isMultiline(document.activeElement);
  }

  /* 站点弹层：role / aria-modal / <dialog>，或标签名、class 带这些词（实测有 login-web-modal、
   * fb-qrcode-login-modal、buy-member-app-popup；做题页脚本里有 app-modal-*、image-preview 的 role=dialog）。
   * 焦点或点击落在里面时划词和题目快捷键一律让路。 */
  var LAYER_WORD = /modal|dialog|popup|overlay/i;

  /* node 在不在站点的弹层里（对话框、弹窗），或在草稿纸（<app-draft>，挂在题目里、整幅盖在题干上）上。
   * 草稿纸以前只有 question-actions.js 认，划词不认：在草稿纸上右键或按清本题键会删掉底下题干的标记（WP-96）。 */
  function inLayer(node) {
    for (var el = node && node.nodeType === 1 ? node : node && node.parentElement; el && el.nodeType === 1; el = el.parentElement) {
      if (el.tagName === "DIALOG" || el.tagName === "APP-DRAFT" || LAYER_WORD.test(el.tagName)) return true;
      var role = el.getAttribute ? el.getAttribute("role") : null;
      if (role === "dialog" || role === "alertdialog") return true;
      if (el.getAttribute && el.getAttribute("aria-modal") === "true") return true;
      if (typeof el.className === "string" && LAYER_WORD.test(el.className)) return true;
    }
    return false;
  }

  /* 浏览器自带按键（WP-126）：WebView 自己会响应、但会打断刷题的键。粉笔页面和工具栏 / 设置页面两个 WebView
   * 都只经 guardNative() 用这一份规则，一直开着，不给开关（见 docs/adr/0007）。
   *   - 编辑键：Backspace（带不带修饰键）、mac 的 ⌘← / ⌘→ 和 ⌥← / ⌥→（可加 ⇧）。没在打字时 WebKit 会拿来后退 / 前进，
   *     打字时是删字、跳行首尾、按词移动，照常交给输入框。
   *   - 其余打字时也拦：Windows / Linux 的 Alt+← / Alt+→（原生后退 / 前进，输入框里一样生效）；
   *     F5 / Ctrl+F5 / Shift+F5、⌘⇧R / Ctrl+Shift+R（原生强制刷新，会绕开自定义的刷新键和笔记防离开提示）；
   *     ⌘P / ⌘S / ⌘O（Windows / Linux 是 Ctrl）打印、保存网页、打开文件，Ctrl+U 查看源码，F7 光标浏览。
   * ⌘F、缩放、空格翻页、剪贴板和撤销重做都不在里面。用户绑成快捷键的照常执行：guardNative 挂在 document 的捕获阶段，
   * 晚于 window 捕获阶段的快捷键处理（工具栏、划词、题目快捷键、设置页面录入框），它们处理过的这里不再动；没人处理的
   * （例如本题没有标记时的清本题键 ⇧⌫）才轮到这里兜底，不会漏给 WebKit。排在兜底之后的处理器（window 冒泡阶段的
   * Esc 关弹层，改绑到 F7 / Backspace 时）用 handled(e) 判断「站点或别的处理器处理过没有」：兜底的 preventDefault 不算，
   * 不然用户的绑定会被兜底吃掉（WP-135）。 */
  function nativeBlocked(e, mac) {
    var code = codeOf(e);
    var arrow = code === "ArrowLeft" || code === "ArrowRight";
    var ctrl = !!e.ctrlKey;
    var alt = !!e.altKey;
    var shift = !!e.shiftKey;
    var meta = !!e.metaKey;
    var editing = code === "Backspace" || (mac && arrow && !ctrl && meta !== alt);
    if (editing) return !typing(e);
    if (!mac && arrow && alt && !ctrl && !shift && !meta) return true;
    if (code === "F5" || code === "F7") return true;
    /* mac 用 ⌘、Windows / Linux 用 Ctrl；另一个修饰键和 Alt 都不能有。 */
    var command = mac ? meta && !ctrl : ctrl && !meta;
    if (!command || alt) return false;
    if (shift) return code === "KeyR";
    return code === "KeyP" || code === "KeyS" || code === "KeyO" || (!mac && code === "KeyU");
  }

  /* 只被兜底 preventDefault 过的事件：之后站点或别的处理器再 preventDefault 就从这里划掉，算它们处理过。 */
  var guarded = new WeakSet();

  /* 在这个文档上装兜底。 */
  function guardNative() {
    var mac = isMacPlatform();
    document.addEventListener(
      "keydown",
      function (e) {
        // 页面脚本造的键盘事件本来就不会触发浏览器默认动作，原样交给页面；前面已经有人处理过的不用再记。
        if (!e.isTrusted || e.defaultPrevented || !nativeBlocked(e, mac)) return;
        var prevent = e.preventDefault;
        prevent.call(e);
        guarded.add(e);
        e.preventDefault = function () {
          guarded.delete(e);
          prevent.call(e);
        };
      },
      true
    );
  }

  /* 按键处理器问「站点或别的处理器已经处理过这个键没有」一律用它，不直接看 defaultPrevented（有守卫测试）。 */
  function handled(e) {
    return !!e.defaultPrevented && !guarded.has(e);
  }

  window.__fenbiKeys = {
    guardNative: guardNative,
    handled: handled,
    typing: typing,
    multiline: multiline,
    inLayer: inLayer,
    isMac: isMacPlatform,
    list: SHORTCUTS,
    find: find,
    validCode: validCode,
    codeOf: codeOf,
    shortcutOf: shortcutOf,
    hits: hits,
    plain: plain,
    label: label,
    spoken: spoken,
    isSystem: isSystem,
    bindings: bindings,
    match: match,
  };
})();
