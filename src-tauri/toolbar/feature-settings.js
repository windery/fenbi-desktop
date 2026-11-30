/* 设置页面里「版本与更新」下面的几组：划词标记、解析页左右分栏、答案与解析、导航与划词快捷键、题目快捷键（样子照 DESIGN.md）。分两层：
 *
 * window.__fenbiFeatureStore(call)：设置的数据和保存队列。toolbar.js 在工具栏 WebView 启动时建一个，
 *   跟着这个 WebView 活着——设置页面关掉再打开，用的还是同一份队列和同一份「最新的本地意图」，
 *   关掉之前还没确认的保存照常一个接一个发完，重新打开时界面画的就是队列里最新的意图。
 *   call(command, args) 调 Rust（只用 feature_settings / save_feature_settings）。
 *   工具栏启动时就读一次：横栏按钮上的快捷键提示、工具栏里的快捷键匹配要按用户改过的键位（confirmed()，每次存下后 listen 的回调重画）。
 *
 * window.__fenbiFeatureSettings(deps)：设置页面开着时的那块界面，每次打开新建、关掉丢弃。
 *   deps.store   上面那份数据
 *   deps.call    调 Rust（只用 clear_practice_marks）
 *   deps.keys    shortcuts.js 的快捷键表（window.__fenbiKeys）：每一行快捷键的名称、默认值、录入校验和显示都从它来
 * 返回 { element, load, handleKey, detach }：element 是这几组的容器；load() 拿到设置后画出来（数据层还没读过才读一次）；
 * handleKey(event) 在录快捷键时吃掉按键（返回 true），工具栏自己的快捷键和 Esc 关设置页面就不会响应；
 * detach() 在设置页面关掉时调，之后保存的回执不再画到这块界面上。
 *
 * 每改一项就把整份设置交给 Rust 保存（Rust 校验、写盘、推给粉笔页面）。改动按操作顺序排队：
 * 界面按「Rust 确认过的那份 + 还没确认的改动依次套上」画，同一时间只有一个保存在路上，
 * 下一个保存从最新的本地意图算整份，连改两项不会互相盖掉。某次保存被拒，就丢掉那一批改动、
 * 退回去并在这一组底下说原因，后面排着的改动照常保存。
 */
(function () {
  "use strict";

  var MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS|CapsLock|Fn)/;
  var RETENTION = [[7, "7 天"], [30, "30 天"], [90, "90 天"], [0, "永久保留"]];
  var EXPAND = [["site", "跟随粉笔"], ["expand", "全部展开"], ["collapse", "全部折叠"]];

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function copy(value) {
    return JSON.parse(JSON.stringify(value));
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
    var root = el("div", "fenbi-features");
    /* settings：界面按它画（数据层的最新意图）；defaults 给「恢复默认」。 */
    var settings = null;
    var defaults = null;
    var ui = {};
    /* 正在录的那一行：{ id, group }（group 是结果行所在的那一组）。 */
    var recording = null;
    var ids = 0;
    var self = {
      saved: function (groups) {
        settings = store.settings();
        settled(groups);
        paint();
      },
      rejected: function (group, text) {
        settings = store.settings();
        showStatus(group, "error", text);
        paint();
      },
    };

    function load() {
      store.attach(self);
      store.load(function () {
        if (!attached) return;
        settings = store.settings();
        defaults = store.defaults();
        build();
        paint();
      });
    }

    var attached = true;
    function detach() {
      attached = false;
      store.detach(self);
    }

    function settled(groups) {
      groups.forEach(function (group) {
        if (!recording || recording.group !== group) showStatus(group, null);
      });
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

    /* ── 行和控件 ─────────────────────────────────────── */

    function row(card, name, sub) {
      var line = card.appendChild(el("div", "fenbi-card-row fenbi-setting"));
      var text = line.appendChild(el("div", "fenbi-card-text"));
      var label = text.appendChild(el("div", "fenbi-setting-name", name));
      if (sub) text.appendChild(el("div", "fenbi-card-sub", sub));
      return { line: line, label: label };
    }

    function labelled(control, label) {
      var id = "fenbi-setting-" + ++ids;
      control.setAttribute("id", id);
      label.setAttribute("id", id + "-label");
      control.setAttribute("aria-labelledby", id + "-label");
      return control;
    }

    /* main：这一组的第一行（主行）；别的是附加行。 */
    function toggle(card, name, sub, read, write, group, main) {
      var r = row(card, name, sub);
      if (main) r.line.className += " fenbi-setting-main";
      var input = labelled(el("input", "fenbi-switch"), r.label);
      input.setAttribute("type", "checkbox");
      input.setAttribute("role", "switch");
      input.addEventListener("change", function () {
        var on = input.checked;
        change(group, function (next) {
          write(next, on);
        });
      });
      r.line.appendChild(input);
      return { line: r.line, input: input, read: read };
    }

    function select(card, name, options, read, write, group, sub, main) {
      var r = row(card, name, sub);
      if (main) r.line.className += " fenbi-setting-main";
      var input = labelled(el("select", "fenbi-select"), r.label);
      options.forEach(function (option) {
        var item = input.appendChild(el("option", "", option[1]));
        item.setAttribute("value", String(option[0]));
      });
      input.addEventListener("change", function () {
        var value = input.value;
        change(group, function (next) {
          write(next, value);
        });
      });
      r.line.appendChild(input);
      return { line: r.line, input: input, read: read };
    }

    /* 一行快捷键：名称、录入框（点一下进入录入，按下组合键就保存；Esc 或点别处取消）、这一项的「恢复默认」。 */
    function recorder(card, item, group) {
      var r = row(card, item.name);
      var button = labelled(el("button", "fenbi-btn fenbi-key"), r.label);
      button.setAttribute("type", "button");
      button.setAttribute("data-fenbi-key", item.id);
      button.addEventListener("click", function () {
        if (recording && recording.id === item.id) stopRecording();
        else startRecording(item.id, group);
      });
      button.addEventListener("blur", function () {
        if (recording && recording.id === item.id) stopRecording();
      });
      var reset = el("button", "fenbi-btn fenbi-key-reset", "恢复默认");
      reset.setAttribute("type", "button");
      reset.setAttribute("data-fenbi-key-reset", item.id);
      reset.setAttribute("aria-label", "「" + item.name + "」恢复默认");
      reset.addEventListener("click", function () {
        setKey(group, item.id, defaultKey(item.id));
      });
      var controls = r.line.appendChild(el("div", "fenbi-key-controls"));
      controls.appendChild(button);
      controls.appendChild(reset);
      ui.keys[item.id] = { line: r.line, button: button, reset: reset, id: item.id };
    }

    function defaultKey(id) {
      return bound(defaults)[id];
    }

    function setKey(group, id, shortcut) {
      change(group, function (next) {
        var pair = copy(next.shortcuts.keys[id] || {});
        pair[platform] = shortcut;
        next.shortcuts.keys[id] = pair;
      });
    }

    function startRecording(id, group) {
      recording = { id: id, group: group };
      showStatus(group, "hint", "请按下新的快捷键，按 Esc 取消");
      paint();
    }

    function stopRecording() {
      var group = recording && recording.group;
      recording = null;
      if (group) showStatus(group, null);
      paint();
    }

    /* 这个组合键为什么不能用；能用就返回空串。可用的键、系统常用键都查 shortcuts.js 的同一份表（settings.rs 落盘也查它）。 */
    function rejectReason(event, shortcut, id) {
      if (!keys.validCode(keys.codeOf(event))) {
        return mac
          ? "不支持此键，请用字母、数字、方向键、F1–F12 或常用符号（可加 ⌘ ⌥ ⌃ ⇧；Esc 取消）"
          : "不支持此键，请用字母、数字、方向键、F1–F12 或常用符号（可加 Ctrl、Alt、Shift；Esc 取消）";
      }
      if (keys.isSystem(shortcut, mac, id)) return keys.label(shortcut, mac) + " 是系统常用快捷键，请换一个（Esc 取消）";
      var current = bound(settings);
      for (var i = 0; i < keys.list.length; i++) {
        var other = keys.list[i];
        if (other.id !== id && current[other.id] === shortcut) {
          return keys.label(shortcut, mac) + " 已用于「" + other.name + "」，请换一个（Esc 取消）";
        }
      }
      return "";
    }

    function handleKey(event) {
      if (!recording) return false;
      event.preventDefault();
      event.stopPropagation();
      var plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (event.key === "Escape" && plain) {
        stopRecording();
        return true;
      }
      if (MODIFIER_CODES.test(event.code || "") || event.repeat) return true;
      var id = recording.id;
      var group = recording.group;
      var shortcut = keys.shortcutOf(event);
      var reason = rejectReason(event, shortcut, id);
      if (reason) {
        showStatus(group, "error", reason);
        return true;
      }
      recording = null;
      setKey(group, id, shortcut);
      return true;
    }

    function status(card) {
      var slot = card.appendChild(el("div", "fenbi-result-slot"));
      slot.setAttribute("role", "status");
      return slot;
    }

    /* 一组底下的结果行：hint 灰点、error 红点、ok 绿点；kind 为空就撤掉。 */
    function showStatus(group, kind, text, actions) {
      var slot = ui[group + "Status"];
      if (!slot) return;
      slot.textContent = "";
      if (!kind) return;
      var line = slot.appendChild(el("div", "fenbi-card-row fenbi-result"));
      line.setAttribute("data-kind", kind);
      line.appendChild(el("span", "fenbi-result-dot")).setAttribute("aria-hidden", "true");
      line.appendChild(el("span", "fenbi-result-text", text));
      (actions || []).forEach(function (button) {
        line.appendChild(button);
      });
      /* 有的组很长，结果行在卡片最底下，窗口不高时会在视口外：报错、要用户点确认时滚到能看见。
       * 只是「请按下新的快捷键」这种提示不滚：录入的按钮自己已经变成「请按快捷键…」，滚一下反而把刚点的那行顶走。 */
      if ((kind === "error" || (actions && actions.length)) && line.scrollIntoView) line.scrollIntoView({ block: "nearest" });
    }

    function button(text, className, onClick) {
      var node = el("button", "fenbi-btn" + (className ? " " + className : ""), text);
      node.setAttribute("type", "button");
      node.addEventListener("click", onClick);
      return node;
    }

    function confirmClear() {
      var cancel = button("取消", "fenbi-clear-cancel", function () {
        showStatus("highlight", null);
      });
      var go = button("确认清除", "fenbi-btn-primary fenbi-clear-confirm", function () {
        call("clear_practice_marks").then(function () {
          showStatus("highlight", "ok", "已清除全部标记");
        }, function (error) {
          console.error("清除标记失败", error);
          showStatus("highlight", "error", "清除失败，请重试");
        });
      });
      showStatus("highlight", "hint", "将清空所有练习的标记，无法恢复", [cancel, go]);
      go.focus && go.focus();
    }

    /* ── 几组 ─────────────────────────────────────────── */

    function group(title) {
      var section = root.appendChild(el("section", "fenbi-settings-section"));
      section.appendChild(el("h2", "fenbi-settings-group", title));
      return section.appendChild(el("div", "fenbi-card"));
    }

    function entries(groups) {
      return keys.list.filter(function (item) {
        return groups.indexOf(item.group) >= 0;
      });
    }

    function build() {
      root.textContent = "";
      ui = { keys: {} };
      var mark = group("划词标记");
      ui.markOn = toggle(mark, "划词标记", "练习和背题页给题目、选项文字标底色", function (s) {
        return s.highlight.enabled;
      }, function (s, on) {
        s.highlight.enabled = on;
      }, "highlight", true);
      ui.help = mark.appendChild(el("div", "fenbi-card-row fenbi-setting fenbi-setting-help"));
      ui.mode = select(mark, "标记方式", [["release", "松手即标记"], ["key", "选中后按键标记"]], function (s) {
        return s.highlight.mode;
      }, function (s, value) {
        s.highlight.mode = value;
      }, "highlight");

      var colors = row(mark, "颜色");
      ui.colorsLine = colors.line;
      var wells = colors.line.appendChild(el("div", "fenbi-colors"));
      ui.colors = [0, 1, 2].map(function (i) {
        var input = wells.appendChild(el("input", "fenbi-color"));
        input.setAttribute("type", "color");
        input.setAttribute("aria-label", "第 " + (i + 1) + " 种颜色");
        input.addEventListener("change", function () {
          var value = input.value.toLowerCase();
          change("highlight", function (next) {
            next.highlight.colors[i] = value;
          });
        });
        return input;
      });
      ui.resetColors = colors.line.appendChild(button("恢复默认", "fenbi-reset-colors", function () {
        change("highlight", function (next) {
          next.highlight.colors = defaults.highlight.colors.slice();
        });
      }));

      ui.review = toggle(mark, "解析页显示标记", "查看答案和解析时显示做题标记，也能接着标、删（仅选择题）", function (s) {
        return s.highlight.review;
      }, function (s, on) {
        s.highlight.review = on;
      }, "highlight");
      ui.remember = toggle(mark, "记住标记", "按练习保存在本机，退出重开仍在", function (s) {
        return s.highlight.remember;
      }, function (s, on) {
        s.highlight.remember = on;
      }, "highlight");
      ui.retention = select(mark, "标记保留时长", RETENTION, function (s) {
        return String(s.highlight.retentionDays);
      }, function (s, value) {
        s.highlight.retentionDays = Number(value);
      }, "highlight");
      var clear = row(mark, "清除全部标记");
      ui.clearLine = clear.line;
      ui.clear = clear.line.appendChild(button("清除…", "fenbi-clear", confirmClear));
      ui.highlightStatus = status(mark);

      var split = group("解析页左右分栏");
      ui.splitOn = toggle(split, "解析页左右分栏", "窗口够宽时，题目在左、解析在右", function (s) {
        return s.split.enabled;
      }, function (s, on) {
        s.split.enabled = on;
      }, "split", true);
      var ratio = row(split, "左栏占比");
      ui.ratioLine = ratio.line;
      ui.ratio = labelled(ratio.line.appendChild(el("input", "fenbi-range")), ratio.label);
      ui.ratio.setAttribute("type", "range");
      ui.ratio.setAttribute("min", "30");
      ui.ratio.setAttribute("max", "70");
      ui.ratio.setAttribute("step", "1");
      ui.ratioValue = ratio.line.appendChild(el("span", "fenbi-setting-value"));
      ui.ratio.addEventListener("input", function () {
        ui.ratioValue.textContent = ui.ratio.value + "%";
      });
      ui.ratio.addEventListener("change", function () {
        var value = Number(ui.ratio.value);
        change("split", function (next) {
          next.split.leftPercent = value;
        });
      });
      var width = row(split, "分栏所需窗口宽度");
      ui.widthLine = width.line;
      ui.width = labelled(width.line.appendChild(el("input", "fenbi-number")), width.label);
      ui.width.setAttribute("type", "number");
      ui.width.setAttribute("min", "960");
      ui.width.setAttribute("max", "2560");
      ui.width.setAttribute("step", "20");
      width.line.appendChild(el("span", "fenbi-setting-unit", "像素"));
      ui.width.addEventListener("change", function () {
        var value = Number(ui.width.value);
        if (!(value >= 960 && value <= 2560) || value % 1) {
          showStatus("split", "error", "请输入 960–2560 之间的整数");
          paint();
          return;
        }
        change("split", function (next) {
          next.split.minWidth = value;
        });
      });
      ui.splitStatus = status(split);

      var answers = group("答案与解析");
      ui.expand = select(answers, "答案展开方式", EXPAND, function (s) {
        return s.solution.expand;
      }, function (s, value) {
        s.solution.expand = value;
      }, "solution", "进入解析页时自动展开或收起解析，手动点过的题不再改动", true);
      ui.solutionStatus = status(answers);

      var shortcuts = group("导航与划词快捷键");
      var head = row(shortcuts, "修改快捷键", "点右侧键位后按下新按键，按 Esc 取消");
      head.line.className += " fenbi-setting-main";
      /* 跨两组：「题目快捷键」那一组的键位也一起恢复。 */
      ui.resetKeys = head.line.appendChild(button("全部快捷键恢复默认", "fenbi-keys-reset", function () {
        change("keys", function (next) {
          next.shortcuts.keys = copy(defaults.shortcuts.keys);
        });
      }));
      entries(["toolbar", "highlight"]).forEach(function (item) {
        recorder(shortcuts, item, "keys");
      });
      ui.keysStatus = status(shortcuts);

      var question = group("题目快捷键");
      ui.questionOn = toggle(question, "题目快捷键", "对鼠标指着的题目按键操作；翻题与答题卡整页可用，打字时不触发", function (s) {
        return s.shortcuts.question;
      }, function (s, on) {
        s.shortcuts.question = on;
      }, "question", true);
      entries(["question"]).forEach(function (item) {
        recorder(question, item, "question");
      });
      ui.escapeOn = toggle(question, "按键关闭草稿与弹窗", "关掉草稿、放大图和弹窗；在笔记框里按则退出输入，不丢字", function (s) {
        return s.shortcuts.escape;
      }, function (s, on) {
        s.shortcuts.escape = on;
      }, "question");
      entries(["page"]).forEach(function (item) {
        recorder(question, item, "question");
      });
      ui.questionStatus = status(question);
    }

    function setDisabled(line, controls, disabled) {
      if (disabled) line.setAttribute("data-disabled", "");
      else line.removeAttribute("data-disabled");
      controls.forEach(function (control) {
        if (disabled) control.setAttribute("disabled", "");
        else control.removeAttribute("disabled");
      });
    }

    function setEnabled(control, enabled) {
      if (enabled) control.removeAttribute("disabled");
      else control.setAttribute("disabled", "");
    }

    /* 一行说清鼠标操作和清本题；显示 / 隐藏、切换标记颜色在「导航与划词快捷键」一组里，不重复写。键未设置时不写键名。 */
    function helpText(h, current) {
      var mark = "拖选文字松手即标";
      if (h.mode === "key") {
        mark = current.markKey ? "选中文字按 " + keys.label(current.markKey, mac) + " 标记" : "选中文字按标记键标记（标记键未设置）";
      }
      var clear = current.clearQuestion ? "；指着题目按 " + keys.label(current.clearQuestion, mac) + " 清除本题标记" : "";
      return mark + "；右键点标记删除、Shift+右键换色" + clear + "。";
    }

    /* 这一行快捷键眼下用不上（整行变灰）：划词关着、「松手即标记」时的标记键、题目快捷键或 Esc 关着。
     * 只是变灰，键位录入和这一项的「恢复默认」照样能点：停用的动作也占着键位，要能预先改掉、腾出被占的键（WP-88 风险 1）。 */
    function keyIdle(item, s) {
      if (item.group === "highlight") return !s.highlight.enabled || (item.id === "markKey" && s.highlight.mode !== "key");
      if (item.group === "question") return !s.shortcuts.question;
      if (item.group === "page") return !s.shortcuts.escape;
      return false;
    }

    /* 按当前设置刷新每个控件的值和可用状态，不重建节点（键盘焦点不丢）。 */
    function paint() {
      if (!settings || !ui.markOn) return;
      var h = settings.highlight;
      var s = settings.split;
      var current = bound(settings);
      var fallback = bound(defaults);
      [ui.markOn, ui.review, ui.remember, ui.splitOn, ui.questionOn, ui.escapeOn].forEach(function (item) {
        item.input.checked = item.read(settings);
      });
      [ui.mode, ui.retention, ui.expand].forEach(function (item) {
        item.input.value = item.read(settings);
      });
      ui.colors.forEach(function (input, i) {
        input.value = h.colors[i];
      });
      ui.help.textContent = helpText(h, current);

      var off = !h.enabled;
      setDisabled(ui.mode.line, [ui.mode.input], off);
      setDisabled(ui.colorsLine, ui.colors, off);
      /* 已经是默认颜色时「恢复默认」置灰。 */
      setEnabled(ui.resetColors, !off && h.colors.join(",") !== defaults.highlight.colors.join(","));
      setDisabled(ui.review.line, [ui.review.input], off);
      setDisabled(ui.remember.line, [ui.remember.input], off);
      setDisabled(ui.retention.line, [ui.retention.input], off || !h.remember);
      setDisabled(ui.help, [], off);

      ui.ratio.value = String(s.leftPercent);
      ui.ratioValue.textContent = s.leftPercent + "%";
      ui.width.value = String(s.minWidth);
      setDisabled(ui.ratioLine, [ui.ratio], !s.enabled);
      setDisabled(ui.widthLine, [ui.width], !s.enabled);

      var changed = false;
      keys.list.forEach(function (item) {
        var line = ui.keys[item.id];
        var active = recording && recording.id === item.id;
        var idle = keyIdle(item, settings);
        line.button.textContent = active ? "请按快捷键…" : keys.label(current[item.id], mac);
        line.button.setAttribute("aria-pressed", active ? "true" : "false");
        setDisabled(line.line, [], idle);
        setEnabled(line.reset, current[item.id] !== fallback[item.id]);
        if (current[item.id] !== fallback[item.id]) changed = true;
      });
      setEnabled(ui.resetKeys, changed);
    }

    return { element: root, load: load, handleKey: handleKey, detach: detach };
  };
})();
