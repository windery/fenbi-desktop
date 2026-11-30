/* 设置页面：一个对话框，左边侧栏分四页（划词标记、解析页、快捷键、关于），样子照 DESIGN.md。分两层：
 *
 * window.__fenbiFeatureStore(call)：设置的数据和保存队列。toolbar.js 在工具栏 WebView 启动时建一个，
 *   跟着这个 WebView 活着——设置页面关掉再打开，用的还是同一份队列和同一份「最新的本地意图」，
 *   关掉之前还没确认的保存照常一个接一个发完，重新打开时界面画的就是队列里最新的意图。
 *   call(command, args) 调 Rust（只用 feature_settings / save_feature_settings）。
 *   工具栏启动时就读一次：工具栏按钮上的快捷键提示、工具栏里的快捷键匹配要按用户改过的键位（confirmed()，每次存下后 listen 的回调重画）。
 *
 * window.__fenbiFeatureSettings(deps)：设置页面开着时的整个对话框，每次打开新建、关掉丢弃。
 *   deps.store    上面那份数据
 *   deps.call     调 Rust（只用 clear_practice_marks、marks_summary）
 *   deps.keys     shortcuts.js 的快捷键表（window.__fenbiKeys）：每一行快捷键的名称、默认值、录入校验和显示都从它来
 *   deps.about    「关于」那一页的内容（toolbar.js 画：版本号和检查更新的逻辑在它那里）
 *   deps.page     打开时停在哪一页（mark / review / keys / about）
 *   deps.onClose  点右上角 × 时调（toolbar.js 走开关设置页面的那条路）
 *   deps.onPage   每次切页后调 onPage(页名)
 * 返回 { element, load, handleKey, detach, page, dot }：element 是 <dialog>（toolbar.js 挂上后 showModal）；load() 读设置、画出三页；
 * handleKey(event) 在录快捷键、查键、颜色弹层或提问开着时吃掉按键（返回 true），工具栏自己的快捷键和 Esc 关设置页面就不会响应；
 * detach() 在设置页面关掉时调：先把宽度框里没提交的合法值存下，之后保存的回执不再画到这块界面上；
 * page() 是现在停在哪一页；dot(页名, 要不要) 给侧栏那一项加 / 去掉小红点（有没看过的新版时「关于」带点）。
 *
 * 每改一项就把整份设置交给 Rust 保存（Rust 校验、写盘、推给粉笔页面）。改动按操作顺序排队：
 * 界面按「Rust 确认过的那份 + 还没确认的改动依次套上」画，同一时间只有一个保存在路上，
 * 下一个保存从最新的本地意图算整份，连改两项不会互相盖掉。某次保存被拒，就丢掉那一批改动、
 * 退回去并在改动那一处旁边说原因，后面排着的改动照常保存。
 */
(function () {
  "use strict";

  var MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS|CapsLock|Fn)/;
  var SVG_NS = "http://www.w3.org/2000/svg";
  /* 「保存」：off 是 remember=false，数字是 remember=true 时的保存天数（0 = 永久）。 */
  var KEEP = [["off", "不保存"], ["7", "7 天"], ["30", "30 天"], ["90", "90 天"], ["0", "永久"]];
  var EXPAND = [["site", "跟随粉笔"], ["expand", "全部展开"], ["collapse", "全部折叠"]];
  var WIDTH_MIN = 960;
  var WIDTH_MAX = 2560;
  var WIDTH_STEP = 20;
  /* 颜色弹层里的 8 种预设色（色值是设计定下的，和默认的 3 种同一套）。 */
  var PRESETS = [["#ffd8a8", "橙"], ["#fff1a6", "黄"], ["#c3f0c8", "绿"], ["#b8ecea", "青"], ["#c4dcff", "蓝"], ["#dfd2ff", "紫"], ["#ffc9de", "粉"], ["#e3e5ea", "灰"]];
  var PAGES = [["mark", "划词标记"], ["review", "解析页"], ["keys", "快捷键"], ["about", "关于"]];
  /* 快捷键页的三节：快捷键表的分组归到哪一节。 */
  var SECTIONS = [["question", "做题", ["question"]], ["highlight", "划词标记", ["highlight"]], ["window", "通用", ["toolbar", "page"]]];
  /* 划词标记的鼠标操作：快捷键页「划词标记」一节里两行只读的。 */
  var MOUSE = [["删除标记", false], ["标记换色", true]];
  /* 「做题」一节题目快捷键之后的两行（节末另有「做题时隐藏快捷键提示」）：当前题标识开关（shortcuts.currentBox）和颜色（shortcuts.currentColor，WP-165 / WP-179）。
   * 颜色和 settings.rs 的 CURRENT_COLORS 同一组（Rust 测试锁住）。 */
  var CURRENT_BOX = "标出当前题";
  var CURRENT_COLOR = "颜色";
  var CURRENT_COLORS = [["#285fb8", "蓝"], ["#2b8a3e", "绿"], ["#e8590c", "橙"], ["#7048e8", "紫"]];
  var DONE_MS = 12000;
  var INFO_MS = 5000;

  /* 图标：[viewBox 边长, 显示尺寸, 线宽, 路径…]，线条图标统一圆头。 */
  var ICONS = {
    mark: [16, 16, 1.4, ["m9.6 2.6 3.8 3.8-5.9 5.9H3.7V8.5z", "M2.5 14.2h11"]],
    review: [16, 16, 1.4, ["M3.6 3h8.8a1.6 1.6 0 0 1 1.6 1.6v6.8a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.4V4.6A1.6 1.6 0 0 1 3.6 3z", "M9.2 3v10"]],
    keys: [16, 16, 1.4, ["M3.2 4h9.6a1.6 1.6 0 0 1 1.6 1.6v4.8a1.6 1.6 0 0 1-1.6 1.6H3.2a1.6 1.6 0 0 1-1.6-1.6V5.6A1.6 1.6 0 0 1 3.2 4z", "M4.4 6.8h.1M6.8 6.8h.1M9.2 6.8h.1M11.6 6.8h.1M5.4 9.4h5.2"]],
    about: [16, 16, 1.4, ["M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z", "M8 7.4v3.4M8 5.2h.1"]],
    close: [16, 16, 1.6, ["M4 4l8 8M12 4l-8 8"]],
    search: [14, 14, 1.5, ["M6 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "m9.2 9.2 3 3"]],
    lookup: [16, 14, 1.4, ["M3.2 4h9.6a1.6 1.6 0 0 1 1.6 1.6v4.8a1.6 1.6 0 0 1-1.6 1.6H3.2a1.6 1.6 0 0 1-1.6-1.6V5.6A1.6 1.6 0 0 1 3.2 4z", "M4.4 6.8h.1M6.8 6.8h.1M9.2 6.8h.1M11.6 6.8h.1M5.4 9.4h5.2"]],
    clear: [10, 10, 1.5, ["m2 2 6 6M8 2 2 8"]],
    check: [12, 12, 1.8, ["m2.5 6.4 2.3 2.3 4.7-5.2"]],
    up: [8, 8, 1.4, ["M1.5 5.5 4 3l2.5 2.5"]],
    down: [8, 8, 1.4, ["M1.5 2.5 4 5l2.5-2.5"]],
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function icon(name) {
    var spec = ICONS[name];
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + spec[0] + " " + spec[0]);
    svg.setAttribute("width", String(spec[1]));
    svg.setAttribute("height", String(spec[1]));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", String(spec[2]));
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    spec[3].forEach(function (d) {
      var path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  /* 只改 className 里的一个词（工具栏页面不靠 classList，测试替身也没有它）。 */
  function flag(node, name, on) {
    var words = String(node.className || "").split(/\s+/).filter(function (word) {
      return word && word !== name;
    });
    if (on) words.push(name);
    node.className = words.join(" ");
  }

  /* 「此刻用不上的按钮不出现」和「整组变灰」都靠属性：hidden 藏起来，disabled 变灰（fieldset 连同里面的控件一起）。 */
  function show(node, visible) {
    if (visible) node.removeAttribute("hidden");
    else node.setAttribute("hidden", "");
  }

  function disable(node, off) {
    if (off) node.setAttribute("disabled", "");
    else node.removeAttribute("disabled");
  }

  window.__fenbiFeatureStore = function (call) {
    /* confirmed：Rust 最后确认存下的那份；queue：还没确认的改动（按操作顺序）；
     * sending：在路上的那次保存带了 queue 的前几条；view：开着的设置页面（关着时为 null）。 */
    var confirmed = null;
    var defaults = null;
    var queue = [];
    var sending = 0;
    var view = null;
    var listeners = [];

    function told() {
      listeners.forEach(function (fn) {
        fn(confirmed);
      });
    }

    function intent() {
      var next = copy(confirmed);
      queue.forEach(function (item) {
        item.mutate(next);
      });
      return next;
    }

    /* 拿到设置后调 done。读过了就直接用手里的（还没确认的改动也在里面），不再问 Rust——
     * 设置只有这个工具栏会改，问回来的反而可能比队列旧。读失败下次打开再读。 */
    /* 读的过程中又要读（工具栏启动时读了一次、回执还没到就打开了设置页面）：不再发一次，等同一次的回执。 */
    var waiting = null;
    function load(done) {
      if (confirmed) {
        done();
        return;
      }
      if (waiting) {
        waiting.push(done);
        return;
      }
      waiting = [done];
      call("feature_settings").then(function (pair) {
        var callbacks = waiting;
        waiting = null;
        if (!pair || !pair[0] || !pair[0].highlight) return;
        if (!confirmed) {
          confirmed = pair[0];
          defaults = pair[1];
          told();
        }
        callbacks.forEach(function (fn) {
          fn();
        });
      }, function (error) {
        waiting = null;
        console.error("功能设置读取失败", error);
      });
    }

    /* 同一时间只发一个保存；回来后若还有排着的改动，再按最新意图发一次整份。设置页面关着也照常发完。 */
    function pump() {
      if (sending || !queue.length) return;
      sending = queue.length;
      var groups = queue.slice(0, sending).map(function (item) {
        return item.group;
      });
      call("save_feature_settings", { settings: intent() }).then(function (saved) {
        queue.splice(0, sending);
        sending = 0;
        confirmed = saved;
        told();
        if (view) view.saved(groups);
        pump();
      }, function (error) {
        console.error("功能设置保存失败", error);
        queue.splice(0, sending);
        sending = 0;
        if (view) view.rejected(groups[groups.length - 1], typeof error === "string" ? error : "设置保存失败，请重试");
        pump();
      });
    }

    return {
      load: load,
      /* Rust 最后确认存下的那份（还没读到时为 null）：工具栏的快捷键提示和匹配按它。 */
      confirmed: function () {
        return confirmed;
      },
      /* 读到、每次存下之后调 fn(confirmed)。 */
      listen: function (fn) {
        listeners.push(fn);
      },
      /* 界面按它画：Rust 确认过的那份套上还没确认的改动。 */
      settings: function () {
        return confirmed ? intent() : null;
      },
      defaults: function () {
        return defaults;
      },
      change: function (group, mutate) {
        queue.push({ group: group, mutate: mutate });
        pump();
      },
      attach: function (next) {
        view = next;
      },
      detach: function (old) {
        if (view === old) view = null;
      },
    };
  };


  window.__fenbiFeatureSettings = function (deps) {
    var store = deps.store;
    var call = deps.call;
    var keys = deps.keys;
    var mac = keys.isMac();
    var platform = mac ? "mac" : "win";
    /* 划词标记靠 CSS Custom Highlight API；工具栏和粉笔页面是同一个系统网页组件，这里没有，页面里也没有。 */
    var supported = typeof CSS !== "undefined" && !!CSS && !!CSS.highlights;
    /* settings：界面按它画（数据层的最新意图）；defaults 给「恢复默认」。 */
    var settings = null;
    var defaults = null;
    var ui = {};
    var current = deps.page || "mark";
    /* 正在录快捷键的那一行（动作 id）；查键：等用户按一下要查的键 / 查到的键位。 */
    var recording = null;
    var lookup = false;
    var keyFilter = null;
    /* 正等用户点「确认 / 取消」的那一问：{ slot, dropped, keep }。同一个提示位换成别的内容就算取消。 */
    var asking = null;
    /* 本机存的标记：[练习份数, 标记处数, 按当前保存期会过期的份数]；还没读到为 null。 */
    var summary = null;
    /* 「保存」改短、正等统计或确认时，选项先停在新选的值上；取消就退回。
     * keepAsk 是「保存」第几次选择：每选一次加一，之前那次的统计回执和确认一律作废。 */
    var pendingKeep = null;
    var keepAsk = 0;
    /* 宽度框里打了字、还没提交（change）：重画不覆盖它，关设置页面时由 commit() 存下。 */
    var widthDraft = false;
    /* 最近一次被拒的保存 { group, text }：排队的改绑重放时要重新问，那一行的提示把原因一并带上。 */
    var lastRejected = null;
    /* 颜色弹层正给第几种颜色选（没开为 -1）。 */
    var paletteFor = -1;
    /* 切页时收起上一页正问着的那一问：这时被取消的那一问不再把焦点挪回它那一页（那一页马上藏起来）。 */
    var quiet = false;
    var ids = 0;
    var attached = true;
    var self = {
      saved: function (groups) {
        settings = store.settings();
        settled(groups);
        paint();
      },
      rejected: function (group, text) {
        lastRejected = { group: group, text: text };
        settings = store.settings();
        note(slotOf(group), "error", text);
        paint();
      },
    };

    function nextId() {
      return "fenbi-setting-" + ++ids;
    }

    function named(control, label) {
      if (!label.getAttribute("id")) label.setAttribute("id", nextId());
      control.setAttribute("aria-labelledby", label.getAttribute("id"));
      return control;
    }

    /* ── 对话框骨架：侧栏 + 内容区 + 右上角的 × ───────────────────── */

    var dialog = el("dialog", "fenbi-settings");
    var box = dialog.appendChild(el("div", "fenbi-settings-box"));
    var side = box.appendChild(el("aside", "fenbi-settings-side"));
    var title = side.appendChild(el("h1", "fenbi-settings-title", "设置"));
    title.setAttribute("id", "fenbi-settings-title");
    dialog.setAttribute("aria-labelledby", "fenbi-settings-title");
    var nav = side.appendChild(el("nav", "fenbi-settings-nav"));
    nav.setAttribute("aria-label", "设置分类");
    var main = box.appendChild(el("main", "fenbi-settings-main"));
    var closeButton = box.appendChild(el("button", "fenbi-settings-close"));
    closeButton.setAttribute("type", "button");
    closeButton.setAttribute("title", "关闭设置 (Esc)");
    closeButton.setAttribute("aria-label", "关闭设置 (Esc)");
    closeButton.appendChild(icon("close"));
    closeButton.addEventListener("click", function () {
      if (deps.onClose) deps.onClose();
    });
    var live = dialog.appendChild(el("div", "fenbi-sr"));
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");

    var navItems = {};
    var pages = {};
    PAGES.forEach(function (entry) {
      var id = entry[0];
      var item = nav.appendChild(el("button", "fenbi-nav-item"));
      item.setAttribute("type", "button");
      item.setAttribute("data-page", id);
      item.appendChild(icon(id));
      item.appendChild(el("span", "fenbi-nav-text", entry[1]));
      var dot = item.appendChild(el("span", "fenbi-nav-dot"));
      dot.setAttribute("hidden", "");
      item.addEventListener("click", function () {
        go(id);
      });
      navItems[id] = { button: item, dot: dot };
      var section = main.appendChild(el("section", "fenbi-page fenbi-page-" + id));
      pages[id] = section;
    });
    var aboutHead = pages.about.appendChild(el("h2", "fenbi-page-title", "关于"));
    named(pages.about, aboutHead);
    if (deps.about) pages.about.appendChild(deps.about);
    /* 打开时键盘焦点落在当前这一页的侧栏项上（showModal 找 autofocus）。 */
    navItems[current].button.setAttribute("autofocus", "");
    flip(current);

    /* 读屏播报：同一句话连着出现也念。 */
    function say(text) {
      live.textContent = "";
      setTimeout(function () {
        if (attached) live.textContent = text;
      }, 30);
    }

    function flip(id) {
      PAGES.forEach(function (entry) {
        var on = entry[0] === id;
        if (on) navItems[entry[0]].button.setAttribute("aria-current", "page");
        else navItems[entry[0]].button.removeAttribute("aria-current");
        show(pages[entry[0]], on);
      });
    }

    function go(id) {
      if (!pages[id]) return;
      stopRecording();
      stopLookup();
      hidePalette(false);
      /* 上一页上正问着的那一问跟着收起（算取消）：不然它藏在别的页上，还会先吃掉一下 Esc。 */
      if (asking) {
        quiet = true;
        note(asking.slot, null);
        quiet = false;
      }
      current = id;
      flip(id);
      main.scrollTop = 0;
      paint();
      if (deps.onPage) deps.onPage(id);
    }

    /* ── 读设置、画三页 ──────────────────────────────────────── */

    function load() {
      store.attach(self);
      store.load(function () {
        if (!attached) return;
        settings = store.settings();
        defaults = store.defaults();
        build();
        paint();
      });
      loadSummary();
      window.addEventListener("resize", onResize);
      document.addEventListener("mousedown", onMouseDown, true);
    }

    /* 关掉设置页面（Esc、×、齿轮、快捷键都走到这里）：宽度框里改了还没提交的合法值先存下，不丢改动。 */
    function detach() {
      commit();
      hidePalette(false);
      attached = false;
      store.detach(self);
      if (window.removeEventListener) window.removeEventListener("resize", onResize);
      if (document.removeEventListener) document.removeEventListener("mousedown", onMouseDown, true);
    }

    function loadSummary() {
      call("marks_summary").then(function (counts) {
        if (!attached || !counts) return;
        summary = counts;
        paint();
      }, function (error) {
        console.error("标记统计读取失败", error);
      });
    }

    function onResize() {
      hidePalette(false);
      if (attached && settings && ui.width) paintWidth();
    }

    /* 录键、查键时点别处就是取消；颜色弹层点外面就收起。 */
    function onMouseDown(event) {
      var target = event.target;
      if (recording && ui.keyRows && !ui.keyRows[recording].li.contains(target)) stopRecording();
      if (lookup && ui.lookup && !ui.lookup.contains(target)) stopLookup();
      if (paletteFor >= 0 && ui.palette && !ui.palette.contains(target) && !ui.wells.contains(target)) hidePalette(false);
    }

    function change(group, mutate) {
      store.change(group, mutate);
      settings = store.settings();
      paint();
    }

    /* 当前平台每个动作的键位（设置里存的，没存的按快捷键表的默认）。 */
    function bound(from) {
      return keys.bindings(from, mac);
    }

    /* ── 行、控件、提示 ──────────────────────────────────────── */

    /* 一行设置：名称在左、控件在右。名称是 <label> 时点它就是点控件（开关、滑块、数字框）。 */
    function row(parent, name, className, labelTag) {
      var line = parent.appendChild(el("div", "fenbi-row" + (className ? " " + className : "")));
      var text = line.appendChild(el("div", "fenbi-row-text"));
      var label = text.appendChild(el(labelTag || "span", "fenbi-row-name", name));
      label.setAttribute("id", nextId());
      var ctl = line.appendChild(el("div", "fenbi-row-ctl"));
      return { line: line, label: label, ctl: ctl };
    }

    function forControl(label, control) {
      if (!control.getAttribute("id")) control.setAttribute("id", nextId());
      label.setAttribute("for", control.getAttribute("id"));
      return named(control, label);
    }

    function switchInput(className) {
      var input = el("input", "fenbi-switch" + (className ? " " + className : ""));
      input.setAttribute("type", "checkbox");
      input.setAttribute("role", "switch");
      return input;
    }

    function button(text, className, onClick) {
      var node = el("button", className, text);
      node.setAttribute("type", "button");
      if (onClick) node.addEventListener("click", onClick);
      return node;
    }

    /* 分段选项：原生单选，全部选项直接摆出来。onPick(value) 在用户选了别的时调。 */
    function segmented(parent, label, name, options, onPick) {
      var group = parent.appendChild(el("div", "fenbi-seg"));
      group.setAttribute("role", "radiogroup");
      named(group, label);
      var items = options.map(function (option) {
        var holder = group.appendChild(el("label", ""));
        var input = holder.appendChild(el("input", ""));
        input.setAttribute("type", "radio");
        input.setAttribute("name", "fenbi-" + name);
        input.setAttribute("value", option[0]);
        input.value = option[0];
        var text = holder.appendChild(el("span", "", option[1]));
        input.addEventListener("change", function () {
          if (input.checked) onPick(option[0]);
        });
        return { value: option[0], input: input, text: text };
      });
      return {
        group: group,
        items: items,
        set: function (value) {
          items.forEach(function (item) {
            item.input.checked = item.value === value;
          });
        },
        input: function (value) {
          for (var i = 0; i < items.length; i++) if (items[i].value === value) return items[i].input;
          return null;
        },
        checked: function () {
          for (var i = 0; i < items.length; i++) if (items[i].input.checked) return items[i].input;
          return null;
        },
      };
    }

    /* 一个提示位：紧贴某一行放。 */
    function slot(parent) {
      return parent.appendChild(el("div", "fenbi-note-slot"));
    }

    /* 在提示位里放一条：error 报错；ask 提问（带「取消」和确认）；done 做完了、带「撤销」；info 一句结果。
     * kind 为空就撤掉。这个位置上正问着的那一问被换掉就算取消（调它的 dropped）。
     * done 12 秒、info 5 秒后自己收起；ms 另给时按 ms（只是纠正输入的报错 5 秒收起）。 */
    function note(where, kind, text, buttons, ms) {
      if (!where) return null;
      if (asking && asking.slot === where) {
        var was = asking;
        asking = null;
        if (was.dropped) was.dropped();
      }
      if (where.timer) clearTimeout(where.timer);
      where.timer = null;
      where.kind = kind || null;
      where.rebind = null;
      where.textEl = null;
      where.textContent = "";
      if (!kind) return null;
      var line = where.appendChild(el("div", "fenbi-note" + (kind === "error" ? " fenbi-note-error" : "")));
      line.setAttribute("data-kind", kind);
      if (kind === "ask") {
        line.setAttribute("role", "group");
        line.setAttribute("aria-label", "请确认");
      }
      where.textEl = line.appendChild(el("span", "fenbi-note-text", text));
      if (buttons && buttons.length) {
        var tray = line.appendChild(el("span", "fenbi-note-btns"));
        buttons.forEach(function (node) {
          tray.appendChild(node);
        });
      }
      say(text);
      var life = ms || (kind === "done" ? DONE_MS : kind === "info" ? INFO_MS : 0);
      if (life) {
        where.timer = setTimeout(function () {
          if (where.kind === kind) note(where, null);
        }, life);
      }
      /* 报错、要用户点确认时滚进视口；「已恢复」这类不滚，免得把刚点的那一行顶走。 */
      if ((kind === "error" || kind === "ask") && line.scrollIntoView) line.scrollIntoView({ block: "nearest" });
      return line;
    }

    /* 问一句：文字只写后果，动作写在确认按钮上。会删数据、清设置的默认焦点在「取消」；
     * 只有用户刚按下的意图（改绑）默认焦点在确认上。Esc、点取消、这个位置换成别的内容都算取消（调 dropped）。 */
    function ask(where, text, okText, style, onConfirm, options) {
      var opts = options || {};
      /* 同一时间只留一问：别处还开着的那一问先收起（算取消，焦点不跳回去）。 */
      if (asking && asking.slot !== where) {
        quiet = true;
        note(asking.slot, null);
        quiet = false;
      }
      var cancel = button("取消", "fenbi-btn fenbi-note-cancel", function () {
        note(where, null);
      });
      var ok = button(okText, "fenbi-btn " + style + " fenbi-note-ok", function () {
        if (asking && asking.slot === where) asking = null;
        note(where, null);
        onConfirm();
      });
      note(where, "ask", text, [cancel, ok]);
      asking = { slot: where, dropped: opts.dropped, keep: !!opts.keep };
      var target = opts.focusConfirm ? ok : cancel;
      if (target.focus) target.focus();
    }

    /* 一条做完了的结果，带「撤销」。 */
    function done(where, text, undo) {
      var back = button("撤销", "fenbi-btn fenbi-note-undo", function () {
        note(where, null);
        undo();
      });
      note(where, "done", text, [back]);
    }

    /* 保存被拒时说原因的地方：每个改动都记着自己属于哪一处。 */
    function slotOf(group) {
      if (!ui.built) return null;
      if (group === "highlight") return ui.markNote;
      if (group === "review") return ui.reviewNote;
      if (group === "keys") return ui.kbStrip;
      if (group.indexOf("key:") === 0 && ui.keyRows[group.slice(4)]) return ui.keyRows[group.slice(4)].note;
      return null;
    }

    /* 保存成功后撤掉那几处的报错（提问、「已恢复」照留）。 */
    function settled(groups) {
      groups.forEach(function (group) {
        var where = slotOf(group);
        if (where && where.kind === "error") note(where, null);
      });
    }

    /* ── 三页 ────────────────────────────────────────────────── */

    function pageHead(page, text) {
      var head = page.appendChild(el("div", "fenbi-page-head"));
      var h2 = head.appendChild(el("h2", "fenbi-page-title", text));
      named(page, h2);
      return { head: head, title: h2 };
    }

    function build() {
      ui = { built: true, keyRows: {} };
      buildMark(pages.mark);
      buildReview(pages.review);
      buildKeys(pages.keys);
      buildPalette();
    }

    function buildMark(page) {
      var head = pageHead(page, "划词标记");
      ui.markOn = named(head.head.appendChild(switchInput()), head.title);
      ui.markOn.addEventListener("change", function () {
        var on = ui.markOn.checked;
        hidePalette(false);
        change("highlight", function (next) {
          next.highlight.enabled = on;
        });
      });
      if (!supported) page.appendChild(el("p", "fenbi-page-sub", "当前系统的网页组件版本较低，用不了划词标记"));
      ui.markChildren = page.appendChild(el("fieldset", "fenbi-children"));

      var mode = row(ui.markChildren, "标记方式", "fenbi-row-first");
      ui.mode = segmented(mode.ctl, mode.label, "mode", [["release", "松手就标"], ["key", "按键标"]], function (value) {
        change("highlight", function (next) {
          next.highlight.mode = value;
        });
      });

      var colors = row(ui.markChildren, "颜色");
      ui.resetColors = colors.ctl.appendChild(button("恢复默认", "fenbi-link fenbi-reset-colors", function () {
        hidePalette(false);
        change("highlight", function (next) {
          next.highlight.colors = defaults.highlight.colors.slice();
        });
        say("已恢复默认颜色");
        if (ui.wellButtons[0].focus) ui.wellButtons[0].focus();
      }));
      ui.wells = colors.ctl.appendChild(el("div", "fenbi-wells"));
      ui.wells.setAttribute("role", "group");
      named(ui.wells, colors.label);
      ui.wellButtons = [0, 1, 2].map(function (i) {
        var well = ui.wells.appendChild(button("", "fenbi-well", function () {
          if (paletteFor === i) hidePalette(true);
          else showPalette(i);
        }));
        well.setAttribute("aria-haspopup", "dialog");
        well.setAttribute("title", "第 " + (i + 1) + " 种");
        return well;
      });

      var review = row(ui.markChildren, "在解析页显示", "", "label");
      ui.review = forControl(review.label, review.ctl.appendChild(switchInput()));
      ui.review.addEventListener("change", function () {
        var on = ui.review.checked;
        change("highlight", function (next) {
          next.highlight.review = on;
        });
      });

      var keep = row(ui.markChildren, "保存");
      ui.keep = segmented(keep.ctl, keep.label, "keep", KEEP, changeKeep);
      ui.markNote = slot(page);

      var clear = row(page, "", "fenbi-clear-row");
      ui.clearRow = clear.line;
      ui.clearRow.setAttribute("tabindex", "-1");
      ui.clearName = clear.label;
      ui.clearButton = clear.ctl.appendChild(button("清除…", "fenbi-btn fenbi-clear", confirmClear));
      ui.clearNote = slot(page);
    }

    function buildReview(page) {
      pageHead(page, "解析页");
      var expand = row(page, "解析", "fenbi-row-first");
      ui.expand = segmented(expand.ctl, expand.label, "expand", EXPAND, function (value) {
        change("review", function (next) {
          next.solution.expand = value;
        });
      });

      var split = row(page, "左右分栏", "fenbi-row-master", "label");
      ui.splitOn = forControl(split.label, split.ctl.appendChild(switchInput()));
      ui.splitOn.addEventListener("change", function () {
        var on = ui.splitOn.checked;
        change("review", function (next) {
          next.split.enabled = on;
        });
      });
      ui.splitChildren = page.appendChild(el("fieldset", "fenbi-children fenbi-indent"));

      var ratio = row(ui.splitChildren, "左栏宽度", "", "label");
      ui.ratio = forControl(ratio.label, ratio.ctl.appendChild(el("input", "fenbi-range")));
      ui.ratio.setAttribute("type", "range");
      ui.ratio.setAttribute("min", "30");
      ui.ratio.setAttribute("max", "70");
      ui.ratio.setAttribute("step", "1");
      ui.ratioValue = ratio.ctl.appendChild(el("span", "fenbi-value fenbi-ratio-value"));
      ui.ratio.addEventListener("input", function () {
        paintRatio(Number(ui.ratio.value));
      });
      ui.ratio.addEventListener("change", function () {
        var value = Number(ui.ratio.value);
        change("review", function (next) {
          next.split.leftPercent = value;
        });
      });

      var width = row(ui.splitChildren, "最小窗口宽度", "", "label");
      ui.widthNow = width.ctl.appendChild(button("", "fenbi-link fenbi-width-now", function () {
        setWidth(fitWidth(windowWidth()));
        if (ui.width.focus) ui.width.focus();
      }));
      var stepper = width.ctl.appendChild(el("div", "fenbi-stepper"));
      ui.width = forControl(width.label, stepper.appendChild(el("input", "fenbi-number")));
      ui.width.setAttribute("type", "text");
      ui.width.setAttribute("inputmode", "numeric");
      ui.width.setAttribute("autocomplete", "off");
      ui.widthInc = stepper.appendChild(button("", "fenbi-step fenbi-step-up", function () {
        setWidth(settings.split.minWidth + WIDTH_STEP);
      }));
      ui.widthInc.setAttribute("aria-label", "增加 " + WIDTH_STEP + " 像素");
      ui.widthInc.appendChild(icon("up"));
      ui.widthDec = stepper.appendChild(button("", "fenbi-step fenbi-step-down", function () {
        setWidth(settings.split.minWidth - WIDTH_STEP);
      }));
      ui.widthDec.setAttribute("aria-label", "减少 " + WIDTH_STEP + " 像素");
      ui.widthDec.appendChild(icon("down"));
      width.ctl.appendChild(el("span", "fenbi-unit", "像素"));
      ui.width.addEventListener("input", function () {
        widthDraft = true;
      });
      ui.width.addEventListener("keydown", function (event) {
        if (event.key === "Enter" && ui.width.blur) ui.width.blur();
      });
      ui.width.addEventListener("change", function () {
        widthDraft = false;
        var raw = String(ui.width.value).trim();
        var value = Number(raw);
        if (raw === "" || !validWidth(value)) {
          note(ui.reviewNote, "error", "只能填 " + WIDTH_MIN + "–" + WIDTH_MAX + "，已退回 " + settings.split.minWidth, null, INFO_MS);
          paint();
          return;
        }
        setWidth(value);
      });
      ui.reviewNote = slot(page);
    }

    var QUIET_HINTS = "做题时隐藏快捷键提示";

    function buildKeys(page) {
      pageHead(page, "快捷键");
      var tools = page.appendChild(el("div", "fenbi-kb-tools"));
      var search = tools.appendChild(el("div", "fenbi-search"));
      search.appendChild(icon("search"));
      ui.query = search.appendChild(el("input", "fenbi-search-input"));
      ui.query.setAttribute("type", "search");
      ui.query.setAttribute("placeholder", "搜索");
      ui.query.setAttribute("aria-label", "按名称搜索快捷键");
      ui.query.setAttribute("autocomplete", "off");
      ui.query.value = "";
      ui.query.addEventListener("input", function () {
        paintKeys();
      });
      ui.lookup = tools.appendChild(button("", "fenbi-btn fenbi-kb-lookup", function () {
        stopRecording();
        if (keyFilter) {
          keyFilter = null;
          lookup = false;
        } else lookup = !lookup;
        paintKeys();
      }));
      tools.appendChild(el("span", "fenbi-grow"));
      ui.resetAll = tools.appendChild(button("全部恢复默认", "fenbi-btn fenbi-kb-reset-all", confirmResetKeys));
      ui.kbStrip = slot(page);

      ui.kbCols = page.appendChild(el("div", "fenbi-kb-cols"));
      ui.sections = {};
      SECTIONS.forEach(function (sec) {
        var section = ui.kbCols.appendChild(el("section", "fenbi-kb-sec sec-" + sec[0]));
        var head = section.appendChild(el("div", "fenbi-kb-sec-head"));
        var h3 = head.appendChild(el("h3", "", sec[1]));
        named(section, h3);
        head.appendChild(el("span", "fenbi-grow"));
        if (sec[0] === "question") {
          ui.questionOn = head.appendChild(switchInput("fenbi-question-on"));
          ui.questionOn.setAttribute("aria-label", "做题快捷键");
          ui.questionOn.addEventListener("change", function () {
            var on = ui.questionOn.checked;
            change("keys", function (next) {
              next.shortcuts.question = on;
            });
          });
        }
        var list = section.appendChild(el("ul", "fenbi-kb-list"));
        keys.list.forEach(function (item) {
          if (sec[2].indexOf(item.group) >= 0) keyRow(list, item);
        });
        if (sec[0] === "question") {
          currentRows(list);
          ui.quietHintsRow = list.appendChild(el("li", "fenbi-kb-row"));
          var line = ui.quietHintsRow.appendChild(el("label", "fenbi-kb-line"));
          line.appendChild(el("span", "fenbi-kb-name", QUIET_HINTS));
          ui.quietHints = line.appendChild(switchInput("fenbi-quiet-hints"));
          ui.quietHints.setAttribute("aria-label", QUIET_HINTS);
          ui.quietHints.addEventListener("change", function () {
            var on = ui.quietHints.checked;
            change("keys", function (next) {
              next.shortcuts.hidePracticeKeyHints = on;
            });
          });
        }
        var mouse = [];
        if (sec[0] === "highlight") {
          mouse = MOUSE.map(function (entry) {
            return mouseRow(list, entry[0], entry[1]);
          });
        }
        ui.sections[sec[0]] = { section: section, mouse: mouse };
      });

      ui.kbEmpty = page.appendChild(el("div", "fenbi-kb-empty"));
      ui.kbEmpty.setAttribute("role", "status");
      ui.kbEmptyText = ui.kbEmpty.appendChild(el("span", ""));
      ui.kbEmpty.appendChild(button("清除搜索", "fenbi-btn fenbi-kb-clear-filter", function () {
        clearFilter();
        if (ui.query.focus) ui.query.focus();
      }));
      show(ui.kbEmpty, false);
    }

    /* 一行快捷键：名称、录入时的提示或「恢复默认」（改过才出现）、（Esc 那一行的开关）、贴右的键位。
     * 点键位或这一行的空白处进入录入，按下组合键就保存，Esc 或点别处取消。 */
    function keyRow(list, item) {
      var li = list.appendChild(el("li", "fenbi-kb-row"));
      li.setAttribute("data-id", item.id);
      var line = li.appendChild(el("div", "fenbi-kb-line"));
      var name = line.appendChild(el("span", "fenbi-kb-name", item.name));
      var hint = line.appendChild(el("span", "fenbi-kb-hint", (mac ? "⌫" : "Backspace") + " 清除 · Esc 取消"));
      show(hint, false);
      var reset = line.appendChild(button("恢复默认", "fenbi-link fenbi-kb-reset", function () {
        stopRecording();
        setOrAsk(item, bound(defaults)[item.id]);
      }));
      var escape = null;
      if (item.id === "closeLayer") {
        escape = line.appendChild(switchInput("fenbi-escape-on"));
        escape.setAttribute("aria-label", "按键关闭弹窗");
        escape.addEventListener("change", function () {
          var on = escape.checked;
          change("keys", function (next) {
            next.shortcuts.escape = on;
          });
        });
        ui.escapeOn = escape;
      }
      var cap = line.appendChild(button("", "fenbi-keycap", function () {
        if (recording === item.id) {
          stopRecording();
          if (cap.focus) cap.focus();
        } else startRecording(item.id);
      }));
      cap.setAttribute("data-fenbi-key", item.id);
      /* 点这一行的空白处等于点键位。 */
      line.addEventListener("click", function (event) {
        var target = event.target;
        if (target !== line && target !== name) return;
        if (li.getAttribute("data-off") !== null) return;
        if (recording === item.id) stopRecording();
        else startRecording(item.id);
      });
      var where = li.appendChild(el("div", "fenbi-note-slot"));
      ui.keyRows[item.id] = { item: item, li: li, name: name, hint: hint, reset: reset, cap: cap, note: where, list: list };
    }

    /* 「做题」一节题目快捷键之后（节末另有「做题时隐藏快捷键提示」）：在粉笔页面上标出当前题（question-actions.js 的 currentQuestion），和颜色。
     * 名称是 <label>，点名称等于拨开关。做题快捷键关着时两行都变灰；「标出当前题」关着时颜色那行变灰。 */
    function currentRows(list) {
      var li = list.appendChild(el("li", "fenbi-kb-row fenbi-kb-current"));
      var line = li.appendChild(el("div", "fenbi-kb-line"));
      var name = line.appendChild(el("label", "fenbi-kb-name", CURRENT_BOX));
      var input = forControl(name, line.appendChild(switchInput("fenbi-current-on")));
      input.addEventListener("change", function () {
        var on = input.checked;
        change("keys", function (next) {
          next.shortcuts.currentBox = on;
        });
      });
      var colorLi = list.appendChild(el("li", "fenbi-kb-row fenbi-kb-current-color"));
      var colorLine = colorLi.appendChild(el("div", "fenbi-kb-line"));
      colorLine.appendChild(el("span", "fenbi-kb-name", CURRENT_COLOR));
      var group = colorLine.appendChild(el("div", "fenbi-chips fenbi-current-colors"));
      group.setAttribute("role", "radiogroup");
      group.setAttribute("aria-label", "当前题颜色");
      var chips = CURRENT_COLORS.map(function (entry) {
        var chip = group.appendChild(button("", "fenbi-chip", function () {
          if (settings.shortcuts.currentColor === entry[0]) return;
          change("keys", function (next) {
            next.shortcuts.currentColor = entry[0];
          });
        }));
        chip.setAttribute("role", "radio");
        chip.setAttribute("data-color", entry[0]);
        chip.setAttribute("title", entry[1]);
        chip.setAttribute("aria-label", entry[1]);
        paintSwatch(chip, entry[0]);
        chip.appendChild(icon("check"));
        return chip;
      });
      /* 单选组：左右方向键换一种（照原生单选的习惯，换到就选上）。 */
      group.addEventListener("keydown", function (event) {
        var at = chips.indexOf(document.activeElement);
        var key = event.key;
        var to = key === "ArrowRight" || key === "ArrowDown" ? at + 1 : key === "ArrowLeft" || key === "ArrowUp" ? at - 1 : null;
        if (to === null || at < 0) return;
        event.preventDefault();
        var next = chips[(to + chips.length) % chips.length];
        if (next.focus) next.focus();
        next.click();
      });
      ui.current = { li: li, input: input, colorLi: colorLi, chips: chips };
    }

    /* 鼠标操作的只读行：右键删除、⇧ 右键换色（画法在 highlight.js）。 */
    function mouseRow(list, text, shift) {
      var li = list.appendChild(el("li", "fenbi-kb-row fenbi-kb-fixed"));
      var line = li.appendChild(el("div", "fenbi-kb-line"));
      line.appendChild(el("span", "fenbi-kb-name", text));
      var keyText = (shift ? (mac ? "⇧" : "Shift+") : "") + "右键";
      line.appendChild(el("span", "fenbi-keycap fenbi-keycap-fixed", keyText));
      return { li: li, name: text };
    }

    /* 颜色弹层：8 种预设色 + 「自定义…」（才调系统取色器）。放在对话框里（模态对话框外面的东西点不了）。 */
    function buildPalette() {
      ui.palette = dialog.appendChild(el("div", "fenbi-palette"));
      ui.palette.setAttribute("popover", "manual");
      ui.palette.setAttribute("role", "dialog");
      ui.palette.setAttribute("hidden", "");
      var chips = ui.palette.appendChild(el("div", "fenbi-chips"));
      chips.setAttribute("role", "radiogroup");
      chips.setAttribute("aria-label", "预设颜色");
      ui.chips = PRESETS.map(function (preset) {
        var chip = chips.appendChild(button("", "fenbi-chip", function () {
          var i = paletteFor;
          hidePalette(true);
          setColor(i, preset[0]);
        }));
        chip.setAttribute("role", "radio");
        chip.setAttribute("data-color", preset[0]);
        chip.setAttribute("title", preset[1]);
        chip.setAttribute("aria-label", preset[1]);
        paintSwatch(chip, preset[0]);
        chip.appendChild(icon("check"));
        return chip;
      });
      chips.addEventListener("keydown", function (event) {
        var at = ui.chips.indexOf(document.activeElement);
        var key = event.key;
        var to = key === "ArrowRight" || key === "ArrowDown" ? at + 1 : key === "ArrowLeft" || key === "ArrowUp" ? at - 1 : null;
        if (to === null || at < 0) return;
        event.preventDefault();
        ui.chips[(to + ui.chips.length) % ui.chips.length].focus();
      });
      ui.custom = ui.palette.appendChild(button("自定义…", "fenbi-btn fenbi-pal-custom", function () {
        var i = paletteFor;
        hidePalette(true);
        pickCustom(i);
      }));
      ui.picker = dialog.appendChild(el("input", "fenbi-pal-input"));
      ui.picker.setAttribute("type", "color");
      ui.picker.setAttribute("tabindex", "-1");
      ui.picker.setAttribute("aria-hidden", "true");
      /* 系统取色器拖动时一直发 input：只换色块的样子，松手（change）才存。 */
      ui.picker.addEventListener("input", function () {
        var i = Number(ui.picker.getAttribute("data-index"));
        if (ui.wellButtons[i]) paintSwatch(ui.wellButtons[i], String(ui.picker.value).toLowerCase());
      });
      ui.picker.addEventListener("change", function () {
        setColor(Number(ui.picker.getAttribute("data-index")), String(ui.picker.value).toLowerCase());
      });
    }

    function paintSwatch(node, color) {
      if (node.style.setProperty) node.style.setProperty("--c", color);
      else node.style["--c"] = color;
    }

    function colorName(color) {
      for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i][0] === color) return PRESETS[i][1];
      return "自定义";
    }

    function setColor(i, color) {
      if (i < 0 || !/^#[0-9a-f]{6}$/.test(color)) return;
      change("highlight", function (next) {
        next.highlight.colors[i] = color;
      });
    }

    function showPalette(i) {
      hidePalette(false);
      paletteFor = i;
      ui.palette.setAttribute("aria-label", "第 " + (i + 1) + " 种颜色");
      paintPalette();
      ui.palette.removeAttribute("hidden");
      if (ui.palette.showPopover) {
        try {
          ui.palette.showPopover();
        } catch (e) {
          /* 不支持 popover 的老网页组件：靠 hidden 和 position: fixed 也能显示。 */
        }
      }
      var rect = ui.wellButtons[i].getBoundingClientRect();
      var width = ui.palette.offsetWidth || 0;
      var edge = ui.wells.getBoundingClientRect().right;
      ui.palette.style.top = rect.bottom + 8 + "px";
      ui.palette.style.left = Math.max(8, Math.min(rect.left - 12, edge - width, (window.innerWidth || 0) - width - 8)) + "px";
      var chosen = null;
      ui.chips.forEach(function (chip) {
        if (chip.getAttribute("aria-checked") === "true") chosen = chip;
      });
      var target = chosen || ui.chips[0];
      if (target.focus) target.focus();
    }

    /* 收起颜色弹层；refocus 为真时焦点回到刚才那个色块。 */
    function hidePalette(refocus) {
      if (paletteFor < 0 || !ui.palette) return;
      var i = paletteFor;
      paletteFor = -1;
      if (ui.palette.hidePopover) {
        try {
          ui.palette.hidePopover();
        } catch (e) {
          /* 没开成 popover 的也一样靠 hidden 收起。 */
        }
      }
      ui.palette.setAttribute("hidden", "");
      if (refocus && ui.wellButtons[i] && ui.wellButtons[i].focus) ui.wellButtons[i].focus();
    }

    function paintPalette() {
      if (paletteFor < 0) return;
      var color = settings.highlight.colors[paletteFor];
      ui.chips.forEach(function (chip) {
        chip.setAttribute("aria-checked", chip.getAttribute("data-color") === color ? "true" : "false");
      });
      ui.custom.setAttribute("aria-pressed", colorName(color) === "自定义" ? "true" : "false");
    }

    /* 「自定义…」：系统取色器开在那个色块的位置。 */
    function pickCustom(i) {
      var rect = ui.wellButtons[i].getBoundingClientRect();
      ui.picker.setAttribute("data-index", String(i));
      ui.picker.value = settings.highlight.colors[i];
      ui.picker.style.left = rect.left + "px";
      ui.picker.style.top = rect.top + "px";
      if (ui.picker.showPicker) {
        try {
          ui.picker.showPicker();
          return;
        } catch (e) {
          /* 落到下面的 click。 */
        }
      }
      if (ui.picker.click) ui.picker.click();
    }

    /* ── 划词标记：保存、清除 ───────────────────────────────── */

    /* 「保存」一项管两个存盘字段：不保存 → remember=false（保存天数不动）；其余 → remember=true + 天数。 */
    function keepValue(h) {
      return h.remember ? String(h.retentionDays) : "off";
    }

    /* 每选一次都作废上一次的统计和还开着的确认（审查 PR #22 #2）：统计回执回来、点确认时都核对
     * 这还是最新的那次选择，不是就丢掉——迟到的回执不能把用户后选的「不保存」改回去。 */
    function changeKeep(value) {
      var asked = ++keepAsk;
      pendingKeep = null;
      if (asking && asking.keep) note(ui.markNote, null);
      var latest = function () {
        return attached && asked === keepAsk;
      };
      var refocus = function () {
        var input = ui.keep.checked();
        if (!quiet && input && input.focus) input.focus();
      };
      if (value === "off") {
        change("highlight", function (next) {
          next.highlight.remember = false;
        });
        return;
      }
      var days = Number(value);
      var write = function (next) {
        next.highlight.remember = true;
        next.highlight.retentionDays = days;
      };
      /* 会删东西的情况：改成 N 天，而**已经存下的**是永久、更长的天数，或者不保存。按已存下的比，不按界面上
       * 还在排队的意图比：排着的那笔可能被拒，排在后面的就成了真正落盘的那笔（PR #22 第 2 轮审查 #2）。
       * Rust 不在保存时删，下次启动才按当时的天数清（marks.rs 的 open），确认写的就是这个时点。 */
      var saved = (store.confirmed() || settings).highlight;
      var loses = days > 0 && (!saved.remember || saved.retentionDays === 0 || days < saved.retentionDays);
      if (!loses) {
        change("highlight", write);
        return;
      }
      pendingKeep = value;
      call("marks_summary", { retentionDays: days }).then(function (counts) {
        if (!latest()) return;
        /* 本机有存档就先确认，哪怕眼下一份都没过期：存档会随时间过期，下次启动按规则删（深审定向复核 #2）。
         * 本机一份都没存时直接存。 */
        var stored = (counts && counts[0]) || 0;
        var expiring = (counts && counts[2]) || 0;
        if (!stored) {
          pendingKeep = null;
          change("highlight", write);
          return;
        }
        ask(ui.markNote, "超过 " + days + " 天没改过的标记，下次启动时删除（现有 " + expiring + " 份）", "改成 " + days + " 天", "fenbi-btn-danger", function () {
          if (!latest()) return;
          pendingKeep = null;
          change("highlight", write);
          refocus();
        }, {
          keep: true,
          dropped: function () {
            if (!latest()) return;
            pendingKeep = null;
            paint();
            refocus();
          },
        });
      }, function (error) {
        console.error("标记统计读取失败", error);
        if (!latest()) return;
        pendingKeep = null;
        note(ui.markNote, "error", "没读到本机标记，请重试");
        paint();
      });
      paint();
    }

    function confirmClear() {
      var count = summary || [0, 0, 0];
      ask(ui.clearNote, "删掉后找不回", "删除 " + count[1] + " 处", "fenbi-btn-danger", function () {
        call("clear_practice_marks").then(function () {
          if (!attached) return;
          summary = [0, 0, 0];
          paint();
          if (ui.clearRow.focus) ui.clearRow.focus();
          say("已清除全部标记");
          loadSummary();
        }, function (error) {
          console.error("清除标记失败", error);
          if (attached) note(ui.clearNote, "error", "清除失败，请重试");
        });
      }, {
        dropped: function () {
          if (!quiet && ui.clearButton.focus && ui.clearButton.getAttribute("hidden") === null) ui.clearButton.focus();
        },
      });
    }

    /* ── 解析页：分栏宽度 ───────────────────────────────────── */

    function validWidth(value) {
      return value >= WIDTH_MIN && value <= WIDTH_MAX && value % 1 === 0;
    }

    function fitWidth(w) {
      return Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, w));
    }

    function windowWidth() {
      var w = Math.round(Number(window.innerWidth) || 0);
      return w > 0 ? w : 0;
    }

    function setWidth(value) {
      widthDraft = false;
      var next = fitWidth(value);
      if (!next || next === settings.split.minWidth) {
        paint();
        return;
      }
      change("review", function (s) {
        s.split.minWidth = next;
      });
    }

    /* 宽度框里合法、和设置不一样、还没提交（没触发 change）的值：关设置页面前存下。 */
    function commit() {
      if (!attached || !settings || !ui.width || !widthDraft) return;
      var raw = String(ui.width.value).trim();
      var value = Number(raw);
      widthDraft = false;
      if (raw === "" || !validWidth(value) || value === settings.split.minWidth) return;
      change("review", function (next) {
        next.split.minWidth = value;
      });
    }

    /* ── 快捷键：录入、改绑、恢复默认、搜索、查键 ──────────────── */

    function itemOf(id) {
      for (var i = 0; i < keys.list.length; i++) if (keys.list[i].id === id) return keys.list[i];
      return null;
    }

    /* 在 now（动作 → 键位）里占着这个键的别的动作（变灰的也算：它们也占着键位）。 */
    function holderIn(now, shortcut, id) {
      for (var i = 0; i < keys.list.length; i++) {
        var other = keys.list[i];
        if (other.id !== id && now[other.id] === shortcut) return other;
      }
      return null;
    }

    function holder(shortcut, id) {
      return holderIn(bound(settings), shortcut, id);
    }

    function setPair(next, id, shortcut) {
      var pair = copy(next.shortcuts.keys[id] || {});
      pair[platform] = shortcut;
      next.shortcuts.keys[id] = pair;
    }

    /* 这一行眼下用不上就变灰：划词关着、「松手就标」时的标记键、做题快捷键或 Esc 关着。
     * 变灰的动作照样占着键位；别的行录到它的键时问一句改绑。 */
    function rowOff(item, s, markOn) {
      if (item.group === "highlight") return !markOn || (item.id === "markKey" && s.highlight.mode !== "key");
      if (item.group === "question") return !s.shortcuts.question;
      if (item.group === "page") return !s.shortcuts.escape;
      return false;
    }

    function startRecording(id) {
      recording = id;
      lookup = false;
      var where = ui.keyRows[id].note;
      if (where.kind === "error") note(where, null);
      paintKeys();
      var cap = ui.keyRows[id].cap;
      if (cap.focus) cap.focus();
    }

    function stopRecording() {
      if (!recording) return;
      var id = recording;
      recording = null;
      var where = ui.keyRows[id].note;
      if (where.kind === "error") note(where, null);
      paintKeys();
    }

    function stopLookup() {
      if (!lookup) return;
      lookup = false;
      paintKeys();
    }

    function clearFilter() {
      keyFilter = null;
      lookup = false;
      if (ui.query) ui.query.value = "";
      paintKeys();
    }

    /* 这个组合键为什么不能用；能用就返回空串。可用的键、系统键都查 shortcuts.js 的同一份表（settings.rs 落盘也查它）。
     * 和别的动作重了不算不能用：问一句要不要改绑。 */
    function rejectReason(code, shortcut, id) {
      if (/^(Space|Enter|NumpadEnter|Tab)$/.test(code)) return "空格、回车、Tab 不能用";
      if (!keys.validCode(code)) return "这个键不能用";
      if (keys.isSystem(shortcut, mac, id)) return keys.label(shortcut, mac) + " 是系统快捷键";
      return "";
    }

    /* 把 shortcut 绑给 item。expected 是用户确认过要让出这个键的动作（没撞键时为 null）。
     * 改动排在队里，前面那笔若被 Rust 拒，这一笔会套在另一份设置上重放，所以每次重放都重新看眼下谁占着这个键：
     * 还是 expected → 清掉它再绑；没人占（键已空出来）→ 直接绑；换成了别的动作 → 这一笔什么都不改，回头重新问。
     * 不在重放时直接清掉新的持有者：那是用户没同意过的（审查 PR #22 #3）。 */
    /* 返回这一笔真正改了什么 { itemBefore, ownerId, ownerBefore }：每次重放都按当时的底子重记，
     * 所以前面那笔被拒、这一笔换了底子重放后，记下的是真正存下之前的样子（撤销按它退，不把被拒的值写回去）。 */
    function assign(item, shortcut, expected) {
      var stale = null;
      var record = { itemBefore: null, ownerId: null, ownerBefore: null };
      change("key:" + item.id, function (next) {
        var owner = shortcut ? holderIn(bound(next), shortcut, item.id) : null;
        if (owner && owner !== expected) {
          if (!stale) {
            stale = owner;
            Promise.resolve().then(function () {
              reask(item, shortcut, owner);
            });
          }
          return;
        }
        record.itemBefore = copy(next.shortcuts.keys[item.id] || {});
        record.ownerId = owner ? owner.id : null;
        record.ownerBefore = owner ? copy(next.shortcuts.keys[owner.id] || {}) : null;
        if (owner) setPair(next, owner.id, "");
        setPair(next, item.id, shortcut);
      });
      return record;
    }

    /* 在这一行下面问一句要不要把 other 占着的 shortcut 改过来；确认后说一句谁变成了未设置，可撤销。 */
    function askRebind(item, shortcut, other, text) {
      var where = ui.keyRows[item.id].note;
      ask(where, text, "改过来", "fenbi-btn-primary", function () {
        var record = assign(item, shortcut, other);
        done(where, "「" + other.name + "」已变成未设置", function () {
          if (record.itemBefore) {
            change("key:" + item.id, function (next) {
              next.shortcuts.keys[item.id] = copy(record.itemBefore);
              if (record.ownerId) next.shortcuts.keys[record.ownerId] = copy(record.ownerBefore);
            });
          }
          say("已撤销");
          var cap = ui.keyRows[item.id].cap;
          if (cap.focus) cap.focus();
        });
        /* 前面那笔被拒、键已经空出来时，这一笔没清掉任何人：paintKeys 把这句改成实情。 */
        where.rebind = { record: record, item: item, shortcut: shortcut };
        var cap = ui.keyRows[item.id].cap;
        if (cap.focus) cap.focus();
      }, {
        focusConfirm: true,
        dropped: function () {
          var cap = ui.keyRows[item.id].cap;
          if (!quiet && attached && cap.focus && cap.getAttribute("disabled") === null) cap.focus();
        },
      });
    }

    function reask(item, shortcut, owner) {
      if (!attached || !settings) return;
      var now = holder(shortcut, item.id);
      if (bound(settings)[item.id] === shortcut || now !== owner) return;
      var reason = lastRejected && lastRejected.group === "key:" + item.id ? lastRejected.text + "。" : "";
      askRebind(item, shortcut, owner, reason + keys.label(shortcut, mac) + " 已被「" + owner.name + "」占用");
    }

    /* 录到的键、单项「恢复默认」的键：没人占就直接绑；被别的动作占着就问一句改绑，不直接撞存盘校验。 */
    function setOrAsk(item, shortcut) {
      var other = shortcut ? holder(shortcut, item.id) : null;
      if (!other) {
        assign(item, shortcut);
        return;
      }
      paintKeys();
      askRebind(item, shortcut, other, keys.label(shortcut, mac) + " 已被「" + other.name + "」占用");
    }

    function changedCount() {
      var now = bound(settings);
      var fallback = bound(defaults);
      var count = 0;
      keys.list.forEach(function (item) {
        if (now[item.id] !== fallback[item.id]) count++;
      });
      return count;
    }

    function confirmResetKeys() {
      stopRecording();
      var count = changedCount();
      ask(ui.kbStrip, "把改过的 " + count + " 个键恢复默认？", "恢复", "fenbi-btn-danger", function () {
        /* 撤销退回的是这一笔真正存下之前的样子：每次重放都按当时的底子重记（前面排着的那笔可能被拒）。 */
        var record = { before: null };
        change("keys", function (next) {
          record.before = copy(next.shortcuts.keys);
          next.shortcuts.keys = copy(defaults.shortcuts.keys);
        });
        done(ui.kbStrip, "已恢复 " + count + " 个", function () {
          if (!record.before) return;
          change("keys", function (next) {
            next.shortcuts.keys = copy(record.before);
          });
          if (ui.resetAll.focus && ui.resetAll.getAttribute("hidden") === null) ui.resetAll.focus();
        });
        if (ui.query.focus) ui.query.focus();
      }, {
        dropped: function () {
          if (!quiet && ui.resetAll.focus && ui.resetAll.getAttribute("hidden") === null) ui.resetAll.focus();
        },
      });
    }

    function handleKey(event) {
      var plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      var eat = function () {
        event.preventDefault();
        event.stopPropagation();
        return true;
      };
      if (recording) {
        eat();
        var id = recording;
        var item = itemOf(id);
        if (event.key === "Escape" && plain) {
          stopRecording();
          if (ui.keyRows[id].cap.focus) ui.keyRows[id].cap.focus();
          return true;
        }
        if (MODIFIER_CODES.test(event.code || "") || event.repeat) return true;
        var code = keys.codeOf(event);
        if (plain && (code === "Backspace" || code === "Delete")) {
          recording = null;
          assign(item, "");
          say("已设为未设置");
          return true;
        }
        var shortcut = keys.shortcutOf(event);
        var reason = rejectReason(code, shortcut, id);
        if (reason) {
          note(ui.keyRows[id].note, "error", reason);
          return true;
        }
        recording = null;
        setOrAsk(item, shortcut);
        return true;
      }
      if (lookup) {
        eat();
        if (event.key === "Escape" && plain) {
          stopLookup();
          return true;
        }
        if (MODIFIER_CODES.test(event.code || "") || event.repeat) return true;
        keyFilter = keys.shortcutOf(event);
        lookup = false;
        paintKeys();
        var hit = holder(keyFilter, "");
        say(keys.spoken(keyFilter, mac) + (hit ? " 现在是「" + hit.name + "」的键" : " 现在没有分配给任何动作"));
        if (ui.lookup.focus) ui.lookup.focus();
        return true;
      }
      if (event.key !== "Escape" || !plain) return false;
      /* Esc 一层层退：先收颜色弹层，再收正问着的那一问，再清快捷键页的搜索，都没有才关设置页面（toolbar.js）。 */
      if (paletteFor >= 0) {
        hidePalette(true);
        return eat();
      }
      if (asking) {
        note(asking.slot, null);
        return eat();
      }
      if (current === "keys" && ui.built && (keyFilter || String(ui.query.value || ""))) {
        clearFilter();
        return eat();
      }
      return false;
    }

    /* ── 画 ─────────────────────────────────────────────────── */

    function paintRatio(value) {
      ui.ratioValue.textContent = value + "%";
      ui.ratio.setAttribute("aria-valuetext", "左栏 " + value + "%");
    }

    /* 「用当前 1180」：窗口现在多宽写在按钮上，点一下就填进去；和填的一样、或分栏关着时不出现。 */
    function paintWidth() {
      var s = settings.split;
      var w = fitWidth(windowWidth());
      ui.widthNow.textContent = "用当前 " + w;
      ui.widthNow.setAttribute("aria-label", "设为当前窗口宽度 " + w + " 像素");
      show(ui.widthNow, !!windowWidth() && w !== s.minWidth && s.enabled);
    }

    function paintKeys() {
      if (!settings || !ui.built) return;
      var now = bound(settings);
      var fallback = bound(defaults);
      var markOn = supported && settings.highlight.enabled;
      var query = String(ui.query.value || "").trim().toLowerCase();
      var visible = function (item) {
        if (keyFilter && now[item.id] !== keyFilter) return false;
        return !query || item.name.toLowerCase().indexOf(query) >= 0;
      };
      var any = false;
      SECTIONS.forEach(function (sec) {
        var count = 0;
        keys.list.forEach(function (item) {
          if (sec[2].indexOf(item.group) < 0) return;
          var r = ui.keyRows[item.id];
          var off = rowOff(item, settings, markOn);
          var sc = now[item.id];
          var changed = sc !== fallback[item.id];
          var active = recording === item.id;
          var shown = visible(item);
          if (shown) count++;
          show(r.li, shown);
          flag(r.li, "fenbi-kb-off", off);
          flag(r.li, "fenbi-kb-rec", active);
          if (off) r.li.setAttribute("data-off", "");
          else r.li.removeAttribute("data-off");
          r.cap.textContent = active ? "按下新键…" : keys.label(sc, mac);
          flag(r.cap, "fenbi-keycap-unset", !sc && !active);
          r.cap.setAttribute("aria-pressed", active ? "true" : "false");
          r.cap.setAttribute("aria-label", "「" + item.name + "」的快捷键，现在是 " + keys.spoken(sc, mac) + (changed ? "，已改过" : "") + "。点一下重新设置");
          disable(r.cap, off);
          show(r.hint, active);
          var rebind = r.note.kind === "done" ? r.note.rebind : null;
          if (rebind && rebind.record.itemBefore && !rebind.record.ownerId && r.note.textEl) {
            r.note.textEl.textContent = "已改成 " + keys.label(rebind.shortcut, mac);
          }
          show(r.reset, changed && !off && !active);
          r.reset.setAttribute("title", "默认是 " + keys.label(fallback[item.id], mac));
          r.reset.setAttribute("aria-label", "「" + item.name + "」恢复默认键 " + keys.spoken(fallback[item.id], mac));
        });
        if (sec[0] === "question") {
          var sc = settings.shortcuts;
          var quietShown = !keyFilter && QUIET_HINTS.indexOf(query) >= 0;
          show(ui.quietHintsRow, quietShown);
          if (quietShown) count++;
          ui.quietHints.checked = sc.hidePracticeKeyHints;
          /* 两行是一组：搜到其中一行就两行一起出来（只看到灰掉的色块却找不到开关，就不知道怎么让它能用）。 */
          var currentShown = !keyFilter && (!query || CURRENT_BOX.indexOf(query) >= 0 || CURRENT_COLOR.indexOf(query) >= 0);
          if (currentShown) count += 2;
          show(ui.current.li, currentShown);
          show(ui.current.colorLi, currentShown);
          flag(ui.current.li, "fenbi-kb-off", !sc.question);
          flag(ui.current.colorLi, "fenbi-kb-off", !sc.question || !sc.currentBox);
          ui.current.input.checked = !!sc.currentBox;
          disable(ui.current.input, !sc.question);
          ui.current.chips.forEach(function (chip) {
            chip.setAttribute("aria-checked", chip.getAttribute("data-color") === sc.currentColor ? "true" : "false");
            chip.setAttribute("tabindex", chip.getAttribute("data-color") === sc.currentColor ? "0" : "-1");
            disable(chip, !sc.question || !sc.currentBox);
          });
        }
        var section = ui.sections[sec[0]];
        section.mouse.forEach(function (m) {
          var shown = !keyFilter && (!query || m.name.indexOf(query) >= 0);
          if (shown) count++;
          show(m.li, shown);
          flag(m.li, "fenbi-kb-off", !markOn);
        });
        show(section.section, count > 0);
        if (count) any = true;
      });
      show(ui.kbCols, any);
      show(ui.kbEmpty, !any);
      if (!any) ui.kbEmptyText.textContent = keyFilter ? keys.label(keyFilter, mac) + " 没有用到" : "没有「" + String(ui.query.value).trim() + "」";
      ui.questionOn.checked = !!settings.shortcuts.question;
      ui.escapeOn.checked = !!settings.shortcuts.escape;
      show(ui.resetAll, changedCount() > 0);

      var lb = ui.lookup;
      lb.textContent = "";
      lb.setAttribute("aria-pressed", lookup || keyFilter ? "true" : "false");
      if (lookup) {
        lb.appendChild(el("span", "", "按下要查的键…"));
        lb.setAttribute("aria-label", "正在等你按要查的键，按 Esc 取消");
      } else if (keyFilter) {
        lb.appendChild(el("span", "", keys.label(keyFilter, mac)));
        lb.appendChild(icon("clear"));
        lb.setAttribute("aria-label", "正在查 " + keys.spoken(keyFilter, mac) + "，点一下取消");
      } else {
        lb.appendChild(icon("lookup"));
        lb.appendChild(el("span", "", "按键查找"));
        lb.setAttribute("aria-label", "按一下键，查它现在是哪个动作的快捷键");
      }
    }

    /* 按当前设置刷新每个控件的值、变灰和显隐，不重建节点（键盘焦点不丢）。 */
    function paint() {
      if (!settings || !ui.built) return;
      var h = settings.highlight;
      var s = settings.split;
      var now = bound(settings);
      var markOn = supported && h.enabled;

      ui.markOn.checked = markOn;
      disable(ui.markOn, !supported);
      disable(ui.markChildren, !markOn);
      ui.mode.set(h.mode);
      ui.mode.items[1].text.textContent = now.markKey ? "按 " + keys.label(now.markKey, mac) + " 标" : "按键标";
      ui.wellButtons.forEach(function (well, i) {
        paintSwatch(well, h.colors[i]);
        well.setAttribute("aria-label", "第 " + (i + 1) + " 种颜色，现在是" + colorName(h.colors[i]) + "。点一下更换");
      });
      show(ui.resetColors, h.colors.join(",") !== defaults.highlight.colors.join(","));
      ui.review.checked = !!h.review;
      ui.keep.set(pendingKeep !== null ? pendingKeep : keepValue(h));
      /* 存了多少直接写进名称；没有存的就不出按钮（划词关着也留着：关掉功能不等于不想清）。 */
      var stored = !!summary && summary[1] > 0;
      ui.clearName.textContent = stored ? "已存 " + summary[1] + " 处标记" : "没有已存的标记";
      show(ui.clearButton, stored);
      paintPalette();

      ui.expand.set(settings.solution.expand);
      ui.splitOn.checked = !!s.enabled;
      disable(ui.splitChildren, !s.enabled);
      if (document.activeElement !== ui.ratio) {
        ui.ratio.value = String(s.leftPercent);
        paintRatio(s.leftPercent);
      }
      /* 正在输入的宽度不被别的回执（统计、别处的保存）刷回去（审查 PR #22 #4）。 */
      if (!widthDraft) ui.width.value = String(s.minWidth);
      disable(ui.widthDec, s.minWidth <= WIDTH_MIN);
      disable(ui.widthInc, s.minWidth >= WIDTH_MAX);
      paintWidth();

      paintKeys();
    }

    return {
      element: dialog,
      load: load,
      handleKey: handleKey,
      detach: detach,
      page: function () {
        return current;
      },
      dot: function (id, on) {
        if (navItems[id]) show(navItems[id].dot, !!on);
      },
    };
  };
})();
