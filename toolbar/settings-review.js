/* 设置页面「解析页」页：一张卡片放解析展开方式，另一张放左右分栏和它管的左栏宽度（分栏关着时左栏宽度变灰）。
 * 样子照 DESIGN.md，存的字段是 solution.expand 和 split.*。
 *
 * window.__fenbiSettingsPage.pages.review(ctx)：返回 { build(section), paint(settings) }，由主文件（feature-settings.js）调；
 * 解析展开方式有哪些选项、左栏宽度的上下限，按 Rust 的取值规则（ctx.rules()）搭；
 * 窗口变大小时主文件也重画一次（「窗口宽 1280 以上才分栏」跟着窗口宽度显隐）。保存被拒的原因写在这一页的提示位（"review"）。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var el = window.__fenbiUi.el;
  var show = window.__fenbiUi.show;
  var disable = window.__fenbiUi.disable;
  /* 解析展开方式（solution.expand）每个取值在界面上的字。 */
  var EXPAND_TEXT = { site: "跟随粉笔", expand: "全部展开", collapse: "全部折叠" };
  /* 分栏门槛：窗口内容区至少这么宽才分栏。真正按它分栏的是粉笔页面 page/init.js 的 SPLIT_MIN_WIDTH，这里只拿来显示提示，两处要一起改。
   * 负责人定的固定值，不给设置，所以 Rust 不存也不校验它，不在取值规则里。 */
  var SPLIT_MIN_WIDTH = 1280;

  function windowWidth() {
    var w = Math.round(Number(window.innerWidth) || 0);
    return w > 0 ? w : 0;
  }

  ns.pages.review = function (ctx) {
    var rows = ctx.rows;
    var ui = {};

    function build(page) {
      var rules = ctx.rules();
      rows.pageHead(page, "解析页");
      /* 两张卡片：解析展开方式 / 分栏（开关和它管的左栏宽度）。 */
      var expand = rows.row(rows.card(page), "解析展开方式", "fenbi-row-first");
      ui.expand = rows.segmented(expand.ctl, expand.label, "expand", rows.choices(rules.solution.expand, EXPAND_TEXT), function (value) {
        ctx.change("review", function (next) {
          next.solution.expand = value;
        });
      });

      var splitCard = rows.card(page);
      var split = rows.row(splitCard, "左右分栏", "fenbi-row-master", "label");
      /* 分栏开着、窗口眼下不够宽时才出现（paintSplitHint）：门槛不给设置，用户看不到这句就不知道为什么没分栏。 */
      ui.splitHint = split.label.parentNode.appendChild(el("span", "fenbi-row-hint", "窗口宽 " + SPLIT_MIN_WIDTH + " 以上才分栏"));
      ui.splitOn = rows.forControl(split.label, split.ctl.appendChild(rows.switchInput()));
      ui.splitOn.addEventListener("change", function () {
        var on = ui.splitOn.checked;
        ctx.change("review", function (next) {
          next.split.enabled = on;
        });
      });
      ui.splitChildren = splitCard.appendChild(el("fieldset", "fenbi-children fenbi-indent"));

      var ratio = rows.row(ui.splitChildren, "左栏宽度", "", "label");
      ui.ratio = rows.forControl(ratio.label, ratio.ctl.appendChild(el("input", "fenbi-range")));
      ui.ratio.setAttribute("type", "range");
      ui.ratio.setAttribute("min", String(rules.split.leftPercent.min));
      ui.ratio.setAttribute("max", String(rules.split.leftPercent.max));
      /* 存的是整数百分比，一格 1%。 */
      ui.ratio.setAttribute("step", "1");
      ui.ratioValue = ratio.ctl.appendChild(el("span", "fenbi-value fenbi-ratio-value"));
      ui.ratio.addEventListener("input", function () {
        paintRatio(Number(ui.ratio.value));
      });
      ui.ratio.addEventListener("change", function () {
        var value = Number(ui.ratio.value);
        ctx.change("review", function (next) {
          next.split.leftPercent = value;
        });
      });

      ctx.slot("review", rows.slot(splitCard));
    }

    function paintRatio(value) {
      ui.ratioValue.textContent = value + "%";
      ui.ratio.setAttribute("aria-valuetext", "左栏 " + value + "%");
    }

    /* 「窗口宽 1280 以上才分栏」：分栏开着、窗口眼下窄于门槛时才出现；拉宽窗口就收起。 */
    function paintSplitHint(s) {
      var w = windowWidth();
      show(ui.splitHint, !!s.split.enabled && w > 0 && w < SPLIT_MIN_WIDTH);
    }

    function paint(s) {
      ui.expand.set(s.solution.expand);
      ui.splitOn.checked = !!s.split.enabled;
      disable(ui.splitChildren, !s.split.enabled);
      /* 焦点在滑块上时（正拖着或用方向键调）不把值拨回去，这时的数字由 input 事件画。 */
      if (document.activeElement !== ui.ratio) {
        ui.ratio.value = String(s.split.leftPercent);
        paintRatio(s.split.leftPercent);
      }
      paintSplitHint(s);
    }

    return { build: build, paint: paint };
  };
})();
