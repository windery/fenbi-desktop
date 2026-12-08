/* 设置页面「快捷键」页：顶上一张卡片只有「做题时隐藏快捷键提示」；再下面一排搜索框、「按键查找」、「全部恢复默认」；
 * 快捷键表分「做题」「划词标记」「通用」三节，一节一张卡片，「做题」一节的节头有做题快捷键总开关、第一行是题目定位（「快捷键作用于」）。
 * 样子照 DESIGN.md「快捷键页」，存的字段是 shortcuts.*，每一行的名称、默认值、显示都从快捷键表（ctx.keys）来。
 *
 * window.__fenbiSettingsPage.pages.keys(ctx)：返回 { build(section), paint(settings, defaults) }，由主文件（feature-settings.js）调。
 * 题目定位有哪些选项按 Rust 的取值规则（ctx.rules().shortcuts.locate）搭。
 * 录键、查键和搜索筛选在 settings-recorder.js（ctx.recorder）：这一页把每一行、搜索框和「按键查找」交给它，画的时候读它的状态。
 * 保存被拒的原因写在搜索框那一排下面（"keys"）或那一行快捷键下面（"key:<动作 id>"）。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var el = window.__fenbiUi.el;
  var button = window.__fenbiUi.button;
  var show = window.__fenbiUi.show;
  var disable = window.__fenbiUi.disable;
  var flag = window.__fenbiUi.flag;
  var copy = window.__fenbiUi.copy;
  var QUIET_HINTS = "做题时隐藏快捷键提示";
  /* 「做题」一节第一行的题目定位，写作「快捷键作用于」（shortcuts.locate，ADR 0010）：两段选项，名称旁一个 ⓘ 说明（DESIGN.md「目标」里的例外）。 */
  var LOCATE = "快捷键作用于";
  /* 题目定位（shortcuts.locate）每个取值在界面上的字，和 ⓘ 里对它的一句说明。 */
  var LOCATE_TEXT = { mouse: "鼠标指着的题", current: "当前题" };
  var LOCATE_TIPS = {
    mouse: "快捷键作用在鼠标指着的那道题，页面上不显示任何东西。",
    current: "快捷键作用在正在看的那道，题目边上有一圈淡蓝线；点一下别的题就换成那道。",
  };
  /* 三节：[节 id, 节名, 归到这一节的快捷键表分组]。 */
  var SECTIONS = [["question", "做题", ["question"]], ["highlight", "划词标记", ["highlight"]], ["window", "通用", ["toolbar"]]];
  /* 划词标记的鼠标操作：「划词标记」一节里两行只读的 [名称, 带不带 ⇧]。「通用」一节末尾另有一行只读的「关闭弹窗 Esc」（Esc 固定，不能改绑）。 */
  var MOUSE = [["删除标记", false], ["标记换色", true]];
  var ICONS = {
    search: [14, 14, 1.5, ["M6 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8z", "m9.2 9.2 3 3"]],
    lookup: [16, 14, 1.4, ["M3.2 4h9.6a1.6 1.6 0 0 1 1.6 1.6v4.8a1.6 1.6 0 0 1-1.6 1.6H3.2a1.6 1.6 0 0 1-1.6-1.6V5.6A1.6 1.6 0 0 1 3.2 4z", "M4.4 6.8h.1M6.8 6.8h.1M9.2 6.8h.1M11.6 6.8h.1M5.4 9.4h5.2"]],
    clear: [10, 10, 1.5, ["m2 2 6 6M8 2 2 8"]],
  };

  function icon(name) {
    return window.__fenbiUi.icon(ICONS[name]);
  }

  ns.pages.keys = function (ctx) {
    var keys = ctx.keys;
    var mac = ctx.mac;
    var rows = ctx.rows;
    var notes = ctx.notes;
    var recorder = ctx.recorder;
    var ui = { keyRows: {} };

    function build(page) {
      rows.pageHead(page, "快捷键");
      /* 页顶一张卡片只放这个开关：它也管工具栏和划词的提示，不归哪一节，也不是快捷键，所以搜索和按键查找不藏它。 */
      var quiet = rows.row(rows.card(page), QUIET_HINTS, "fenbi-row-first", "label");
      ui.quietHints = rows.forControl(quiet.label, quiet.ctl.appendChild(rows.switchInput("fenbi-quiet-hints")));
      ui.quietHints.addEventListener("change", function () {
        var on = ui.quietHints.checked;
        ctx.change("keys", function (next) {
          next.shortcuts.hidePracticeKeyHints = on;
        });
      });

      var tools = page.appendChild(el("div", "fenbi-kb-tools"));
      var search = tools.appendChild(el("div", "fenbi-search"));
      search.appendChild(icon("search"));
      ui.query = search.appendChild(el("input", "fenbi-search-input"));
      ui.query.setAttribute("type", "search");
      ui.query.setAttribute("placeholder", "搜索快捷键名称");
      ui.query.setAttribute("aria-label", "按名称搜索快捷键");
      ui.query.setAttribute("autocomplete", "off");
      ui.query.value = "";
      ui.query.addEventListener("input", function () {
        ctx.paint();
      });
      ui.lookup = tools.appendChild(button("", "fenbi-btn fenbi-kb-lookup", recorder.toggleLookup));
      recorder.search(ui.query, ui.lookup);
      tools.appendChild(el("span", "fenbi-grow"));
      ui.resetAll = tools.appendChild(button("全部恢复默认", "fenbi-btn fenbi-kb-reset-all", confirmResetKeys));
      ui.kbStrip = rows.slot(page);
      ctx.slot("keys", ui.kbStrip);

      ui.kbCols = page.appendChild(el("div", "fenbi-kb-cols"));
      ui.sections = {};
      SECTIONS.forEach(function (sec) {
        var section = ui.kbCols.appendChild(el("section", "fenbi-kb-sec fenbi-card sec-" + sec[0]));
        var head = section.appendChild(el("div", "fenbi-kb-sec-head"));
        var h3 = head.appendChild(el("h3", "", sec[1]));
        rows.named(section, h3);
        if (sec[0] === "question") {
          head.appendChild(el("span", "fenbi-grow"));
          ui.questionOn = head.appendChild(rows.switchInput("fenbi-question-on"));
          ui.questionOn.setAttribute("aria-label", "做题快捷键");
          ui.questionOn.addEventListener("change", function () {
            var on = ui.questionOn.checked;
            ctx.change("keys", function (next) {
              next.shortcuts.question = on;
            });
          });
          /* 题目定位归做题快捷键管，跟着这一节显示和藏起。不放进 fieldset：整组禁用会连 ⓘ 一起禁用，而关着时 ⓘ 也要能看。变灰在 paint 里逐个做。 */
          locateRow(section);
        }
        var list = section.appendChild(el("ul", "fenbi-kb-list"));
        keys.list.forEach(function (item) {
          if (sec[2].indexOf(item.group) >= 0) keyRow(list, item);
        });
        var fixed = [];
        if (sec[0] === "highlight") {
          fixed = MOUSE.map(function (entry) {
            return fixedRow(list, entry[0], (entry[1] ? (mac ? "⇧" : "Shift+") : "") + "右键", true);
          });
        }
        if (sec[0] === "window") fixed = [fixedRow(list, "关闭弹窗", keys.label("Escape", mac), false)];
        ui.sections[sec[0]] = { section: section, fixed: fixed };
      });

      ui.kbEmpty = page.appendChild(el("div", "fenbi-kb-empty"));
      ui.kbEmpty.setAttribute("role", "status");
      ui.kbEmptyText = ui.kbEmpty.appendChild(el("span", ""));
      ui.kbEmpty.appendChild(button("清除搜索", "fenbi-btn fenbi-kb-clear-filter", function () {
        recorder.clearFilter();
        if (ui.query.focus) ui.query.focus();
      }));
      show(ui.kbEmpty, false);
    }

    /* 一行快捷键：名称、录入时的提示或「恢复默认」（改过才出现）、贴右的键位。
     * 点键位或这一行的空白处进入录入，按下组合键就保存，Esc 或点别处取消。 */
    function keyRow(list, item) {
      var li = list.appendChild(el("li", "fenbi-kb-row"));
      li.setAttribute("data-id", item.id);
      var line = li.appendChild(el("div", "fenbi-kb-line"));
      var name = line.appendChild(el("span", "fenbi-kb-name", item.name));
      var hint = line.appendChild(el("span", "fenbi-kb-hint", (mac ? "⌫" : "Backspace") + " 清除 · Esc 取消"));
      show(hint, false);
      var reset = line.appendChild(button("恢复默认", "fenbi-link fenbi-kb-reset", function () {
        recorder.stop();
        recorder.setOrAsk(item, ctx.bound(ctx.defaults())[item.id]);
      }));
      var cap = line.appendChild(button("", "fenbi-keycap", function () {
        if (recorder.recording() === item.id) {
          recorder.stop();
          if (cap.focus) cap.focus();
        } else recorder.start(item.id);
      }));
      cap.setAttribute("data-fenbi-key", item.id);
      /* 点这一行的空白处等于点键位。 */
      line.addEventListener("click", function (event) {
        var target = event.target;
        if (target !== line && target !== name) return;
        if (li.getAttribute("data-off") !== null) return;
        if (recorder.recording() === item.id) recorder.stop();
        else recorder.start(item.id);
      });
      var where = li.appendChild(el("div", "fenbi-note-slot"));
      ui.keyRows[item.id] = { item: item, li: li, name: name, hint: hint, reset: reset, cap: cap, note: where, list: list };
      recorder.row(item.id, { li: li, cap: cap, note: where });
      ctx.slot("key:" + item.id, where);
    }

    /* 题目定位（「快捷键作用于」）一行：名称、ⓘ 说明、两段选项（鼠标指着的题｜当前题）。做题快捷键关着时选项变灰、不可选，ⓘ 照样能看。 */
    function locateRow(parent) {
      var options = rows.choices(ctx.rules().shortcuts.locate, LOCATE_TEXT);
      var r = rows.row(parent, LOCATE, "fenbi-row-locate");
      rows.info(r, LOCATE, options.filter(function (option) {
        return Object.prototype.hasOwnProperty.call(LOCATE_TIPS, option[0]);
      }).map(function (option) {
        return [option[1], LOCATE_TIPS[option[0]]];
      }));
      var seg = rows.segmented(r.ctl, r.label, "locate", options, function (value) {
        ctx.change("keys", function (next) {
          next.shortcuts.locate = value;
        });
      });
      ui.locate = { line: r.line, seg: seg };
    }

    /* 只读行：鼠标操作（右键删除、⇧ 右键换色，画法在 highlight.js）和固定的 Esc。mark 为真的跟着划词总开关变灰。 */
    function fixedRow(list, text, keyText, mark) {
      var li = list.appendChild(el("li", "fenbi-kb-row fenbi-kb-fixed"));
      var line = li.appendChild(el("div", "fenbi-kb-line"));
      line.appendChild(el("span", "fenbi-kb-name", text));
      line.appendChild(el("span", "fenbi-keycap fenbi-keycap-fixed", keyText));
      return { li: li, name: text, mark: mark };
    }

    /* 这一行眼下用不上就变灰：划词关着、「松手就标」时的标记键、做题快捷键关着。
     * 变灰的动作照样占着键位；别的行录到它的键时问一句改绑。 */
    function rowOff(item, s, markOn) {
      if (item.group === "highlight") return !markOn || (item.id === "markKey" && s.highlight.mode !== "key");
      if (item.group === "question") return !s.shortcuts.question;
      return false;
    }

    function changedCount() {
      var now = ctx.bound(ctx.settings());
      var fallback = ctx.bound(ctx.defaults());
      var count = 0;
      keys.list.forEach(function (item) {
        if (now[item.id] !== fallback[item.id]) count++;
      });
      return count;
    }

    function confirmResetKeys() {
      recorder.stop();
      var count = changedCount();
      notes.ask(ui.kbStrip, "把改过的 " + count + " 个键恢复默认？", "恢复", "fenbi-btn-danger", function () {
        /* 撤销退回的是这一笔真正存下之前的样子：每次重放都按当时的底子重记（前面排着的那笔可能被拒）。 */
        var record = { before: null };
        ctx.change("keys", function (next) {
          record.before = copy(next.shortcuts.keys);
          next.shortcuts.keys = copy(ctx.defaults().shortcuts.keys);
        });
        notes.done(ui.kbStrip, "已恢复 " + count + " 个", function () {
          if (!record.before) return;
          ctx.change("keys", function (next) {
            next.shortcuts.keys = copy(record.before);
          });
          if (ui.resetAll.focus && ui.resetAll.getAttribute("hidden") === null) ui.resetAll.focus();
        });
        if (ui.query.focus) ui.query.focus();
      }, {
        dropped: function (quiet) {
          if (!quiet && ui.resetAll.focus && ui.resetAll.getAttribute("hidden") === null) ui.resetAll.focus();
        },
      });
    }

    function paint(s, d) {
      var now = ctx.bound(s);
      var fallback = ctx.bound(d);
      var markOn = ctx.supported && s.highlight.enabled;
      var recording = recorder.recording();
      var lookup = recorder.looking();
      var filter = recorder.filter();
      var query = filter.text.toLowerCase();
      var visible = function (item) {
        if (filter.key && now[item.id] !== filter.key) return false;
        return !query || item.name.toLowerCase().indexOf(query) >= 0;
      };
      var any = false;
      SECTIONS.forEach(function (sec) {
        var count = 0;
        keys.list.forEach(function (item) {
          if (sec[2].indexOf(item.group) < 0) return;
          var r = ui.keyRows[item.id];
          var off = rowOff(item, s, markOn);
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
        var section = ui.sections[sec[0]];
        section.fixed.forEach(function (m) {
          var shown = !filter.key && (!query || m.name.indexOf(query) >= 0);
          if (shown) count++;
          show(m.li, shown);
          flag(m.li, "fenbi-kb-off", m.mark && !markOn);
        });
        show(section.section, count > 0);
        if (count) any = true;
      });
      show(ui.kbCols, any);
      show(ui.kbEmpty, !any);
      if (!any) ui.kbEmptyText.textContent = filter.key ? keys.label(filter.key, mac) + " 没有用到" : "没有「" + filter.text + "」";
      var sc = s.shortcuts;
      ui.questionOn.checked = !!sc.question;
      flag(ui.locate.line, "fenbi-row-off", !sc.question);
      ui.locate.seg.set(sc.locate);
      ui.locate.seg.items.forEach(function (item) {
        disable(item.input, !sc.question);
      });
      ui.quietHints.checked = sc.hidePracticeKeyHints;
      show(ui.resetAll, changedCount() > 0);

      var lb = ui.lookup;
      lb.textContent = "";
      lb.setAttribute("aria-pressed", lookup || filter.key ? "true" : "false");
      if (lookup) {
        lb.appendChild(el("span", "", "按下要查的键…"));
        lb.setAttribute("aria-label", "正在等你按要查的键，按 Esc 取消");
      } else if (filter.key) {
        lb.appendChild(el("span", "", keys.label(filter.key, mac)));
        lb.appendChild(icon("clear"));
        lb.setAttribute("aria-label", "正在查 " + keys.spoken(filter.key, mac) + "，点一下取消");
      } else {
        lb.appendChild(icon("lookup"));
        lb.appendChild(el("span", "", "按键查找"));
        lb.setAttribute("aria-label", "按一下键，查它现在是哪个动作的快捷键");
      }
    }

    return { build: build, paint: paint };
  };
})();
