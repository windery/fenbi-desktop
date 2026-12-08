/* 设置页面的提示：报错、提问、做完了带「撤销」的结果，都紧贴它说的那一行出现，并由读屏播报区念出来（样子照 DESIGN.md「提示」）。
 *
 * window.__fenbiSettingsPage.notes(live, attached)：每次打开设置页面由主文件（feature-settings.js）建一份，交给各页（ctx.notes）。
 *   live      读屏播报区（对话框里的一个 role="status"）
 *   attached  设置页面还开着没有；关掉后晚到的播报不再写
 * 提示放在提示位里（settings-rows.js 的 slot），一个提示位同一时间只有一条，整个设置页面同一时间只有一问。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var el = window.__fenbiUi.el;
  var button = window.__fenbiUi.button;
  var DONE_MS = 12000;
  var INFO_MS = 5000;

  ns.notes = function (live, attached) {
    /* 正等用户点「确认 / 取消」的那一问：{ slot, dropped }。同一个提示位换成别的内容就算取消。 */
    var asking = null;
    /* 收起这一问时焦点不跳回它那一行（切页、别处又问了一句）：交给 dropped(quiet)。 */
    var quiet = false;

    /* 读屏播报：同一句话连着出现也念。 */
    function say(text) {
      live.textContent = "";
      setTimeout(function () {
        if (attached()) live.textContent = text;
      }, 30);
    }

    /* 在提示位里放一条：error 报错；ask 提问（带「取消」和确认）；done 做完了、带「撤销」；info 一句结果。
     * kind 为空就撤掉。这个位置上正问着的那一问被换掉就算取消（调它的 dropped）。
     * done 12 秒、info 5 秒后自己收起；ms 另给时按 ms（只是纠正输入的报错 5 秒收起）。 */
    function note(where, kind, text, buttons, ms) {
      if (!where) return null;
      if (asking && asking.slot === where) {
        var was = asking;
        asking = null;
        if (was.dropped) was.dropped(quiet);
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

    /* 收起正问着的那一问（算取消），返回刚才有没有在问。silently 为真时焦点不跳回它那一行。 */
    function dismiss(silently) {
      if (!asking) return false;
      quiet = silently;
      note(asking.slot, null);
      quiet = false;
      return true;
    }

    /* 问一句：文字只写后果，动作写在确认按钮上。会删数据、清设置的默认焦点在「取消」；
     * 只有用户刚按下的意图（改绑）默认焦点在确认上（options.focusConfirm）。
     * Esc、点取消、这个位置换成别的内容都算取消，调 options.dropped(quiet)。 */
    function ask(where, text, okText, style, onConfirm, options) {
      var opts = options || {};
      /* 同一时间只留一问：别处还开着的那一问先收起（算取消，焦点不跳回去）。 */
      if (asking && asking.slot !== where) dismiss(true);
      var cancel = button("取消", "fenbi-btn fenbi-note-cancel", function () {
        note(where, null);
      });
      var ok = button(okText, "fenbi-btn " + style + " fenbi-note-ok", function () {
        if (asking && asking.slot === where) asking = null;
        note(where, null);
        onConfirm();
      });
      note(where, "ask", text, [cancel, ok]);
      asking = { slot: where, dropped: opts.dropped };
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

    return { say: say, note: note, ask: ask, done: done, dismiss: dismiss };
  };
})();
