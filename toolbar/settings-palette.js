/* 设置页面的颜色弹层：点「标记配色」的色块弹出 8 种预设色 + 「自定义…」（才调系统取色器）。样子照 DESIGN.md「设置行」的「标记配色」。
 *
 * window.__fenbiSettingsPage.palette(dialog, ctx)：每次打开设置页面由主文件（feature-settings.js）建一份，交给各页（ctx.palette）。
 *   弹层和取色器放在对话框里（模态对话框外面的东西点不了）。划词标记页搭色块时用 anchor 把色块交过来：弹层贴着色块开、收起时焦点回色块。
 *   用到 ctx.settings()（当前颜色）、ctx.change（选了就存进 highlight.colors）和 ctx.rules()（颜色的写法，不合的不交给 Rust）。
 *   主文件负责收起它：切页、点弹层外面（outside）、窗口变大小、关设置页面、Esc（Esc 时焦点回色块）。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var el = window.__fenbiUi.el;
  var button = window.__fenbiUi.button;
  /* 8 种预设色（色值是设计定下的，和默认的 3 种同一套）：[色值, 名字]。 */
  var PRESETS = [["#ffd8a8", "橙"], ["#fff1a6", "黄"], ["#c3f0c8", "绿"], ["#b8ecea", "青"], ["#c4dcff", "蓝"], ["#dfd2ff", "紫"], ["#ffc9de", "粉"], ["#e3e5ea", "灰"]];
  var CHECK_ICON = [12, 12, 1.8, ["m2.5 6.4 2.3 2.3 4.7-5.2"]];

  /* 色块显示的颜色：样式表按 --c 画。 */
  function swatch(node, color) {
    if (node.style.setProperty) node.style.setProperty("--c", color);
    else node.style["--c"] = color;
  }

  /* 颜色合不合取值规则里的写法（highlight.colors：前缀加几位规定的字符，现在是小写 #rrggbb）。 */
  function validColor(color, rule) {
    var digits = color.slice(rule.prefix.length);
    if (color.indexOf(rule.prefix) !== 0 || digits.length !== rule.digitCount) return false;
    for (var i = 0; i < digits.length; i++) if (rule.digits.indexOf(digits.charAt(i)) < 0) return false;
    return true;
  }

  /* 预设色报名字，别的都是「自定义」。 */
  function colorName(color) {
    for (var i = 0; i < PRESETS.length; i++) if (PRESETS[i][0] === color) return PRESETS[i][1];
    return "自定义";
  }

  ns.palette = function (dialog, ctx) {
    /* 正给第几种颜色选（没开为 -1）；wells / wellButtons 是划词标记页的色块（anchor 交过来）。 */
    var openFor = -1;
    var wells = null;
    var wellButtons = [];

    var box = dialog.appendChild(el("div", "fenbi-palette"));
    box.setAttribute("popover", "manual");
    box.setAttribute("role", "dialog");
    box.setAttribute("hidden", "");
    var chipRow = box.appendChild(el("div", "fenbi-chips"));
    chipRow.setAttribute("role", "radiogroup");
    chipRow.setAttribute("aria-label", "预设颜色");
    var chips = PRESETS.map(function (preset) {
      var chip = chipRow.appendChild(button("", "fenbi-chip", function () {
        var i = openFor;
        hide(true);
        setColor(i, preset[0]);
      }));
      chip.setAttribute("role", "radio");
      chip.setAttribute("data-color", preset[0]);
      chip.setAttribute("title", preset[1]);
      chip.setAttribute("aria-label", preset[1]);
      swatch(chip, preset[0]);
      chip.appendChild(window.__fenbiUi.icon(CHECK_ICON));
      return chip;
    });
    chipRow.addEventListener("keydown", function (event) {
      var at = chips.indexOf(document.activeElement);
      var key = event.key;
      var to = key === "ArrowRight" || key === "ArrowDown" ? at + 1 : key === "ArrowLeft" || key === "ArrowUp" ? at - 1 : null;
      if (to === null || at < 0) return;
      event.preventDefault();
      chips[(to + chips.length) % chips.length].focus();
    });
    var custom = box.appendChild(button("自定义…", "fenbi-btn fenbi-pal-custom", function () {
      var i = openFor;
      hide(true);
      pickCustom(i);
    }));
    var picker = dialog.appendChild(el("input", "fenbi-pal-input"));
    picker.setAttribute("type", "color");
    picker.setAttribute("tabindex", "-1");
    picker.setAttribute("aria-hidden", "true");
    /* 系统取色器拖动时一直发 input：只换色块的样子，松手（change）才存。 */
    picker.addEventListener("input", function () {
      var i = Number(picker.getAttribute("data-index"));
      if (wellButtons[i]) swatch(wellButtons[i], String(picker.value).toLowerCase());
    });
    picker.addEventListener("change", function () {
      setColor(Number(picker.getAttribute("data-index")), String(picker.value).toLowerCase());
    });

    function setColor(i, color) {
      if (i < 0 || !validColor(color, ctx.rules().highlight.colors)) return;
      ctx.change("highlight", function (next) {
        next.highlight.colors[i] = color;
      });
    }

    function show(i) {
      hide(false);
      openFor = i;
      box.setAttribute("aria-label", "第 " + (i + 1) + " 种颜色");
      paint(ctx.settings());
      box.removeAttribute("hidden");
      if (box.showPopover) {
        try {
          box.showPopover();
        } catch (e) {
          /* 不支持 popover 的老网页组件：靠 hidden 和 position: fixed 也能显示。 */
        }
      }
      var rect = wellButtons[i].getBoundingClientRect();
      var width = box.offsetWidth || 0;
      var edge = wells.getBoundingClientRect().right;
      box.style.top = rect.bottom + 8 + "px";
      box.style.left = Math.max(8, Math.min(rect.left - 12, edge - width, (window.innerWidth || 0) - width - 8)) + "px";
      var chosen = null;
      chips.forEach(function (chip) {
        if (chip.getAttribute("aria-checked") === "true") chosen = chip;
      });
      var target = chosen || chips[0];
      if (target.focus) target.focus();
    }

    /* 收起弹层；refocus 为真时焦点回到刚才那个色块。 */
    function hide(refocus) {
      if (openFor < 0) return;
      var i = openFor;
      openFor = -1;
      if (box.hidePopover) {
        try {
          box.hidePopover();
        } catch (e) {
          /* 没开成 popover 的也一样靠 hidden 收起。 */
        }
      }
      box.setAttribute("hidden", "");
      if (refocus && wellButtons[i] && wellButtons[i].focus) wellButtons[i].focus();
    }

    /* 当前色打勾，不是预设色时「自定义…」是按下状态。 */
    function paint(settings) {
      if (openFor < 0) return;
      var color = settings.highlight.colors[openFor];
      chips.forEach(function (chip) {
        chip.setAttribute("aria-checked", chip.getAttribute("data-color") === color ? "true" : "false");
      });
      custom.setAttribute("aria-pressed", colorName(color) === "自定义" ? "true" : "false");
    }

    /* 「自定义…」：系统取色器开在那个色块的位置。 */
    function pickCustom(i) {
      var rect = wellButtons[i].getBoundingClientRect();
      picker.setAttribute("data-index", String(i));
      picker.value = ctx.settings().highlight.colors[i];
      picker.style.left = rect.left + "px";
      picker.style.top = rect.top + "px";
      if (picker.showPicker) {
        try {
          picker.showPicker();
          return;
        } catch (e) {
          /* 落到下面的 click。 */
        }
      }
      if (picker.click) picker.click();
    }

    return {
      /* 划词标记页把色块交过来：container 是装三个色块的那一组，buttons 是三个色块。 */
      anchor: function (container, buttons) {
        wells = container;
        wellButtons = buttons;
      },
      /* 点色块：开着同一种就收起（焦点回色块），不然给这一种开。 */
      toggle: function (i) {
        if (openFor === i) hide(true);
        else show(i);
      },
      hide: hide,
      isOpen: function () {
        return openFor >= 0;
      },
      paint: paint,
      /* 按下鼠标的地方在弹层和色块外面就收起。 */
      outside: function (target) {
        if (openFor >= 0 && !box.contains(target) && !wells.contains(target)) hide(false);
      },
      swatch: swatch,
      colorName: colorName,
    };
  };
})();
