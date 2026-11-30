/* 设置页面里除「版本与更新」外的几组：划词标记、解析页、题目快捷键、工具栏快捷键（样子照 DESIGN.md）。分两层：
 *
 * window.__fenbiFeatureStore(call)：设置的数据和保存队列。toolbar.js 在工具栏 WebView 启动时建一个，
 *   跟着这个 WebView 活着——设置页面关掉再打开，用的还是同一份队列和同一份「最新的本地意图」，
 *   关掉之前还没确认的保存照常一个接一个发完，重新打开时界面画的就是队列里最新的意图。
 *   call(command, args) 调 Rust（只用 feature_settings / save_feature_settings）。
 *   工具栏启动时就读一次：工具栏按钮上的快捷键提示、工具栏里的快捷键匹配要按用户改过的键位（confirmed()，每次存下后 listen 的回调重画）。
 *
 * window.__fenbiFeatureSettings(deps)：设置页面开着时的那块界面，每次打开新建、关掉丢弃。
 *   deps.store   上面那份数据
 *   deps.call    调 Rust（只用 clear_practice_marks、marks_summary）
 *   deps.keys    shortcuts.js 的快捷键表（window.__fenbiKeys）：每一行快捷键的名称、默认值、录入校验和显示都从它来
 * 返回 { element, load, handleKey, detach }：element 是这几组的容器；load() 拿到设置后画出来（数据层还没读过才读一次）；
 * handleKey(event) 在录快捷键、或结果行正问着「确认 / 取消」时吃掉按键（返回 true），工具栏自己的快捷键和 Esc 关设置页面就不会响应；
 * detach() 在设置页面关掉时调：先把宽度框里没提交的合法值存下，之后保存的回执不再画到这块界面上。
 *
 * 每改一项就把整份设置交给 Rust 保存（Rust 校验、写盘、推给粉笔页面）。改动按操作顺序排队：
 * 界面按「Rust 确认过的那份 + 还没确认的改动依次套上」画，同一时间只有一个保存在路上，
 * 下一个保存从最新的本地意图算整份，连改两项不会互相盖掉。某次保存被拒，就丢掉那一批改动、
 * 退回去并在这一组底下说原因，后面排着的改动照常保存。
 */
(function () {
  "use strict";

  var MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS|CapsLock|Fn)/;
  /* 「保存标记」：off 是 remember=false，数字是 remember=true 时的保存天数（0 = 一直保存）。 */
  var KEEP = [["off", "不保存"], ["7", "保存 7 天"], ["30", "保存 30 天"], ["90", "保存 90 天"], ["0", "一直保存"]];
  var EXPAND = [["site", "跟随粉笔（答错的展开）"], ["expand", "全部展开"], ["collapse", "全部折叠"]];
  var WIDTH_MIN = 960;
  var WIDTH_MAX = 2560;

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
    /* 划词标记靠 CSS Custom Highlight API；工具栏和粉笔页面是同一个系统网页组件，这里没有，页面里也没有。 */
    var supported = typeof CSS !== "undefined" && !!CSS && !!CSS.highlights;
    var root = el("div", "fenbi-features");
    /* settings：界面按它画（数据层的最新意图）；defaults 给「恢复默认」。 */
    var settings = null;
    var defaults = null;
    var ui = {};
    /* 正在录的那一行：{ id, group }（group 是结果行所在的那一组）。 */
    var recording = null;
    /* 结果行里正等用户点「确认 / 取消」的那一问：{ group, dropped }。同一组的结果行换成别的内容就算取消。 */
    var asking = null;
    /* 本机存的标记：[练习份数, 标记处数, 按当前保存期会过期的份数]；还没读到为 null。 */
    var summary = null;
    /* 「保存标记」改短、正等统计或确认时下拉框先停在新选的值上；取消就退回。
     * keepAsk 是「保存标记」第几次选择：每选一次加一，之前那次的统计回执和确认一律作废。 */
    var pendingKeep = null;
    var keepAsk = 0;
    /* 宽度框里打了字、还没提交（change）：重画不覆盖它，关设置页面时由 commit() 存下。 */
    var widthDraft = false;
    /* 最近一次被拒的保存 { group, text }：排队的改绑重放时要重新问，同一组的结果行把原因一并带上。 */
    var lastRejected = null;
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
      loadSummary();
      window.addEventListener("resize", onResize);
    }

    /* 关掉设置页面（Esc、关闭按钮、齿轮、快捷键都走到这里）：宽度框里改了还没提交的合法值先存下，不丢改动。 */
    function detach() {
      commit();
      attached = false;
      store.detach(self);
      if (window.removeEventListener) window.removeEventListener("resize", onResize);
    }

    function settled(groups) {
      groups.forEach(function (group) {
        if (recording && recording.group === group) return;
        if (asking && asking.group === group) return;
        showStatus(group, null);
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
      if (attached && settings && ui.width) paintWidth();
    }

    /* ── 行和控件 ─────────────────────────────────────── */

    /* sub 传字符串（哪怕是空串）就留一行副文字，之后可以改。 */
    function row(card, name, sub) {
      var line = card.appendChild(el("div", "fenbi-card-row fenbi-setting"));
      var text = line.appendChild(el("div", "fenbi-card-text"));
      var label = text.appendChild(el("div", "fenbi-setting-name", name));
      var subline = typeof sub === "string" ? text.appendChild(el("div", "fenbi-card-sub", sub)) : null;
      return { line: line, label: label, sub: subline };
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
      return { line: r.line, sub: r.sub, input: input, read: read };
    }

    function select(card, name, options, sub, main) {
      var r = row(card, name, sub);
      if (main) r.line.className += " fenbi-setting-main";
      var input = labelled(el("select", "fenbi-select"), r.label);
      options.forEach(function (option) {
        var item = input.appendChild(el("option", "", option[1]));
        item.setAttribute("value", String(option[0]));
      });
      r.line.appendChild(input);
      return { line: r.line, input: input };
    }

    /* 改了就存的下拉框。 */
    function choice(card, name, options, read, write, group, sub, main) {
      var made = select(card, name, options, sub, main);
      made.read = read;
      made.input.addEventListener("change", function () {
        var value = made.input.value;
        change(group, function (next) {
          write(next, value);
        });
      });
      return made;
    }

    function button(text, className, onClick) {
      var node = el("button", "fenbi-btn" + (className ? " " + className : ""), text);
      node.setAttribute("type", "button");
      node.addEventListener("click", onClick);
      return node;
    }

    /* 「此刻没用的就不出现」：不用的行和按钮藏起来，不是置灰。 */
    function show(node, visible) {
      if (visible) node.removeAttribute("hidden");
      else node.setAttribute("hidden", "");
    }

    /* 一行快捷键：名称、这一项的「恢复默认」（改过才出现）、录入框（贴右；点一下进入录入，按下组合键就保存，Esc 或点别处取消）。 */
    function recorder(card, item, group) {
      var r = row(card, item.name);
      var key = labelled(el("button", "fenbi-btn fenbi-key"), r.label);
      key.setAttribute("type", "button");
      key.setAttribute("data-fenbi-key", item.id);
      key.addEventListener("click", function () {
        if (recording && recording.id === item.id) stopRecording();
        else startRecording(item.id, group);
      });
      key.addEventListener("blur", function () {
        if (recording && recording.id === item.id) stopRecording();
      });
      var reset = button("恢复默认", "fenbi-key-reset", function () {
        setOrAsk(group, item, bound(defaults)[item.id], "恢复「" + item.name + "」的默认键吗");
      });
      reset.setAttribute("data-fenbi-key-reset", item.id);
      reset.setAttribute("aria-label", "「" + item.name + "」恢复默认");
      var controls = r.line.appendChild(el("div", "fenbi-key-controls"));
      controls.appendChild(reset);
      controls.appendChild(key);
      ui.keys[item.id] = { line: r.line, button: key, reset: reset };
    }

    function setPair(next, id, shortcut) {
      var pair = copy(next.shortcuts.keys[id] || {});
      pair[platform] = shortcut;
      next.shortcuts.keys[id] = pair;
    }

    /* 把 shortcut 绑给 item。expected 是用户确认过要让出这个键的动作（没撞键时为 null）。
     * 改动排在队里，前面那笔若被 Rust 拒，这一笔会套在另一份设置上重放，所以每次重放都重新看眼下谁占着这个键：
     * 还是 expected → 清掉它再绑；没人占（键已空出来）→ 直接绑；换成了别的动作 → 这一笔什么都不改，回头重新问。
     * 不在重放时直接清掉新的持有者：那是用户没同意过的（审查 PR #22 #3）。 */
    function assign(group, item, shortcut, expected) {
      var stale = null;
      change(group, function (next) {
        var owner = shortcut ? holderIn(bound(next), shortcut, item.id) : null;
        if (owner && owner !== expected) {
          if (!stale) {
            stale = owner;
            Promise.resolve().then(function () {
              reask(group, item, shortcut, owner);
            });
          }
          return;
        }
        if (owner) setPair(next, owner.id, "");
        setPair(next, item.id, shortcut);
      });
    }

    /* 问一句要不要把 other 占着的 shortcut 改绑给 item。 */
    function askRebind(group, item, shortcut, other, text) {
      ask(group, text, "改绑", "fenbi-btn-primary", function () {
        assign(group, item, shortcut, other);
      }, { focusConfirm: true });
    }

    function reask(group, item, shortcut, owner) {
      if (!attached || !settings) return;
      var now = holder(shortcut, item.id);
      if (bound(settings)[item.id] === shortcut || now !== owner) return;
      var reason = lastRejected && lastRejected.group === group ? lastRejected.text + "。" : "";
      askRebind(group, item, shortcut, owner, reason + keys.label(shortcut, mac) + " 现在用于「" + owner.name + "」，仍改绑到「" + item.name + "」吗？原来的会变成未设置");
    }

    function startRecording(id, group) {
      recording = { id: id, group: group };
      showStatus(group, "hint", mac
        ? "请按下新的快捷键，按 ⌫ 设为未设置，Esc 取消"
        : "请按下新的快捷键，按 Backspace 或 Delete 设为未设置，Esc 取消");
      paint();
    }

    function stopRecording() {
      var group = recording && recording.group;
      recording = null;
      if (group) showStatus(group, null);
      paint();
    }

    /* 这个组合键为什么不能用；能用就返回空串。可用的键、系统键都查 shortcuts.js 的同一份表（settings.rs 落盘也查它）。
     * 和别的动作重了不算不能用：问一句要不要改绑（见 handleKey）。 */
    function rejectReason(code, shortcut, id) {
      if (/^(Space|Enter|NumpadEnter|Tab)$/.test(code)) return "空格、回车和 Tab 用来操作页面，请换一个键（Esc 取消）";
      if (!keys.validCode(code)) return "暂不支持这个键，请用字母、数字、方向键或符号键（Esc 取消）";
      if (keys.isSystem(shortcut, mac, id)) return keys.label(shortcut, mac) + " 是系统快捷键，请换一个（Esc 取消）";
      return "";
    }

    /* 在 current（动作 → 键位）里占着这个键的别的动作（停用、藏起来的也算：它们也占着键位）。 */
    function holderIn(current, shortcut, id) {
      for (var i = 0; i < keys.list.length; i++) {
        var other = keys.list[i];
        if (other.id !== id && current[other.id] === shortcut) return other;
      }
      return null;
    }

    function holder(shortcut, id) {
      return holderIn(bound(settings), shortcut, id);
    }

    function itemOf(id) {
      for (var i = 0; i < keys.list.length; i++) if (keys.list[i].id === id) return keys.list[i];
      return null;
    }

    function handleKey(event) {
      var plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      if (!recording) {
        /* 结果行里正问着「确认 / 取消」时，Esc 先收回这一问，不关设置页面。 */
        if (asking && event.key === "Escape" && plain) {
          event.preventDefault();
          event.stopPropagation();
          showStatus(asking.group, null);
          return true;
        }
        return false;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape" && plain) {
        stopRecording();
        return true;
      }
      if (MODIFIER_CODES.test(event.code || "") || event.repeat) return true;
      var id = recording.id;
      var group = recording.group;
      var code = keys.codeOf(event);
      if (plain && (code === "Backspace" || code === "Delete")) {
        recording = null;
        showStatus(group, null);
        assign(group, itemOf(id), "");
        return true;
      }
      var shortcut = keys.shortcutOf(event);
      var reason = rejectReason(code, shortcut, id);
      if (reason) {
        showStatus(group, "error", reason);
        return true;
      }
      recording = null;
      setOrAsk(group, itemOf(id), shortcut, "改绑到这里吗");
      return true;
    }

    /* 录到的键、单项「恢复默认」的键：没人占就直接绑；被别的动作占着就问一句改绑，不直接撞存盘校验。 */
    function setOrAsk(group, item, shortcut, question) {
      var other = shortcut ? holder(shortcut, item.id) : null;
      if (!other) {
        assign(group, item, shortcut);
        return;
      }
      paint();
      askRebind(group, item, shortcut, other, keys.label(shortcut, mac) + " 已用于「" + other.name + "」，" + question + "？原来的会变成未设置");
    }

    function status(card) {
      var slot = card.appendChild(el("div", "fenbi-result-slot"));
      slot.setAttribute("role", "status");
      return slot;
    }

    /* 一组底下的结果行：hint 灰点、error 红点、ok 绿点；kind 为空就撤掉。正问着的那一问被换掉就算取消。 */
    function showStatus(group, kind, text, actions) {
      if (asking && asking.group === group) {
        var was = asking;
        asking = null;
        if (was.dropped) was.dropped();
      }
      var slot = ui[group + "Status"];
      if (!slot) return;
      slot.textContent = "";
      if (!kind) return;
      var line = slot.appendChild(el("div", "fenbi-card-row fenbi-result"));
      line.setAttribute("data-kind", kind);
      line.appendChild(el("span", "fenbi-result-dot")).setAttribute("aria-hidden", "true");
      line.appendChild(el("span", "fenbi-result-text", text));
      (actions || []).forEach(function (node) {
        line.appendChild(node);
      });
      /* 有的组很长，结果行在卡片最底下，窗口不高时会在视口外：报错、要用户点确认时滚到能看见。
       * 只是「请按下新的快捷键」这种提示不滚：录入的按钮自己已经变成「请按快捷键…」，滚一下反而把刚点的那行顶走。 */
      if ((kind === "error" || (actions && actions.length)) && line.scrollIntoView) line.scrollIntoView({ block: "nearest" });
    }

    /* 在结果行里问一句：文字说后果，右边「取消」和确认按钮。会删数据、清设置的默认焦点在「取消」，
     * 只有用户刚按下的意图（改绑）默认焦点在确认上。Esc、点取消、这一组结果行换成别的内容都算取消（调 dropped）。 */
    function ask(group, text, label, style, onConfirm, options) {
      var opts = options || {};
      var cancel = button("取消", "fenbi-ask-cancel", function () {
        showStatus(group, null);
      });
      var go = button(label, style + " fenbi-ask-confirm", function () {
        asking = null;
        showStatus(group, null);
        onConfirm();
      });
      showStatus(group, "hint", text, [cancel, go]);
      asking = { group: group, dropped: opts.dropped, keep: !!opts.keep };
      var target = opts.focusConfirm ? go : cancel;
      if (target.focus) target.focus();
    }

    function confirmClear() {
      var count = summary || [0, 0, 0];
      ask("highlight", "将清空 " + count[0] + " 份练习的 " + count[1] + " 处标记，无法恢复", "确认清除", "fenbi-btn-danger", function () {
        call("clear_practice_marks").then(function () {
          if (!attached) return;
          showStatus("highlight", "ok", "已清除全部标记");
          loadSummary();
        }, function (error) {
          console.error("清除标记失败", error);
          if (attached) showStatus("highlight", "error", "清除失败，请重试");
        });
      });
    }

    function confirmResetKeys() {
      ask("toolbar", "将把所有快捷键恢复为默认", "确认恢复", "fenbi-btn-danger", function () {
        change("toolbar", function (next) {
          next.shortcuts.keys = copy(defaults.shortcuts.keys);
        });
      });
    }

    /* 「保存标记」一项管两个存盘字段：不保存 → remember=false（保存天数不动）；其余 → remember=true + 天数。 */
    function keepValue(h) {
      return h.remember ? String(h.retentionDays) : "off";
    }

    /* 每选一次都作废上一次的统计和还开着的确认（审查 PR #22 #2）：统计回执回来、点确认时都核对
     * 这还是最新的那次选择，不是就丢掉——迟到的回执不能把用户后选的「不保存」改回去。 */
    function changeKeep() {
      var value = ui.keep.input.value;
      var asked = ++keepAsk;
      pendingKeep = null;
      if (asking && asking.keep) showStatus("highlight", null);
      var current = function () {
        return attached && asked === keepAsk;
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
      /* 会删东西的情况：改成 N 天，而**已经存下的**是一直保存、更长的天数，或者不保存。按已存下的比，不按界面上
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
        if (!current()) return;
        /* 本机有存档就先确认，哪怕眼下一份都没过期：存档会随时间过期，下次启动按规则删（深审定向复核 #2）。
         * 本机一份都没存时直接存。 */
        var stored = (counts && counts[0]) || 0;
        var expiring = (counts && counts[2]) || 0;
        if (!stored) {
          pendingKeep = null;
          change("highlight", write);
          return;
        }
        ask("highlight", "改成保存 " + days + " 天后，超过 " + days + " 天没改过的练习标记会在启动应用时删除（现在有 " + expiring + " 份已超过）", "确认", "fenbi-btn-danger", function () {
          if (!current()) return;
          pendingKeep = null;
          change("highlight", write);
        }, {
          keep: true,
          dropped: function () {
            if (!current()) return;
            pendingKeep = null;
            paint();
          },
        });
      }, function (error) {
        console.error("标记统计读取失败", error);
        if (!current()) return;
        pendingKeep = null;
        showStatus("highlight", "error", "没读到本机标记，请重试");
        paint();
      });
      paint();
    }

    function validWidth(value) {
      return value >= WIDTH_MIN && value <= WIDTH_MAX && value % 1 === 0;
    }

    /* 宽度框里合法、和设置不一样、还没提交（没触发 change）的值：关设置页面前存下。 */
    function commit() {
      if (!attached || !settings || !ui.width || ui.width.value === "") return;
      var value = Number(ui.width.value);
      widthDraft = false;
      if (!validWidth(value) || value === settings.split.minWidth) return;
      change("review", function (next) {
        next.split.minWidth = value;
      });
    }

    function windowWidth() {
      var w = Math.round(Number(window.innerWidth) || 0);
      return w > 0 ? w : 0;
    }

    function fitWidth(w) {
      return Math.min(WIDTH_MAX, Math.max(WIDTH_MIN, w));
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

    /* 同一件事放一处：划词标记（连同它的快捷键）、解析页、题目快捷键、工具栏快捷键；「版本与更新」由 toolbar.js 摆。 */
    function build() {
      root.textContent = "";
      ui = { keys: {} };

      var mark = group("划词标记");
      ui.markOn = toggle(mark, "划词标记", "", function (s) {
        return s.highlight.enabled;
      }, function (s, on) {
        s.highlight.enabled = on;
      }, "highlight", true);
      ui.mode = choice(mark, "标记方式", [["release", "松手即标记"], ["key", "选中后按键标记"]], function (s) {
        return s.highlight.mode;
      }, function (s, value) {
        s.highlight.mode = value;
      }, "highlight");

      var colors = row(mark, "颜色");
      ui.colorsLine = colors.line;
      ui.resetColors = colors.line.appendChild(button("恢复默认", "fenbi-reset-colors", function () {
        change("highlight", function (next) {
          next.highlight.colors = defaults.highlight.colors.slice();
        });
      }));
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

      ui.review = toggle(mark, "解析页显示标记", "交卷后保留做题时的标记，也可接着标（仅选择题）", function (s) {
        return s.highlight.review;
      }, function (s, on) {
        s.highlight.review = on;
      }, "highlight");
      ui.keep = select(mark, "保存标记", KEEP, "保存在本机，重开应用后仍在；选不保存时已存的不删");
      ui.keep.input.addEventListener("change", changeKeep);
      var clear = row(mark, "清除全部标记", "");
      ui.clearLine = clear.line;
      ui.clearSub = clear.sub;
      clear.line.appendChild(button("清除…", "fenbi-clear", confirmClear));
      entries(["highlight"]).forEach(function (item) {
        recorder(mark, item, "highlight");
      });
      ui.highlightStatus = status(mark);

      var review = group("解析页");
      ui.expand = choice(review, "答案展开方式", EXPAND, function (s) {
        return s.solution.expand;
      }, function (s, value) {
        s.solution.expand = value;
      }, "review", "进入解析页时自动处理，手动点过的题不再改动", true);
      ui.splitOn = toggle(review, "解析页左右分栏", "窗口够宽时，题目在左、解析在右", function (s) {
        return s.split.enabled;
      }, function (s, on) {
        s.split.enabled = on;
      }, "review");
      var ratio = row(review, "左栏占比");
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
        change("review", function (next) {
          next.split.leftPercent = value;
        });
      });
      var width = row(review, "分栏所需窗口宽度", "");
      ui.widthLine = width.line;
      ui.widthSub = width.sub;
      ui.fitWidth = width.line.appendChild(button("设为当前宽度", "fenbi-fit-width", function () {
        widthDraft = false;
        var value = fitWidth(windowWidth());
        if (!value || value === settings.split.minWidth) return;
        change("review", function (next) {
          next.split.minWidth = value;
        });
      }));
      ui.width = labelled(width.line.appendChild(el("input", "fenbi-number")), width.label);
      ui.width.setAttribute("type", "number");
      ui.width.setAttribute("min", String(WIDTH_MIN));
      ui.width.setAttribute("max", String(WIDTH_MAX));
      width.line.appendChild(el("span", "fenbi-setting-unit", "像素"));
      ui.width.addEventListener("input", function () {
        widthDraft = true;
      });
      ui.width.addEventListener("change", function () {
        widthDraft = false;
        var value = Number(ui.width.value);
        if (ui.width.value === "" || !validWidth(value)) {
          showStatus("review", "error", "请输入 " + WIDTH_MIN + "–" + WIDTH_MAX + " 之间的整数");
          paint();
          return;
        }
        change("review", function (next) {
          next.split.minWidth = value;
        });
      });
      ui.reviewStatus = status(review);

      var question = group("题目快捷键");
      ui.questionOn = toggle(question, "题目快捷键", "对鼠标指着的题目按键操作；翻题与答题卡整页可用，打字时不触发", function (s) {
        return s.shortcuts.question;
      }, function (s, on) {
        s.shortcuts.question = on;
      }, "question", true);
      entries(["question"]).forEach(function (item) {
        recorder(question, item, "question");
      });
      ui.escapeOn = toggle(question, "按键关闭草稿、大图与弹窗", "在笔记框里按会退出输入，已写的字保留", function (s) {
        return s.shortcuts.escape;
      }, function (s, on) {
        s.shortcuts.escape = on;
      }, "question");
      entries(["page"]).forEach(function (item) {
        recorder(question, item, "question");
      });
      ui.questionStatus = status(question);

      var bar = group("工具栏快捷键");
      entries(["toolbar"]).forEach(function (item) {
        recorder(bar, item, "toolbar");
      });
      ui.browserKeysOn = toggle(bar, "屏蔽浏览器自带按键", "没在打字时按 Backspace 不后退；刷新、打印、保存网页等键不响应。打字时删字、跳行首尾照常", function (s) {
        return s.shortcuts.blockBrowserKeys;
      }, function (s, on) {
        s.shortcuts.blockBrowserKeys = on;
      }, "toolbar");
      var resetAll = row(bar, "");
      ui.resetAllLine = resetAll.line;
      ui.resetAllName = resetAll.label;
      ui.resetKeys = resetAll.line.appendChild(button("全部快捷键恢复默认", "fenbi-keys-reset", confirmResetKeys));
      ui.toolbarStatus = status(bar);
    }

    /* 划词主行的副文字：一行说清怎么标、怎么删和换色；清本题、撤销的键在本组快捷键行里，不重复写。 */
    function helpText(h, current) {
      var tail = "右键删除，" + (mac ? "⇧" : "Shift") + "+右键换色";
      if (h.mode !== "key") return "在题目或选项上拖选即标记；" + tail;
      if (!current.markKey) return tail + "（标记键未设置）";
      return "选中文字按 " + keys.label(current.markKey, mac) + " 标记；" + tail;
    }

    /* 这一行快捷键眼下用不上就不出现：划词关着、「松手即标记」时的标记键、题目快捷键或 Esc 关着。
     * 藏起来的动作照样占着键位；别的行录到它的键时问一句改绑（handleKey）。 */
    function keyHidden(item, s, markOn) {
      if (item.group === "highlight") return !markOn || (item.id === "markKey" && s.highlight.mode !== "key");
      if (item.group === "question") return !s.shortcuts.question;
      if (item.group === "page") return !s.shortcuts.escape;
      return false;
    }

    function paintWidth() {
      var w = windowWidth();
      var minWidth = settings.split.minWidth;
      ui.widthSub.textContent = w ? "当前窗口 " + w + " 像素，" + (w >= minWidth ? "够分栏" : "窄于这个宽度时上下排列") : "";
      show(ui.fitWidth, !!w && fitWidth(w) !== minWidth);
    }

    /* 按当前设置刷新每个控件的值和显隐，不重建节点（键盘焦点不丢）。 */
    function paint() {
      if (!settings || !ui.markOn) return;
      var h = settings.highlight;
      var s = settings.split;
      var current = bound(settings);
      var fallback = bound(defaults);
      var markOn = supported && h.enabled;

      ui.markOn.input.checked = markOn;
      if (supported) ui.markOn.input.removeAttribute("disabled");
      else ui.markOn.input.setAttribute("disabled", "");
      ui.markOn.sub.textContent = supported ? helpText(h, current) : "当前系统的网页组件版本较低，暂不支持划词标记";
      [ui.review, ui.splitOn, ui.questionOn, ui.escapeOn, ui.browserKeysOn].forEach(function (item) {
        item.input.checked = item.read(settings);
      });
      [ui.mode, ui.expand].forEach(function (item) {
        item.input.value = item.read(settings);
      });
      ui.keep.input.value = pendingKeep !== null ? pendingKeep : keepValue(h);
      ui.colors.forEach(function (input, i) {
        input.value = h.colors[i];
      });
      [ui.mode.line, ui.colorsLine, ui.review.line, ui.keep.line].forEach(function (line) {
        show(line, markOn);
      });
      show(ui.resetColors, h.colors.join(",") !== defaults.highlight.colors.join(","));
      /* 本机有存档才有「清除全部标记」（划词关着也留着：关掉功能不等于不想清）。 */
      var stored = !!summary && summary[1] > 0;
      show(ui.clearLine, stored);
      if (stored) ui.clearSub.textContent = "已存 " + summary[0] + " 份练习、共 " + summary[1] + " 处标记";

      ui.ratio.value = String(s.leftPercent);
      ui.ratioValue.textContent = s.leftPercent + "%";
      /* 正在输入的宽度不被别的回执（统计、别组的保存）刷回去（审查 PR #22 #4）。 */
      if (!widthDraft) ui.width.value = String(s.minWidth);
      show(ui.ratioLine, s.enabled);
      show(ui.widthLine, s.enabled);
      paintWidth();

      var changed = 0;
      keys.list.forEach(function (item) {
        var line = ui.keys[item.id];
        var active = recording && recording.id === item.id;
        line.button.textContent = active ? "请按快捷键…" : keys.label(current[item.id], mac);
        line.button.setAttribute("aria-pressed", active ? "true" : "false");
        show(line.line, !keyHidden(item, settings, markOn));
        show(line.reset, current[item.id] !== fallback[item.id]);
        if (current[item.id] !== fallback[item.id]) changed++;
      });
      show(ui.resetAllLine, changed > 0);
      ui.resetAllName.textContent = "已改过 " + changed + " 个快捷键";
    }

    return { element: root, load: load, handleKey: handleKey, detach: detach };
  };
})();
