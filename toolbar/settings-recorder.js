/* 快捷键页的按键输入：录键（给一个动作录新键，撞上别的动作时问一句改绑）、查键（按一下键，只留用这个键的动作），
 * 以及和查键一起筛快捷键表的名称搜索（两样一起清：「清除搜索」、Esc）。样子照 DESIGN.md「快捷键页」。
 *
 * window.__fenbiSettingsPage.recorder(ctx)：每次打开设置页面由主文件（feature-settings.js）建一份，交给各页（ctx.recorder）。
 *   快捷键页搭的时候把每一行（row）和搜索框、「按键查找」按钮（search）交过来；画的时候读 recording / looking / filter。
 *   主文件负责：录键、查键时先把按键交给 handleKey（吃掉所有按键）；按下鼠标时调 outside（点别处就取消）；切页时 stop、stopLookup；
 *   Esc 清筛选（filtering / clearFilter）。
 * 改绑的结果写在那一行的提示位上，提示位的 rebind 记着这一笔（快捷键页画的时候按它把结果改成实情）。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var copy = window.__fenbiUi.copy;
  var MODIFIER_CODES = /^(Shift|Control|Alt|Meta|OS|CapsLock|Fn)/;

  ns.recorder = function (ctx) {
    var keys = ctx.keys;
    var mac = ctx.mac;
    var platform = mac ? "mac" : "win";
    var notes = ctx.notes;
    /* 正在录快捷键的那一行（动作 id）；查键：等用户按一下要查的键 / 查到的键位。 */
    var recording = null;
    var lookup = false;
    var keyFilter = null;
    /* 快捷键页交过来的节点：rows[动作 id] = { li, cap, note }；搜索框；「按键查找」按钮。 */
    var rows = {};
    var query = null;
    var lookupButton = null;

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
      return holderIn(ctx.bound(ctx.settings()), shortcut, id);
    }

    function setPair(next, id, shortcut) {
      var pair = copy(next.shortcuts.keys[id] || {});
      pair[platform] = shortcut;
      next.shortcuts.keys[id] = pair;
    }

    function start(id) {
      recording = id;
      lookup = false;
      var where = rows[id].note;
      if (where.kind === "error") notes.note(where, null);
      ctx.paint();
      var cap = rows[id].cap;
      if (cap.focus) cap.focus();
    }

    function stop() {
      if (!recording) return;
      var id = recording;
      recording = null;
      var where = rows[id].note;
      if (where.kind === "error") notes.note(where, null);
      ctx.paint();
    }

    function stopLookup() {
      if (!lookup) return;
      lookup = false;
      ctx.paint();
    }

    /* 点「按键查找」：在查着的筛选就撤掉，不然开始 / 取消等键。 */
    function toggleLookup() {
      stop();
      if (keyFilter) {
        keyFilter = null;
        lookup = false;
      } else lookup = !lookup;
      ctx.paint();
    }

    function clearFilter() {
      keyFilter = null;
      lookup = false;
      if (query) query.value = "";
      ctx.paint();
    }

    /* 这个组合键为什么不能用；能用就返回空串。可用的键、系统键都查 shortcuts.js 的同一份表（settings.rs 落盘也查它）。
     * 和别的动作重了不算不能用：问一句要不要改绑。 */
    function rejectReason(code, shortcut, id) {
      if (/^(Space|Enter|NumpadEnter|Tab)$/.test(code)) return "空格、回车、Tab 不能用";
      if (code === "Escape") return "Esc 留给关闭弹窗，请换一个";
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
      ctx.change("key:" + item.id, function (next) {
        var owner = shortcut ? holderIn(ctx.bound(next), shortcut, item.id) : null;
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
      var where = rows[item.id].note;
      notes.ask(where, text, "改过来", "fenbi-btn-primary", function () {
        var record = assign(item, shortcut, other);
        notes.done(where, "「" + other.name + "」已变成未设置", function () {
          if (record.itemBefore) {
            ctx.change("key:" + item.id, function (next) {
              next.shortcuts.keys[item.id] = copy(record.itemBefore);
              if (record.ownerId) next.shortcuts.keys[record.ownerId] = copy(record.ownerBefore);
            });
          }
          notes.say("已撤销");
          var cap = rows[item.id].cap;
          if (cap.focus) cap.focus();
        });
        /* 前面那笔被拒、键已经空出来时，这一笔没清掉任何人：快捷键页画的时候把这句改成实情。 */
        where.rebind = { record: record, item: item, shortcut: shortcut };
        var cap = rows[item.id].cap;
        if (cap.focus) cap.focus();
      }, {
        focusConfirm: true,
        dropped: function (quiet) {
          var cap = rows[item.id].cap;
          if (!quiet && ctx.attached() && cap.focus && cap.getAttribute("disabled") === null) cap.focus();
        },
      });
    }

    function reask(item, shortcut, owner) {
      if (!ctx.attached() || !ctx.settings()) return;
      var now = holder(shortcut, item.id);
      if (ctx.bound(ctx.settings())[item.id] === shortcut || now !== owner) return;
      var last = ctx.lastRejected();
      var reason = last && last.group === "key:" + item.id ? last.text + "。" : "";
      askRebind(item, shortcut, owner, reason + keys.label(shortcut, mac) + " 已被「" + owner.name + "」占用");
    }

    /* 录到的键、单项「恢复默认」的键：没人占就直接绑；被别的动作占着就问一句改绑，不直接撞存盘校验。 */
    function setOrAsk(item, shortcut) {
      var other = shortcut ? holder(shortcut, item.id) : null;
      if (!other) {
        assign(item, shortcut);
        return;
      }
      ctx.paint();
      askRebind(item, shortcut, other, keys.label(shortcut, mac) + " 已被「" + other.name + "」占用");
    }

    /* 录键、查键时吃掉所有按键（返回 true），工具栏自己的快捷键和 Esc 关设置页面就不会响应。 */
    function handleKey(event) {
      if (!recording && !lookup) return false;
      var plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
      event.preventDefault();
      event.stopPropagation();
      if (recording) {
        var id = recording;
        var item = itemOf(id);
        if (event.key === "Escape" && plain) {
          stop();
          if (rows[id].cap.focus) rows[id].cap.focus();
          return true;
        }
        if (MODIFIER_CODES.test(event.code || "") || event.repeat) return true;
        var code = keys.codeOf(event);
        if (plain && (code === "Backspace" || code === "Delete")) {
          recording = null;
          assign(item, "");
          notes.say("已设为未设置");
          return true;
        }
        var shortcut = keys.shortcutOf(event);
        var reason = rejectReason(code, shortcut, id);
        if (reason) {
          notes.note(rows[id].note, "error", reason);
          return true;
        }
        recording = null;
        setOrAsk(item, shortcut);
        return true;
      }
      if (event.key === "Escape" && plain) {
        stopLookup();
        return true;
      }
      if (MODIFIER_CODES.test(event.code || "") || event.repeat) return true;
      keyFilter = keys.shortcutOf(event);
      lookup = false;
      ctx.paint();
      var hit = holder(keyFilter, "");
      notes.say(keys.spoken(keyFilter, mac) + (hit ? " 现在是「" + hit.name + "」的键" : " 现在没有分配给任何动作"));
      if (lookupButton.focus) lookupButton.focus();
      return true;
    }

    return {
      /* 快捷键页交过来一行：parts 是 { li, cap, note }（整行、键位按钮、这一行的提示位）。 */
      row: function (id, parts) {
        rows[id] = parts;
      },
      /* 快捷键页交过来搜索框和「按键查找」按钮。 */
      search: function (input, button) {
        query = input;
        lookupButton = button;
      },
      recording: function () {
        return recording;
      },
      looking: function () {
        return lookup;
      },
      /* 眼下的筛选：key 是查到的键位（没查为 null），text 是搜索框里的字（去掉首尾空白）。 */
      filter: function () {
        return { key: keyFilter, text: String(query.value || "").trim() };
      },
      /* 有没有在筛（查到的键或搜索框里有字，空白也算）。 */
      filtering: function () {
        return !!(keyFilter || String(query.value || ""));
      },
      start: start,
      stop: stop,
      stopLookup: stopLookup,
      toggleLookup: toggleLookup,
      clearFilter: clearFilter,
      setOrAsk: setOrAsk,
      handleKey: handleKey,
      /* 按下鼠标：录键时点了这一行外面、查键时点了「按键查找」外面，就取消。 */
      outside: function (target) {
        if (recording && !rows[recording].li.contains(target)) stop();
        if (lookup && !lookupButton.contains(target)) stopLookup();
      },
    };
  };
})();
