/* 设置页面的零件：卡片、设置行、开关、分段选项、提示位、页标题和 ⓘ 说明（样子照 DESIGN.md「设置行」）。
 *
 * window.__fenbiSettingsPage.rows()：每次打开设置页面由主文件（feature-settings.js）建一份，交给各页（ctx.rows）。
 * 一份里记着两样东西：控件 id 的流水号（读屏靠 aria-labelledby 指到名称上），和这次建过的 ⓘ（Esc 先收开着的那个，closeTip）。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var el = window.__fenbiUi.el;
  var button = window.__fenbiUi.button;
  var show = window.__fenbiUi.show;
  var INFO_ICON = [14, 14, 1.3, ["M7 1.6a5.4 5.4 0 1 0 0 10.8A5.4 5.4 0 0 0 7 1.6z", "M7 6.4v3.4", "M7 4.4h.1"]];

  ns.rows = function () {
    var ids = 0;
    var tips = [];

    function nextId() {
      return "fenbi-setting-" + ++ids;
    }

    /* 读屏名称指到 label 上（label 没 id 就给一个）。 */
    function named(control, label) {
      if (!label.getAttribute("id")) label.setAttribute("id", nextId());
      control.setAttribute("aria-labelledby", label.getAttribute("id"));
      return control;
    }

    /* 名称是 <label> 时点它就是点控件（开关、滑块）。 */
    function forControl(label, control) {
      if (!control.getAttribute("id")) control.setAttribute("id", nextId());
      label.setAttribute("for", control.getAttribute("id"));
      return named(control, label);
    }

    /* 一组设置一张白卡片（浅灰底上），卡片里一行一项。 */
    function card(parent) {
      return parent.appendChild(el("div", "fenbi-card"));
    }

    /* 一行设置：名称在左、控件在右。返回 { line, label, ctl }，控件放进 ctl。 */
    function row(parent, name, className, labelTag) {
      var line = parent.appendChild(el("div", "fenbi-row" + (className ? " " + className : "")));
      var text = line.appendChild(el("div", "fenbi-row-text"));
      var label = text.appendChild(el(labelTag || "span", "fenbi-row-name", name));
      label.setAttribute("id", nextId());
      var ctl = line.appendChild(el("div", "fenbi-row-ctl"));
      return { line: line, label: label, ctl: ctl };
    }

    /* 开关：原生复选框，role="switch"，样式表把它画成拨钮。 */
    function switchInput(className) {
      var input = el("input", "fenbi-switch" + (className ? " " + className : ""));
      input.setAttribute("type", "checkbox");
      input.setAttribute("role", "switch");
      return input;
    }

    /* 分段选项的 options：取值规则（ctx.rules()）给的取值，按它的顺序配上界面上的字（text：值 → 字）。
     * 没配字的取值直接显示值本身：Rust 加了取值、页面忘了配字时一眼看得出来，不会悄悄少一个选项。 */
    function choices(values, text) {
      return values.map(function (value) {
        return [value, Object.prototype.hasOwnProperty.call(text, value) ? text[value] : value];
      });
    }

    /* 分段选项：原生单选，全部选项直接摆出来。options 是 [[值, 字]…]（一般由 choices 配好），onPick(value) 在用户选了别的时调。 */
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

    /* 一个提示位：紧贴某一行放，提示（settings-notes.js）出现在这里。 */
    function slot(parent) {
      return parent.appendChild(el("div", "fenbi-note-slot"));
    }

    /* 页标题行：h2 在左，这一页的总开关（有的话）放进 head 的右边。整页的读屏名称就是页标题。 */
    function pageHead(page, text) {
      var head = page.appendChild(el("div", "fenbi-page-head"));
      var h2 = head.appendChild(el("h2", "fenbi-page-title", text));
      named(page, h2);
      return { head: head, title: h2 };
    }

    /* 名称后面的 ⓘ 说明（DESIGN.md「目标」里的例外：概念本身要解释的设置才配）。entries 是 [[选项名, 一句说明]…]。
     * toggletip：悬停、键盘聚焦、点击都打开（点击只开不关），鼠标移开或失焦时收起，Esc 先收它（closeTip）。
     * 不用 Popover API：要兼容 macOS 10.15 的网页内核。 */
    function info(r, name, entries) {
      var holder = r.label.parentNode.appendChild(el("span", "fenbi-info"));
      var trigger = holder.appendChild(button("", "fenbi-info-btn"));
      trigger.setAttribute("aria-label", "「" + name + "」的说明");
      trigger.setAttribute("aria-expanded", "false");
      trigger.appendChild(window.__fenbiUi.icon(INFO_ICON));
      var tip = holder.appendChild(el("div", "fenbi-info-tip"));
      tip.setAttribute("role", "tooltip");
      show(tip, false);
      entries.forEach(function (entry) {
        var para = tip.appendChild(el("p", ""));
        para.appendChild(el("strong", "", entry[0] + "："));
        para.appendChild(el("span", "", entry[1]));
      });
      function setTip(open) {
        show(tip, open);
        trigger.setAttribute("aria-expanded", open ? "true" : "false");
      }
      holder.addEventListener("mouseenter", function () {
        setTip(true);
      });
      holder.addEventListener("mouseleave", function () {
        if (document.activeElement !== trigger) setTip(false);
      });
      trigger.addEventListener("focus", function () {
        setTip(true);
      });
      trigger.addEventListener("blur", function () {
        setTip(false);
      });
      trigger.addEventListener("click", function () {
        setTip(true);
      });
      var made = {
        tip: tip,
        close: function () {
          setTip(false);
        },
      };
      tips.push(made);
      return made;
    }

    /* Esc 的第一层：有开着的 ⓘ 说明就收起它，返回 true。 */
    function closeTip() {
      for (var i = 0; i < tips.length; i++) {
        if (tips[i].tip.getAttribute("hidden") === null) {
          tips[i].close();
          return true;
        }
      }
      return false;
    }

    return {
      named: named,
      forControl: forControl,
      card: card,
      row: row,
      switchInput: switchInput,
      choices: choices,
      segmented: segmented,
      slot: slot,
      pageHead: pageHead,
      info: info,
      closeTip: closeTip,
    };
  };
})();
