/* 设置页面「划词标记」页：标题行右边是总开关；一张卡片放标记方式、标记配色、在解析页显示、保存（总开关关着时整组变灰），
 * 另一张是本机存的标记和「清除全部标记…」。样子照 DESIGN.md，存的字段是 highlight.*。
 *
 * window.__fenbiSettingsPage.pages.mark(ctx)：返回 { build(section), paint(settings, defaults) }，由主文件（feature-settings.js）调。
 * 标记方式有哪些选项、标记配色有几种，按 Rust 的取值规则（ctx.rules().highlight）搭。
 * 搭的时候顺带数一次本机存的标记（marks_summary）；色块交给颜色弹层（ctx.palette），保存被拒的原因写在这一页的提示位（"highlight"）。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var el = window.__fenbiUi.el;
  var button = window.__fenbiUi.button;
  var show = window.__fenbiUi.show;
  var disable = window.__fenbiUi.disable;
  /* 标记方式（highlight.mode）每个取值在界面上的字。「按键标」画的时候换成当前的标记键（「按 H 标」）。 */
  var MODE_TEXT = { release: "松手就标", key: "按键标" };

  ns.pages.mark = function (ctx) {
    var rows = ctx.rows;
    var notes = ctx.notes;
    var palette = ctx.palette;
    var ui = {};
    /* 本机存的标记：[练习份数, 标记处数]；还没读到为 null。 */
    var summary = null;

    function build(page) {
      var rules = ctx.rules().highlight;
      var head = rows.pageHead(page, "划词标记");
      ui.markOn = rows.named(head.head.appendChild(rows.switchInput()), head.title);
      ui.markOn.addEventListener("change", function () {
        var on = ui.markOn.checked;
        palette.hide(false);
        ctx.change("highlight", function (next) {
          next.highlight.enabled = on;
        });
      });
      if (!ctx.supported) page.appendChild(el("p", "fenbi-page-sub", "当前系统的网页组件版本较低，用不了划词标记"));
      /* 两张卡片：标记的各项设置（归总开关管）/ 本机已存的标记。 */
      var settingsCard = rows.card(page);
      ui.children = settingsCard.appendChild(el("fieldset", "fenbi-children"));

      var mode = rows.row(ui.children, "标记方式", "fenbi-row-first");
      ui.mode = rows.segmented(mode.ctl, mode.label, "mode", rows.choices(rules.mode, MODE_TEXT), function (value) {
        ctx.change("highlight", function (next) {
          next.highlight.mode = value;
        });
      });

      var colors = rows.row(ui.children, "标记配色");
      ui.resetColors = colors.ctl.appendChild(button("恢复默认", "fenbi-link fenbi-reset-colors", function () {
        palette.hide(false);
        ctx.change("highlight", function (next) {
          next.highlight.colors = ctx.defaults().highlight.colors.slice();
        });
        notes.say("已恢复默认颜色");
        if (ui.wellButtons[0].focus) ui.wellButtons[0].focus();
      }));
      ui.wells = colors.ctl.appendChild(el("div", "fenbi-wells"));
      ui.wells.setAttribute("role", "group");
      rows.named(ui.wells, colors.label);
      ui.wellButtons = [];
      for (var i = 0; i < rules.colors.count; i++) ui.wellButtons.push(well(i));
      palette.anchor(ui.wells, ui.wellButtons);

      var review = rows.row(ui.children, "在解析页显示", "", "label");
      ui.review = rows.forControl(review.label, review.ctl.appendChild(rows.switchInput()));
      ui.review.addEventListener("change", function () {
        var on = ui.review.checked;
        ctx.change("highlight", function (next) {
          next.highlight.review = on;
        });
      });

      /* 开着就是永久保存，标记不自动过期；关掉不读不写文件，已存的不删。 */
      var keep = rows.row(ui.children, "保存", "", "label");
      ui.keep = rows.forControl(keep.label, keep.ctl.appendChild(rows.switchInput()));
      ui.keep.addEventListener("change", function () {
        var on = ui.keep.checked;
        ctx.change("highlight", function (next) {
          next.highlight.remember = on;
        });
      });
      ctx.slot("highlight", rows.slot(settingsCard));

      var storedCard = rows.card(page);
      var clear = rows.row(storedCard, "", "fenbi-clear-row");
      ui.clearRow = clear.line;
      ui.clearRow.setAttribute("tabindex", "-1");
      ui.clearName = clear.label;
      ui.clearButton = clear.ctl.appendChild(button("清除全部标记…", "fenbi-btn fenbi-clear", confirmClear));
      ui.clearNote = rows.slot(storedCard);

      loadSummary();
    }

    /* 第 i 种颜色的色块：上面标着第几种，点了弹出颜色弹层。 */
    function well(i) {
      var node = ui.wells.appendChild(button(String(i + 1), "fenbi-well", function () {
        palette.toggle(i);
      }));
      node.setAttribute("aria-haspopup", "dialog");
      node.setAttribute("title", "第 " + (i + 1) + " 种");
      return node;
    }

    function loadSummary() {
      ctx.call("marks_summary").then(function (counts) {
        if (!ctx.attached() || !counts) return;
        summary = counts;
        ctx.paint();
      }, function (error) {
        console.error("标记统计读取失败", error);
      });
    }

    function confirmClear() {
      var count = summary || [0, 0];
      notes.ask(ui.clearNote, "删掉后找不回", "删除 " + count[1] + " 处", "fenbi-btn-danger", function () {
        ctx.call("clear_practice_marks").then(function () {
          if (!ctx.attached()) return;
          summary = [0, 0];
          ctx.paint();
          if (ui.clearRow.focus) ui.clearRow.focus();
          notes.say("已清除全部标记");
          loadSummary();
        }, function (error) {
          console.error("清除标记失败", error);
          if (ctx.attached()) notes.note(ui.clearNote, "error", "清除失败，请重试");
        });
      }, {
        dropped: function (quiet) {
          if (!quiet && ui.clearButton.focus && ui.clearButton.getAttribute("hidden") === null) ui.clearButton.focus();
        },
      });
    }

    function paint(s, d) {
      var h = s.highlight;
      var now = ctx.bound(s);
      var markOn = ctx.supported && h.enabled;
      ui.markOn.checked = markOn;
      disable(ui.markOn, !ctx.supported);
      disable(ui.children, !markOn);
      ui.mode.set(h.mode);
      ui.mode.items.forEach(function (item) {
        if (item.value === "key") item.text.textContent = now.markKey ? "按 " + ctx.keys.label(now.markKey, ctx.mac) + " 标" : MODE_TEXT.key;
      });
      ui.wellButtons.forEach(function (node, i) {
        palette.swatch(node, h.colors[i]);
        node.setAttribute("aria-label", "第 " + (i + 1) + " 种颜色，现在是" + palette.colorName(h.colors[i]) + "。点一下更换");
      });
      show(ui.resetColors, h.colors.join(",") !== d.highlight.colors.join(","));
      ui.review.checked = !!h.review;
      ui.keep.checked = !!h.remember;
      /* 存了多少直接写进名称；没有存的就不出按钮（划词关着也留着：关掉功能不等于不想清）。 */
      var stored = !!summary && summary[1] > 0;
      ui.clearName.textContent = stored ? "本机全部练习共 " + summary[1] + " 处标记" : "没有已存的标记";
      show(ui.clearButton, stored);
      palette.paint(s);
    }

    return { build: build, paint: paint };
  };
})();
