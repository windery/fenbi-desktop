/* 设置页面的主文件：全屏的模态对话框，左边侧栏（「‹ 返回刷题」、「设置」和四页），右边当前这一页。样子照 DESIGN.md「设置页面」，ADR 0006。
 * 主文件管三件事：侧栏和切页、设置的存取（__fenbiFeatureStore）、什么时候重画；每一页画什么在各自的文件里。分两层：
 *
 * window.__fenbiFeatureStore(call)：设置的数据和保存队列。toolbar.js 在工具栏 WebView 启动时建一个，
 *   跟着这个 WebView 活着——设置页面关掉再打开，用的还是同一份队列和同一份「最新的本地意图」，
 *   关掉之前还没确认的保存照常一个接一个发完，重新打开时界面画的就是队列里最新的意图。
 *   call(command, args) 调 Rust（只用 feature_settings / save_feature_settings）。feature_settings 返回 [当前设置, 默认设置, 取值规则]：
 *   取值规则是 settings.rs 校验用的同一份常量（标记方式、解析展开方式、题目定位有哪些取值，左栏宽度的上下限，标记配色几种、怎么写），
 *   各页按它画选项、做限制，自己不写这些取值。
 *   工具栏启动时就读一次：工具栏按钮上的快捷键提示、工具栏里的快捷键匹配要按用户改过的键位（confirmed()，每次存下后 listen 的回调重画）。
 *
 * window.__fenbiFeatureSettings(deps)：设置页面开着时的整个对话框，每次打开新建、关掉丢弃。
 *   deps.store    上面那份数据
 *   deps.call     调 Rust（只用 clear_practice_marks、marks_summary）
 *   deps.keys     shortcuts.js 的快捷键表（window.__fenbiKeys）：每一行快捷键的名称、默认值、录入校验和显示都从它来
 *   deps.about    「关于」那一页卡片里的内容（toolbar.js 画：版本号和检查更新的逻辑在它那里）
 *   deps.page     打开时停在哪一页（mark / review / keys / about）
 *   deps.onClose  点「‹ 返回刷题」时调（toolbar.js 走开关设置页面的那条路）
 *   deps.onPage   每次切页后调 onPage(页名)
 * 返回 { element, load, handleKey, detach, page, dot }：element 是 <dialog>（toolbar.js 挂上后 showModal）；load() 读设置、搭好并画出各页；
 * handleKey(event) 在录快捷键、查键、ⓘ 说明、颜色弹层、提问或快捷键页的筛选开着时吃掉按键（返回 true），工具栏自己的快捷键和 Esc 关设置页面就不会响应；
 * detach() 在设置页面关掉时调：收起颜色弹层，之后保存的回执不再画到这块界面上；
 * page() 是现在停在哪一页；dot(页名, 要不要) 给侧栏那一项加 / 去掉小红点（有没看过的新版时「关于」带点）。
 *
 * 每一页是 window.__fenbiSettingsPage.pages 里的一个工厂：pages.<页名>(ctx) 返回 { build(section), paint(settings, defaults) }，
 * 搭一次，之后每次设置变了、页面上的状态变了就按状态重画（不重建节点，键盘焦点不丢）。ctx 是主文件给各页的共用件：
 *   rows（settings-rows.js：卡片、行、控件）、notes（settings-notes.js：提示）、palette（settings-palette.js：颜色弹层）、
 *   recorder（settings-recorder.js：录键、查键、搜索）、settings() / defaults() / rules()（取值规则）/ bound(设置)、change(组, 改法)、paint()、
 *   slot(组, 提示位)（保存被拒时原因写在哪）、attached()、lastRejected()，以及 keys、mac、supported、call、about。
 *
 * 每改一项就把整份设置交给 Rust 保存（Rust 校验、写盘、推给粉笔页面）。改动按操作顺序排队：
 * 界面按「Rust 确认过的那份 + 还没确认的改动依次套上」画，同一时间只有一个保存在路上，
 * 下一个保存从最新的本地意图算整份，连改两项不会互相盖掉。某次保存被拒，就丢掉那一批改动、
 * 退回去并在改动那一处旁边说原因，后面排着的改动照常保存。
 */
(function () {
  "use strict";

  var el = window.__fenbiUi.el;
  var button = window.__fenbiUi.button;
  var show = window.__fenbiUi.show;
  var copy = window.__fenbiUi.copy;
  /* 侧栏四页：[页名, 侧栏上的字]，页名也是 window.__fenbiSettingsPage.pages 里的工厂名。 */
  var PAGES = [["mark", "划词标记"], ["review", "解析页"], ["keys", "快捷键"], ["about", "关于"]];
  /* 侧栏的图标：ui.js 的 icon 规格。 */
  var ICONS = {
    mark: [16, 16, 1.4, ["m9.6 2.6 3.8 3.8-5.9 5.9H3.7V8.5z", "M2.5 14.2h11"]],
    review: [16, 16, 1.4, ["M3.6 3h8.8a1.6 1.6 0 0 1 1.6 1.6v6.8a1.6 1.6 0 0 1-1.6 1.6H3.6A1.6 1.6 0 0 1 2 11.4V4.6A1.6 1.6 0 0 1 3.6 3z", "M9.2 3v10"]],
    keys: [16, 16, 1.4, ["M3.2 4h9.6a1.6 1.6 0 0 1 1.6 1.6v4.8a1.6 1.6 0 0 1-1.6 1.6H3.2a1.6 1.6 0 0 1-1.6-1.6V5.6A1.6 1.6 0 0 1 3.2 4z", "M4.4 6.8h.1M6.8 6.8h.1M9.2 6.8h.1M11.6 6.8h.1M5.4 9.4h5.2"]],
    about: [16, 16, 1.4, ["M8 2a6 6 0 1 0 0 12A6 6 0 0 0 8 2z", "M8 7.4v3.4M8 5.2h.1"]],
    back: [16, 16, 1.6, ["M10 3.5 5.5 8l4.5 4.5"]],
  };

  function icon(name) {
    return window.__fenbiUi.icon(ICONS[name]);
  }

  window.__fenbiFeatureStore = function (call) {
    /* confirmed：Rust 最后确认存下的那份；queue：还没确认的改动（按操作顺序）；
     * sending：在路上的那次保存带了 queue 的前几条；view：开着的设置页面（关着时为 null）。 */
    var confirmed = null;
    var defaults = null;
    var rules = null;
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
      call("feature_settings").then(function (reply) {
        var callbacks = waiting;
        waiting = null;
        if (!reply || !reply[0] || !reply[0].highlight || !reply[2]) return;
        if (!confirmed) {
          confirmed = reply[0];
          defaults = reply[1];
          rules = reply[2];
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
      /* Rust 给的取值规则（和 defaults 一起读到，之后不变）。 */
      rules: function () {
        return rules;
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
    var ns = window.__fenbiSettingsPage;
    var store = deps.store;
    var keys = deps.keys;
    var mac = keys.isMac();
    /* settings：界面按它画（数据层的最新意图）；defaults 给「恢复默认」；rules 是取值规则，各页搭的时候按它画选项。
     * 读到之前都是 null，各页也还没搭。 */
    var settings = null;
    var defaults = null;
    var rules = null;
    var built = false;
    var current = deps.page || "mark";
    var attached = true;
    /* 最近一次被拒的保存 { group, text }：排队的改绑重放时要重新问，那一行的提示把原因一并带上。 */
    var lastRejected = null;
    /* 保存被拒时说原因的地方：组 → 提示位（各页搭的时候用 ctx.slot 登记）。 */
    var slots = {};
    var self = {
      saved: function (groups) {
        settings = store.settings();
        settled(groups);
        paint();
      },
      rejected: function (group, text) {
        lastRejected = { group: group, text: text };
        settings = store.settings();
        ctx.notes.note(slotOf(group), "error", text);
        paint();
      },
    };

    /* ── 全屏骨架：侧栏（最上面「‹ 返回刷题」）+ 内容区 ───────────────────── */

    var dialog = el("dialog", "fenbi-settings");
    var box = dialog.appendChild(el("div", "fenbi-settings-box"));
    var side = box.appendChild(el("aside", "fenbi-settings-side"));
    var backButton = side.appendChild(button("", "fenbi-settings-back", function () {
      if (deps.onClose) deps.onClose();
    }));
    backButton.setAttribute("title", "返回刷题 (Esc)");
    backButton.appendChild(icon("back"));
    backButton.appendChild(el("span", "", "返回刷题"));
    var title = side.appendChild(el("h1", "fenbi-settings-title", "设置"));
    title.setAttribute("id", "fenbi-settings-title");
    dialog.setAttribute("aria-labelledby", "fenbi-settings-title");
    var nav = side.appendChild(el("nav", "fenbi-settings-nav"));
    nav.setAttribute("aria-label", "设置分类");
    var main = box.appendChild(el("main", "fenbi-settings-main"));
    var live = dialog.appendChild(el("div", "fenbi-sr"));
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");

    /* ── 给各页的共用件 ─────────────────────────────────────── */

    var ctx = {
      call: deps.call,
      keys: keys,
      mac: mac,
      /* 划词标记靠 CSS Custom Highlight API；工具栏和粉笔页面是同一个系统网页组件，这里没有，页面里也没有。 */
      supported: typeof CSS !== "undefined" && !!CSS && !!CSS.highlights,
      about: deps.about,
      rows: ns.rows(),
      notes: ns.notes(live, function () {
        return attached;
      }),
      settings: function () {
        return settings;
      },
      defaults: function () {
        return defaults;
      },
      rules: function () {
        return rules;
      },
      /* 当前平台每个动作的键位（设置里存的，没存的按快捷键表的默认）。 */
      bound: function (from) {
        return keys.bindings(from, mac);
      },
      change: change,
      paint: paint,
      slot: function (group, where) {
        slots[group] = where;
      },
      attached: function () {
        return attached;
      },
      lastRejected: function () {
        return lastRejected;
      },
    };
    ctx.palette = ns.palette(dialog, ctx);
    ctx.recorder = ns.recorder(ctx);

    var navItems = {};
    var sections = {};
    var views = {};
    PAGES.forEach(function (entry) {
      var id = entry[0];
      var item = nav.appendChild(button("", "fenbi-nav-item", function () {
        go(id);
      }));
      item.setAttribute("data-page", id);
      item.appendChild(icon(id));
      item.appendChild(el("span", "fenbi-nav-text", entry[1]));
      var dot = item.appendChild(el("span", "fenbi-nav-dot"));
      dot.setAttribute("hidden", "");
      navItems[id] = { button: item, dot: dot };
      sections[id] = main.appendChild(el("section", "fenbi-page fenbi-page-" + id));
      views[id] = ns.pages[id](ctx);
    });
    /* 「关于」不靠功能设置，打开就搭（设置读不到也能查新版）；另外三页等设置读到再搭（build）。 */
    views.about.build(sections.about);
    /* 打开时键盘焦点落在当前这一页的侧栏项上（showModal 找 autofocus）。 */
    navItems[current].button.setAttribute("autofocus", "");
    flip(current);

    function flip(id) {
      PAGES.forEach(function (entry) {
        var on = entry[0] === id;
        if (on) navItems[entry[0]].button.setAttribute("aria-current", "page");
        else navItems[entry[0]].button.removeAttribute("aria-current");
        show(sections[entry[0]], on);
      });
    }

    function go(id) {
      if (!sections[id]) return;
      ctx.recorder.stop();
      ctx.recorder.stopLookup();
      ctx.palette.hide(false);
      /* 上一页上正问着的那一问跟着收起（算取消，焦点不跳回去）：不然它藏在别的页上，还会先吃掉一下 Esc。 */
      ctx.notes.dismiss(true);
      current = id;
      flip(id);
      main.scrollTop = 0;
      paint();
      if (deps.onPage) deps.onPage(id);
    }

    /* ── 读设置、搭各页 ──────────────────────────────────────── */

    function load() {
      store.attach(self);
      store.load(function () {
        if (!attached) return;
        settings = store.settings();
        defaults = store.defaults();
        rules = store.rules();
        build();
        paint();
      });
      window.addEventListener("resize", onResize);
      document.addEventListener("mousedown", onMouseDown, true);
    }

    function build() {
      built = true;
      PAGES.forEach(function (entry) {
        if (entry[0] !== "about") views[entry[0]].build(sections[entry[0]]);
      });
    }

    /* 关掉设置页面（Esc、「‹ 返回刷题」、齿轮、快捷键都走到这里）。 */
    function detach() {
      ctx.palette.hide(false);
      attached = false;
      store.detach(self);
      if (window.removeEventListener) window.removeEventListener("resize", onResize);
      if (document.removeEventListener) document.removeEventListener("mousedown", onMouseDown, true);
    }

    /* 窗口变大小：颜色弹层的位置不对了，收起；解析页「窗口宽 1280 以上才分栏」跟着窗口宽度重画。 */
    function onResize() {
      ctx.palette.hide(false);
      if (attached) paint();
    }

    /* 录键、查键时点别处就是取消；颜色弹层点外面就收起。 */
    function onMouseDown(event) {
      ctx.recorder.outside(event.target);
      ctx.palette.outside(event.target);
    }

    function change(group, mutate) {
      store.change(group, mutate);
      settings = store.settings();
      paint();
    }

    /* 保存被拒时说原因的地方：每个改动都记着自己属于哪一组（highlight / review / keys / key:<动作 id>）。 */
    function slotOf(group) {
      if (!built || !Object.prototype.hasOwnProperty.call(slots, group)) return null;
      return slots[group];
    }

    /* 保存成功后撤掉那几处的报错（提问、「已恢复」照留）。 */
    function settled(groups) {
      groups.forEach(function (group) {
        var where = slotOf(group);
        if (where && where.kind === "error") ctx.notes.note(where, null);
      });
    }

    /* 按当前设置重画每一页：只刷新控件的值、变灰和显隐，不重建节点（键盘焦点不丢）。 */
    function paint() {
      if (!settings || !built) return;
      PAGES.forEach(function (entry) {
        views[entry[0]].paint(settings, defaults);
      });
    }

    function handleKey(event) {
      if (ctx.recorder.handleKey(event)) return true;
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
      /* Esc 一层层退：先收 ⓘ 说明和颜色弹层，再收正问着的那一问，再清快捷键页的搜索，都没有才关设置页面（toolbar.js）。 */
      if (ctx.rows.closeTip()) return eat(event);
      if (ctx.palette.isOpen()) {
        ctx.palette.hide(true);
        return eat(event);
      }
      if (ctx.notes.dismiss(false)) return eat(event);
      if (current === "keys" && built && ctx.recorder.filtering()) {
        ctx.recorder.clearFilter();
        return eat(event);
      }
      return false;
    }

    function eat(event) {
      event.preventDefault();
      event.stopPropagation();
      return true;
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
