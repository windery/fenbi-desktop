/* JS 行为测试的替身环境：最小 DOM + 可控时钟 + 可观察的导航。
 *
 * 为什么不用 jsdom：注入脚本和本地工具栏只用到有限的 DOM 接口，测试还需
 * 精确控制时钟和导航历史。jsdom 不执行真实的 location 导航，故在这里按需实现。
 *
 * ⚠️ 这是替身，不是浏览器。通过它只证明**包装层自己的调度逻辑**；
 * 真实 WebView 里的登录行为必须另外人工验证（见 CONTRIBUTING.md）。
 *
 * 通过 FENBI_INIT_JS=<path> 可以让测试跑另一份 init.js —— 用来验证"修复前的
 * 代码确实让这些用例变红"。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_INIT_JS = path.join(REPO_ROOT, "src-tauri/init.js");

export const TARGET_URL = "https://www.fenbi.com/spa/tiku/guide/catalog";
export const CATALOG_PATH = "/spa/tiku/guide/catalog";
export const PRACTICE_URL = "https://spa.fenbi.com/ti/exam/exercise/1234567";

/** Rust 注入的默认功能设置（settings.rs 的 Settings::default，Rust 测试锁住两边一致）。 */
export const DEFAULT_SETTINGS = JSON.parse(readFileSync(path.join(REPO_ROOT, "tests/fixtures/default-settings.json"), "utf8"));

/** page-settings.js：Rust 把启动时的设置填进 __FENBI_SETTINGS__，拼在注入脚本最前面。 */
export function pageSettingsSource(settings = DEFAULT_SETTINGS) {
  return readFileSync(path.join(REPO_ROOT, "src-tauri/page-settings.js"), "utf8").replace("__FENBI_SETTINGS__", JSON.stringify(settings));
}

/** init.js 的原始文本，占位符已替换成可在 Node 里执行的字面量。 */
export function initSource() {
  const file = process.env.FENBI_INIT_JS ?? DEFAULT_INIT_JS;
  return (
    readFileSync(path.join(REPO_ROOT, "src-tauri/toolbar/shortcuts.js"), "utf8") + "\n" + readFileSync(file, "utf8")
      // 现在 init.js 里占位符不带引号（由 serde_json 生成字面量）；
      // 旧版本写成 "__TARGET_URL__"，两种都兼容，方便拿旧版本验证测试有效性。
      .replace('"__TARGET_URL__"', JSON.stringify(TARGET_URL))
      .replace("__TARGET_URL__", JSON.stringify(TARGET_URL))
      .replace("__DEBUG__", "true")
  );
}

/* ------------------------------------------------------------------ *
 * 可控时钟
 * ------------------------------------------------------------------ */

class Clock {
  constructor() {
    this.now = 0;
    this.nextId = 1;
    this.timers = new Map();
  }

  schedule(fn, ms, every) {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + (ms || 0), fn, every });
    return id;
  }

  setTimeout(fn, ms) {
    return this.schedule(fn, ms, null);
  }

  setInterval(fn, ms) {
    return this.schedule(fn, ms || 1, ms || 1);
  }

  clear(id) {
    this.timers.delete(id);
  }

  /** 把所有到期的定时器按时间顺序跑完，最多推进 `ms` 毫秒。 */
  advance(ms) {
    const end = this.now + ms;
    for (;;) {
      let next = null;
      for (const [id, timer] of this.timers) {
        if (timer.at <= end && (next === null || timer.at < next.timer.at)) {
          next = { id, timer };
        }
      }
      if (!next) break;
      this.now = next.timer.at;
      if (next.timer.every) {
        next.timer.at = this.now + next.timer.every;
      } else {
        this.timers.delete(next.id);
      }
      next.timer.fn();
    }
    this.now = end;
  }

}

/* ------------------------------------------------------------------ *
 * 最小 DOM
 * ------------------------------------------------------------------ */

class Element {
  constructor(tag, className = "", attrs = {}) {
    this.nodeType = 1;
    this.parentNode = null;
    this.tagName = tag.toUpperCase();
    this.className = className;
    this.id = attrs.id ?? "";
    this.visible = attrs.visible !== false;
    this.children = [];
    this.ownText = "";
    this.attributes = {};
    this.clicks = 0;
    this.onClick = null;
    this.listeners = {};
    this.style = fakeStyle();
    this.shadowRoot = null;
  }

  /* 按真实 DOM 语义：读是聚合所有后代文本，写是清空子节点换成文本。 */
  get textContent() {
    if (this.children.length) {
      return this.children.map((child) => child.textContent).join("");
    }
    return this.ownText;
  }

  set textContent(value) {
    this.ownText = String(value);
    this.children.length = 0;
  }

  get offsetWidth() {
    return this.visible ? 10 : 0;
  }

  get offsetHeight() {
    return this.visible ? 10 : 0;
  }

  getClientRects() {
    return this.visible ? [{}] : [];
  }

  /* 测试用 `el.rect = {...}` 摆位置；没摆的元素在原点。 */
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 0, bottom: 0, ...this.rect };
  }

  get firstChild() {
    return this.children[0] ?? null;
  }

  get childNodes() {
    return this.children;
  }

  compareDocumentPosition(other) {
    return comparePosition(this, other);
  }

  setAttribute(name, value) {
    this.attributes[name] = value;
  }

  removeAttribute(name) {
    delete this.attributes[name];
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name)
      ? this.attributes[name]
      : null;
  }

  attachShadow() {
    this.shadowRoot = new Element("shadow-root");
    return this.shadowRoot;
  }

  appendChild(child) {
    this.children.push(child);
    child.parentNode = this;
    notifyMutation(this, [child], []);
    return child;
  }

  insertBefore(child, reference) {
    const at = reference ? this.children.indexOf(reference) : -1;
    if (at < 0) this.children.push(child);
    else this.children.splice(at, 0, child);
    child.parentNode = this;
    notifyMutation(this, [child], []);
    return child;
  }

  removeChild(child) {
    const at = this.children.indexOf(child);
    if (at >= 0) this.children.splice(at, 1);
    child.parentNode = null;
    notifyMutation(this, [], [child]);
    return child;
  }

  querySelector(selector) {
    const visit = (el) => {
      for (const child of el.children ?? []) {
        if (child.nodeType === 1 && matches(child, selector)) return child;
        const found = child.nodeType === 1 ? visit(child) : null;
        if (found) return found;
      }
      return null;
    };
    return visit(this);
  }

  get parentElement() {
    return this.parentNode;
  }

  /* 挂在 <html> 下面才算在文档里；站点把节点摘掉后就是 false。 */
  get isConnected() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node.tagName === "HTML";
  }

  contains(node) {
    for (let at = node; at; at = at.parentNode) if (at === this) return true;
    return false;
  }

  matches(selector) {
    return matches(this, selector);
  }

  focus() {
    this.focused = (this.focused ?? 0) + 1;
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  blur() {
    this.blurred = (this.blurred ?? 0) + 1;
    if (this.ownerDocument && this.ownerDocument.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
  }

  closest(selector) {
    for (let at = this; at && at.nodeType === 1; at = at.parentNode) {
      if (matches(at, selector)) return at;
    }
    return null;
  }

  addEventListener(type, fn, options) {
    (this.listeners[type] ??= []).push(listenerEntry(fn, options));
  }

  dispatch(type, event = {}) {
    for (const fn of this.listeners[type] ?? []) fn({ target: this, ...event });
  }

  /* 和真浏览器一样：禁用的表单控件（自己带 disabled，或在带 disabled 的 <fieldset> 里）点了什么都不发生。 */
  click() {
    if (formControlDisabled(this)) return;
    this.clicks++;
    if (this.onClick) this.onClick(this);
    this.dispatch("click");
  }

  /* 记下最后一次被要求滚进视口时的参数（替身没有布局）。 */
  scrollIntoView(options) {
    this.scrolledIntoView = options ?? true;
  }

  /* <dialog> 的模态打开 / 关闭：按真浏览器的语义切 open 属性，记下调了几次。
   * showModal 和真的一样要求已挂进文档，打开后把焦点交给里面第一个带 autofocus 的元素；close 发 close 事件。 */
  get open() {
    return this.getAttribute("open") !== null;
  }

  showModal() {
    if (this.open) return;
    if (!this.isConnected) throw new Error("InvalidStateError：showModal 要求对话框已挂进文档");
    this.modalShown = (this.modalShown ?? 0) + 1;
    this.setAttribute("open", "");
    const autofocus = findDescendant(this, (node) => node.getAttribute("autofocus") !== null);
    if (autofocus) autofocus.focus();
  }

  close() {
    if (!this.open) return;
    this.closed = (this.closed ?? 0) + 1;
    this.removeAttribute("open");
    this.dispatch("close");
  }

  /* popover 弹层：替身没有顶层，只记下现在开没开、开过几次。 */
  showPopover() {
    this.popoverOpen = true;
    this.popoverShown = (this.popoverShown ?? 0) + 1;
  }

  hidePopover() {
    this.popoverOpen = false;
  }

  /* <input type="color"> 打开系统取色器：替身只记次数。 */
  showPicker() {
    this.pickerShown = (this.pickerShown ?? 0) + 1;
  }
}

/** 元素的 style：普通属性照旧可读写，另有 setProperty / getPropertyValue（CSS 自定义属性 --c 这类走它们）。 */
function fakeStyle() {
  return Object.defineProperties({}, {
    setProperty: {
      value(name, value) {
        this[name] = String(value);
      },
    },
    getPropertyValue: {
      value(name) {
        return this[name] ?? "";
      },
    },
  });
}

/** 表单控件是否被禁用：自己带 disabled，或某个祖先 <fieldset> 带 disabled（替身不区分 <legend> 例外）。 */
function formControlDisabled(element) {
  if (!/^(BUTTON|INPUT|SELECT|TEXTAREA)$/.test(element.tagName)) return false;
  for (let at = element; at && at.nodeType === 1; at = at.parentNode) {
    if ((at === element || at.tagName === "FIELDSET") && at.getAttribute("disabled") !== null) return true;
  }
  return false;
}

/** 先序遍历 root 的后代元素，返回第一个满足 test 的。 */
function findDescendant(root, test) {
  for (const child of root.children ?? []) {
    if (child.nodeType !== 1) continue;
    if (test(child)) return child;
    const found = findDescendant(child, test);
    if (found) return found;
  }
  return null;
}

/** MutationObserver 的替身：增删子节点时把记录交给挂在 <html> 上的观察者。
 * 真浏览器在当前任务结束时的微任务里交付；这里默认同步交付。要模拟「同一个任务里先挂题目、再改地址，
 * 回调交付时看到的已是新地址」，用 env.inOneTask(fn)：fn 里的增删先攒着，fn 跑完再一起交付（WP-94）。 */
let heldMutations = null;
function notifyMutation(target, addedNodes, removedNodes) {
  let root = target;
  while (root.parentNode) root = root.parentNode;
  for (const observer of root.observers ?? []) {
    const record = { type: "childList", target, addedNodes, removedNodes };
    if (heldMutations) heldMutations.push([observer, record]);
    else observer.callback([record], observer);
  }
}

/** 文档顺序：从根往下先序遍历的位置。 */
function documentOrder(node) {
  let root = node;
  while (root.parentNode) root = root.parentNode;
  const order = [];
  const visit = (at) => {
    order.push(at);
    for (const child of at.children ?? []) visit(child);
  };
  visit(root);
  return order;
}

/** Node.compareDocumentPosition 的子集：4 = other 在后面，16 = other 在里面（同时也算在后面）。 */
function comparePosition(node, other) {
  const order = documentOrder(node);
  const a = order.indexOf(node);
  const b = order.indexOf(other);
  if (a < 0 || b < 0) return 1;
  let inside = false;
  for (let at = other.parentNode; at; at = at.parentNode) if (at === node) inside = true;
  return b > a ? 4 | (inside ? 16 : 0) : 2;
}

/** 文字节点：划词标记的范围挂在它上面。只有父节点、长度（字符数）和是否在文档里。不存文字。 */
class TextNode {
  constructor(parent, length = 20) {
    this.nodeType = 3;
    this.parentNode = null;
    this.length = length;
    if (parent) parent.appendChild(this);
  }

  compareDocumentPosition(other) {
    return comparePosition(this, other);
  }

  contains(node) {
    return node === this;
  }

  get parentElement() {
    return this.parentNode;
  }

  get isConnected() {
    return !!this.parentNode && this.parentNode.isConnected;
  }
}

/* Range 的最小替身：边界 + 测试摆好的屏幕位置。不存文字——划词脚本也不该读文字。
 * 和真的 Range 一样是「活的」：登记在 live 里，env.remove / env.replace 摘换节点时按 DOM 规范移动边界。 */
class FakeRange {
  constructor(startContainer, startOffset, endContainer, endOffset, rects = [], live = null) {
    Object.assign(this, { startContainer, startOffset, endContainer, endOffset });
    this.rects = rects;
    this.live = live;
    if (live) live.add(this);
  }

  get collapsed() {
    return this.startContainer === this.endContainer && this.startOffset === this.endOffset;
  }

  cloneRange() {
    return new FakeRange(this.startContainer, this.startOffset, this.endContainer, this.endOffset, this.rects, this.live);
  }

  setStart(node, offset) {
    this.startContainer = node;
    this.startOffset = offset;
  }

  setEnd(node, offset) {
    this.endContainer = node;
    this.endOffset = offset;
  }

  getClientRects() {
    return this.rects;
  }

  toString() {
    throw new Error("划词脚本不许读选中的文字（Range.toString）");
  }
}

class FakeSelection {
  constructor() {
    this.ranges = [];
  }

  get rangeCount() {
    return this.ranges.length;
  }

  get isCollapsed() {
    return !this.ranges.length || this.ranges[0].collapsed;
  }

  getRangeAt(index) {
    return this.ranges[index];
  }

  addRange(range) {
    this.ranges.push(range);
  }

  removeAllRanges() {
    this.ranges.length = 0;
  }

  toString() {
    throw new Error("划词脚本不许读选中的文字（Selection.toString）");
  }
}

/* CSS Custom Highlight API 的替身：Highlight 是一组 Range，CSS.highlights 是名字到它的登记表。 */
class FakeHighlight extends Set {
  constructor(...ranges) {
    super(ranges);
    this.priority = 0;
  }
}

/** 从 fixture HTML 里抽出元素。只认标签名、class、id、data-invisible。 */
function parseHtml(html) {
  const elements = [];
  const tagPattern = /<([a-zA-Z][\w-]*)([^<>]*)>/g;
  let match;
  while ((match = tagPattern.exec(html)) !== null) {
    const [, tag, rawAttrs] = match;
    // 跳过闭合标签与自闭合的单例标签
    if (rawAttrs.trimEnd().endsWith("/")) continue;
    const classMatch = rawAttrs.match(/class\s*=\s*"([^"]*)"/);
    const idMatch = rawAttrs.match(/id\s*=\s*"([^"]*)"/);
    elements.push(
      new Element(tag, classMatch ? classMatch[1].trim() : "", {
        id: idMatch ? idMatch[1] : "",
        visible: !/data-invisible/.test(rawAttrs),
      })
    );
  }
  return elements;
}

function parseSimpleSelector(part) {
  const trimmed = part.trim();
  const id = trimmed.match(/#([\w-]+)/);
  const classes = [...trimmed.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
  const tag = trimmed.match(/^([a-zA-Z][\w-]*)/);
  return { tag: tag ? tag[1].toUpperCase() : null, classes, id: id ? id[1] : null };
}

function matchesCompound(element, part) {
  const { tag, classes, id } = parseSimpleSelector(part);
  if (tag && element.tagName !== tag) return false;
  if (id && element.id !== id) return false;
  const own = element.className.split(/\s+/).filter(Boolean);
  return classes.every((cls) => own.includes(cls));
}

/* 只认标签名、class、id，加上空格分隔的后代选择器（`a .b c.d`：最后一段是自己，前面几段依次是祖先）。 */
function matches(element, selectorList) {
  return selectorList.split(",").some((selector) => {
    const parts = selector.trim().split(/\s+/);
    if (!matchesCompound(element, parts.pop())) return false;
    let at = element.parentNode;
    while (parts.length) {
      const want = parts[parts.length - 1];
      while (at && at.nodeType === 1 && !matchesCompound(at, want)) at = at.parentNode;
      if (!at || at.nodeType !== 1) return false;
      parts.pop();
      at = at.parentNode;
    }
    return true;
  });
}

/**
 * 监听器登记项：转调 fn，另记下是不是挂在捕获阶段（capture）。
 * 普通 dispatch 不分阶段；按键替身（boot.mjs 的 press）按 window 捕获 → document 捕获 → 目标 → document 冒泡 → window 冒泡依次调用。
 */
function listenerEntry(fn, options) {
  const entry = (event) => fn(event);
  entry.original = fn;
  entry.capture = options === true || (!!options && typeof options === "object" && options.capture === true);
  return entry;
}

/** 鼠标事件替身：记下有没有被 preventDefault / 拦下传播。 */
/** 交给 passive 监听器的事件：其余照旧，只有 preventDefault() 是空操作。 */
function passiveView(event) {
  if (!event || typeof event !== "object") return event;
  const view = Object.create(event);
  view.preventDefault = () => {};
  return view;
}

function mouseEvent(partial) {
  const event = {
    defaultPrevented: false,
    propagationStopped: false,
    immediatePropagationStopped: false,
    preventDefault() {
      event.defaultPrevented = true;
    },
    stopPropagation() {
      event.propagationStopped = true;
    },
    stopImmediatePropagation() {
      event.propagationStopped = true;
      event.immediatePropagationStopped = true;
    },
    ...partial,
  };
  return event;
}

/* ------------------------------------------------------------------ *
 * 环境
 * ------------------------------------------------------------------ */

/**
 * 建一个跑着真实 init.js 的替身环境。
 *
 * @param {object} options
 * @param {string} options.url             页面地址（决定 hostname / pathname）
 * @param {string} options.html            模拟页面（见 tests/fixtures/）
 * @param {[number,string]|Error} options.decision
 *                                         Rust 侧当前快照：
 *                                         [序号, "pending" | "logged-in" | "logged-out"]；
 *                                         传 Error 模拟 current_login_decision 调用失败
 * @param {number|function} options.invokeDelay
 *                                         current_login_decision 的回复延迟（毫秒）。
 *                                         函数按调用序号（1 起）返回延迟，用来构造乱序返回
 * @param {function} options.invoke        完全自定义的 invoke 替身（覆盖上面的默认实现）
 * @param {boolean} options.domReady       默认 true；false 时先停在 loading，
 *                                         等 env.domReady() 再触发 DOMContentLoaded
 */
export function createEnv(options = {}) {
  const clock = new Clock();
  const navigations = [];
  const reloads = [];
  const beacons = [];
  const invocations = [];
  const logs = [];
  const localStore = new Map();

  const parsed = new URL(options.url ?? TARGET_URL);

  /* 会话历史用一个真的栈来模拟。assign 新增条目；replace 替换当前条目、
   * **不**截断 forward 栈（Chromium 实测：A→B→back→replace(C)→forward 到 B）。 */
  const stack = [parsed.href];
  let cursor = 0;

  function setLocation(href) {
    const next = new URL(href);
    location.protocol = next.protocol;
    location.hostname = next.hostname;
    location.pathname = next.pathname;
    location.search = next.search;
    location.href = next.href;
  }

  const location = {
    protocol: parsed.protocol,
    hostname: parsed.hostname,
    pathname: parsed.pathname,
    search: parsed.search,
    href: parsed.href,
    assign(to) {
      navigations.push(to);
      stack.splice(cursor + 1);
      stack.push(new URL(to, location.href).href);
      cursor = stack.length - 1;
      setLocation(stack[cursor]);
    },
    replace(to) {
      navigations.push(to);
      stack[cursor] = new URL(to, parsed.origin).href;
      setLocation(stack[cursor]);
    },
    reload() {
      reloads.push(location.pathname);
    },
  };

  const network = [];
  const cookieWrites = [];
  const sessionStore = new Map();
  let pointTarget = null;
  const selection = new FakeSelection();
  const liveRanges = new Set();
  const rectsFor = new Map();

  const document = {
    readyState: options.domReady === false ? "loading" : "complete",
    listeners: {},
    activeElement: null,
    get cookie() {
      return "";
    },
    set cookie(value) {
      cookieWrites.push(value);
    },
    elementFromPoint() {
      return pointTarget;
    },
    createElement(tag) {
      return Object.assign(new Element(tag), { ownerDocument: document });
    },
    createElementNS(_namespace, tag) {
      return new Element(tag);
    },
    addEventListener(type, fn, options) {
      (document.listeners[type] ??= []).push(listenerEntry(fn, options));
    },
    removeEventListener(type, fn) {
      document.listeners[type] = (document.listeners[type] ?? []).filter((f) => f.original !== fn);
    },
    dispatch(type, event = {}) {
      for (const fn of document.listeners[type] ?? []) fn({ target: document, ...event });
    },
    querySelectorAll(selector) {
      return descendants().filter((el) => matches(el, selector));
    },
    querySelector(selector) {
      return document.querySelectorAll(selector)[0] ?? null;
    },
    /* 只支持划词脚本用到的：按文档顺序列出 root 里的文字节点。建了几个记在 treeWalkers 里（看有没有空转扫文字）。 */
    treeWalkers: 0,
    createTreeWalker(root, whatToShow) {
      if (whatToShow !== 4) throw new Error("替身的 TreeWalker 只认 SHOW_TEXT");
      document.treeWalkers++;
      const nodes = documentOrder(root).filter((node) => node.nodeType === 3 && root.contains(node));
      let at = -1;
      return {
        nextNode() {
          at++;
          return nodes[at] ?? null;
        },
      };
    },
    /* 划词脚本按偏移恢复标记时建的 Range：落在哪里就把那里的屏幕矩形给它（测试用 env.rectsFor 摆）。 */
    createRange() {
      const range = new FakeRange(null, 0, null, 0, [], liveRanges);
      Object.defineProperty(range, "rects", {
        get: () => (range.startContainer && rectsFor.get(range.startContainer)) || [],
        set() {},
      });
      return range;
    },
  };
  const head = new Element("head");
  const body = new Element("body");
  const documentElement = new Element("html");
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  document.documentElement = documentElement;
  document.head = head;
  document.body = body;
  document.activeElement = body;

  /** 深度优先遍历整棵假 DOM（含 shadow root）。 */
  function descendants(root = documentElement) {
    const out = [];
    const visit = (el) => {
      for (const child of el.children ?? []) {
        out.push(child);
        visit(child);
      }
      if (el.shadowRoot) visit(el.shadowRoot);
    };
    visit(root);
    return out;
  }

  const window = {
    listeners: {},
    getSelection: () => selection,
    /* 和真浏览器一样：passive 监听器里的 preventDefault() 不生效。 */
    addEventListener(type, fn, options) {
      const passive = !!options && typeof options === "object" && options.passive === true;
      const entry = listenerEntry(passive ? (event) => fn(passiveView(event)) : fn, options);
      entry.original = fn;
      (window.listeners[type] ??= []).push(entry);
    },
    removeEventListener(type, fn) {
      window.listeners[type] = (window.listeners[type] ?? []).filter((entry) => entry.original !== fn);
    },
    dispatch(type, event) {
      for (const fn of window.listeners[type] ?? []) fn(event);
    },
  };

  class FakeImage {
    set src(value) {
      beacons.push(value);
    }
  }

  const history = {
    get length() {
      return stack.length;
    },
    pushState(_state, _title, to) {
      stack.splice(cursor + 1);
      stack.push(new URL(to, `${parsed.origin}${location.pathname}`).href);
      cursor = stack.length - 1;
      setLocation(stack[cursor]);
    },
    replaceState(_state, _title, to) {
      stack[cursor] = new URL(to, `${parsed.origin}${location.pathname}`).href;
      setLocation(stack[cursor]);
    },
    back() {
      if (cursor === 0) return;
      cursor--;
      setLocation(stack[cursor]);
      window.dispatch("popstate", {});
    },
    forward() {
      if (cursor === stack.length - 1) return;
      cursor++;
      setLocation(stack[cursor]);
      window.dispatch("popstate", {});
    },
  };

  /* 假 DOM：fixture 元素就是 body 的子节点，注入脚本插进来的节点也在同一棵树里。 */
  for (const el of parseHtml(options.html ?? "")) body.appendChild(el);

  /* Rust 侧当前快照：(序号, 结论)。env.pushDecision 会更新它。 */
  let snapshot = options.decision ?? [0, "pending"];

  /* 回复延迟（毫秒）。数字对所有重读生效；函数按调用序号（1 起）返回延迟，
   * 用来构造「旧结论晚归、新结论先到」的乱序场景。 */
  const delayFor = (callIndex) =>
    typeof options.invokeDelay === "function"
      ? options.invokeDelay(callIndex)
      : options.invokeDelay ?? 0;

  const calls = [];
  const invokeImpl =
    options.invoke ??
    ((command) => {
      if (command === "current_login_decision") {
        if (snapshot instanceof Error) return Promise.reject(snapshot);
        const result = snapshot.slice();
        const ms = delayFor(invocations.length);
        if (!ms) return Promise.resolve(result);
        return new Promise((resolve) => clock.setTimeout(() => resolve(result), ms));
      }
      return Promise.resolve(null);
    });

  window.__TAURI_INTERNALS__ = {
    invoke(command, args) {
      invocations.push(command);
      calls.push({ command, args });
      // 第三个参数给替身用：Rust 那边能看到调用方 WebView 的当前地址。
      return invokeImpl(command, args, { location });
    },
  };

  for (const [key, value] of Object.entries(options.storage ?? {})) {
    localStore.set(key, String(value));
  }

  const localStorage = {
    getItem: (key) => (localStore.has(key) ? localStore.get(key) : null),
    setItem: (key, value) => localStore.set(key, String(value)),
    removeItem: (key) => localStore.delete(key),
  };

  /* 平台只影响按钮上的键位提示文案（⌘[ vs Alt+←）。 */
  const navigator = { platform: options.platform ?? "MacIntel", userAgent: "harness" };

  const sessionStorage = {
    getItem: (key) => (sessionStore.has(key) ? sessionStore.get(key) : null),
    setItem: (key, value) => sessionStore.set(key, String(value)),
    removeItem: (key) => sessionStore.delete(key),
  };

  /* 浏览器支不支持 CSS Custom Highlight API；highlights: false 模拟老 WebView。 */
  const highlightRegistry = new Map();
  const CSS = options.highlights === false ? {} : { highlights: highlightRegistry };

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
    }
    observe(target) {
      (target.observers ??= []).push(this);
    }
    disconnect() {
      documentElement.observers = (documentElement.observers ?? []).filter((o) => o !== this);
    }
  }

  class FakeXhr {
    open(method, url) {
      network.push(`xhr ${method} ${url}`);
    }
    send() {}
  }

  const sandbox = {
    window,
    document,
    location,
    history,
    localStorage,
    sessionStorage,
    navigator: { ...navigator, sendBeacon: (url) => network.push(`beacon ${url}`) },
    CSS,
    Highlight: options.highlights === false ? undefined : FakeHighlight,
    fetch: (url) => {
      network.push(`fetch ${url}`);
      return Promise.resolve({ ok: true });
    },
    XMLHttpRequest: FakeXhr,
    Image: FakeImage,
    console: { log: (...args) => logs.push(args.join(" ")), error: (...args) => logs.push(args.join(" ")) },
    Date: { now: () => clock.now },
    setTimeout: (fn, ms) => clock.setTimeout(fn, ms),
    setInterval: (fn, ms) => clock.setInterval(fn, ms),
    clearTimeout: (id) => clock.clear(id),
    clearInterval: (id) => clock.clear(id),
    MutationObserver: options.mutationObserver === false ? undefined : FakeMutationObserver,
  };

  const names = Object.keys(sandbox);
  // 用 new Function 把 init.js 的源码直接跑起来：测的是真实实现，不是副本。
  // 粉笔页面的两种脚本都和生产一样，前面先跑 page-settings.js（带 options.settings）。
  // 粉笔页面上 shortcuts.js（快捷键表）排在 init.js / highlight.js / question-actions.js 前面，和 lib.rs 拼的顺序一样。
  const shortcuts = readFileSync(path.join(REPO_ROOT, "src-tauri/toolbar/shortcuts.js"), "utf8");
  const source = options.toolbar
    ? ["shortcuts.js", "feature-settings.js", "toolbar.js"].map((name) => readFileSync(path.join(REPO_ROOT, "src-tauri/toolbar", name), "utf8")).join("\n")
    : pageSettingsSource(options.settings) + "\n" +
      (options.highlight
        ? shortcuts + "\n" + readFileSync(path.join(REPO_ROOT, "src-tauri/highlight.js"), "utf8")
        : options.questionActions
          ? shortcuts + "\n" + readFileSync(path.join(REPO_ROOT, "src-tauri/question-actions.js"), "utf8")
          : initSource());
  // options.preload：在注入脚本之前先在同一个页面里跑的代码（模拟 Rust 的 eval 早于 initialization_script 到达）。
  new Function(...names, (options.preload ?? "") + "\n" + source)(...Object.values(sandbox));

  const env = {
    clock,
    /** fn 里的 DOM 增删像真浏览器一样攒到 fn 结束后才交给 MutationObserver（同一个任务里的变动一起交付）。 */
    inOneTask(fn) {
      heldMutations = [];
      try {
        fn();
      } finally {
        const held = heldMutations;
        heldMutations = null;
        for (const [observer, record] of held) observer.callback([record], observer);
      }
    },
    location,
    window,
    document,
    navigations,
    reloads,
    beacons,
    invocations,
    calls,
    refreshToolbar: () => window.__fenbiRefreshToolbar(),
    logs,
    history,
    localStorage: localStore,

    /** Rust 保存设置后推给粉笔页面（生产里是 eval 这一句）。 */
    applySettings(settings) {
      window.__fenbiApplySettings(settings);
    },

    /** 让 Promise 回调跑完。 */
    async tick() {
      await new Promise((resolve) => setImmediate(resolve));
    },

    /** 推进虚拟时间，沿途跑掉到期的定时器。 */
    advance(ms) {
      clock.advance(ms);
    },

    /** 模拟文档从 loading 走到 DOMContentLoaded（配合 domReady: false）。 */
    domReady() {
      document.readyState = "complete";
      document.dispatch("DOMContentLoaded");
    },

    /**
     * 模拟 Rust 更新快照后 wake：更新 harness 里的当前快照，再调用
     * window.__fenbiRefreshLoginDecision()——生产里 Rust 的 eval 就是这一句，
     * **不带结论**。页面重读快照后按 seq 去重。
     */
    pushDecision(seq, kind) {
      snapshot = [seq, kind];
      env.wake();
    },

    /**
     * 只发一次裸 wake（不更新快照）：模拟旧文档留下的 eval 落到新文档。
     */
    wake() {
      if (typeof window.__fenbiRefreshLoginDecision !== "function") {
        throw new Error("init.js 还没有 __fenbiRefreshLoginDecision 入口");
      }
      window.__fenbiRefreshLoginDecision();
    },

    /** 让站点"渲染出"登录按钮（模拟按钮延迟出现）。 */
    showLoginButton() {
      const button = new Element("button", "header-content-logon-btn");
      button.textContent = "登录";
      body.appendChild(button);
      return button;
    },

    /** 让站点"渲染出"登录框。 */
    showLoginModal() {
      const modal = new Element("div", "login-web-modal");
      body.appendChild(modal);
      return modal;
    },

    /** 站点用 display 控制登录框显隐；这是"用户把登录框关掉"的替身。 */
    hideLoginModal(modal) {
      modal.visible = false;
      return modal;
    },

    /** 把所有登录入口按钮都找出来。 */
    loginButtons() {
      return document.querySelectorAll(".header-content-logon-btn, .header-content-login-btn");
    },

    /** 横栏根节点（注入脚本放在 body 首位）。 */
    toolbar() {
      return body.children.find((el) => el.getAttribute("data-fenbi-toolbar") !== null) ?? null;
    },

    /** 横栏状态：collapsed / expanded，没注入就是 null。 */
    toolbarState() {
      const host = env.toolbar();
      return host ? host.getAttribute("data-fenbi-toolbar") : null;
    },

    /** 横栏最外层那根条（展开/收起都靠它断言结构）。 */
    toolbarBar() {
      return document.querySelectorAll(".fenbi-toolbar")[0] ?? null;
    },

    /** 展开/收起开关：两种状态下必须是**同一个控件**。 */
    toolbarToggle() {
      return document.querySelectorAll(".fenbi-toolbar-toggle")[0] ?? null;
    },

    /** 横栏展开后的四个动作按钮（按 data-fenbi-action 找）。 */
    toolbarButton(action) {
      return document
        .querySelectorAll(".fenbi-toolbar-btn")
        .find((el) => el.getAttribute("data-fenbi-action") === action) ?? null;
    },

    /** 展开状态右侧的齿轮按钮（设置页面的入口）；收起时不存在。 */
    toolbarSettings() {
      return document.querySelectorAll(".fenbi-toolbar-settings")[0] ?? null;
    },

    /** 设置页面（全屏，原生模态 <dialog>）：开着时挂在工具栏下面，关着时不存在。 */
    settingsPage() {
      return document.querySelectorAll(".fenbi-settings")[0] ?? null;
    },

    /** 侧栏最上面的「‹ 返回刷题」。 */
    settingsBack() {
      return document.querySelectorAll(".fenbi-settings-back")[0] ?? null;
    },

    /** 「关于」页上的 GitHub 地址。 */
    settingsRepo() {
      return document.querySelectorAll(".fenbi-about-repo")[0] ?? null;
    },

    /** 侧栏里某一页的那一项（mark / review / keys / about）。 */
    settingsNav(page) {
      return document.querySelectorAll(".fenbi-nav-item").find((el) => el.getAttribute("data-page") === page) ?? null;
    },

    /** 侧栏那一项上的小红点（有没看过的新版时「关于」带它）。 */
    settingsNavDot(page) {
      return env.settingsNav(page)?.querySelector(".fenbi-nav-dot") ?? null;
    },

    /** 某一页的内容区（mark / review / keys / about）。 */
    settingsSection(page) {
      return document.querySelectorAll(`.fenbi-page-${page}`)[0] ?? null;
    },

    /** 现在停在哪一页：侧栏里 aria-current="page" 的那一项。 */
    settingsCurrent() {
      return document.querySelectorAll(".fenbi-nav-item").find((el) => el.getAttribute("aria-current") === "page")?.getAttribute("data-page") ?? null;
    },

    /** 「关于」那一页的内容（图标、名称、版本号、检查更新）。 */
    settingsAbout() {
      return document.querySelectorAll(".fenbi-about")[0] ?? null;
    },

    /** 「关于」页上的按钮：平时是「检查更新」，已知有新版时是「下载 v…」。 */
    settingsCheck() {
      return document.querySelectorAll(".fenbi-check")[0] ?? null;
    },

    /** 版本号后面的检查结果位：一直在，没有结果时是空的。 */
    settingsResult() {
      return document.querySelectorAll(".fenbi-about-result")[0] ?? null;
    },

    /** 写着「下载 v…」的那个按钮；没有已知的新版时不存在。 */
    settingsDownload() {
      const button = env.settingsCheck();
      return button && /^下载 v/.test(button.textContent) ? button : null;
    },

    /** 从按钮的无障碍名称读取快捷键；可见提示在悬停/聚焦时显示在栏内。 */
    hintText(button) {
      return button?.getAttribute("aria-label")?.match(/\(([^)]+)\)$/)?.[1] ?? null;
    },

    /* ── 划词标记（highlight.js）用的替身 ── */

    network,
    cookieWrites,
    sessionStorage: sessionStore,
    selection,
    highlights: highlightRegistry,

    /** 建一个元素挂到 parent（默认 body）下面。 */
    element(tag, className = "", parent = body) {
      return parent.appendChild(Object.assign(new Element(tag, className), { ownerDocument: document }));
    },

    /** 在 parent 下面建一个文字节点（默认 20 个字符）。 */
    textNode(parent, length) {
      return new TextNode(parent, length);
    },

    /** 文字节点 node 在屏幕上占的矩形：按偏移恢复出来的标记从这里取位置。 */
    rectsFor(node, rects) {
      rectsFor.set(node, rects);
    },

    /** 鼠标按下、松开（左键），返回松开那次的事件。 */
    mouseDown(x = 0, y = 0, partial = {}) {
      const event = mouseEvent({ button: 0, clientX: x, clientY: y, ...partial });
      window.dispatch("mousedown", event);
      return event;
    },
    mouseUp(x = 0, y = 0, partial = {}) {
      const event = mouseEvent({ button: 0, clientX: x, clientY: y, ...partial });
      window.dispatch("mouseup", event);
      return event;
    },

    /** 浏览器在松手后发的 click（站点靠它选选项）。返回事件，看有没有被拦。 */
    click(partial = {}) {
      const event = mouseEvent({ button: 0, detail: 1, ...partial });
      window.dispatch("click", event);
      return event;
    },

    /** 用户拖选：按下 → 选中 → 松开 → 浏览器补发 click。返回 { up, click }。 */
    drag(node, start, end, rects, endNode = node) {
      env.mouseDown();
      env.selectAcross(node, start, endNode, end, rects);
      const up = env.mouseUp();
      return { up, click: env.click() };
    },

    /** 右键（shift: true 就是 Shift+右键）点在 (x, y)；命中的元素默认是 hover 给的那个，partial.target 可以改。 */
    contextMenu(x, y, partial = {}) {
      const event = mouseEvent({ button: 2, clientX: x, clientY: y, target: pointTarget, ...partial });
      window.dispatch("contextmenu", event);
      return event;
    },

    /** 用户选中了 node 上 [start, end) 这一段，屏幕上占 rects 这些矩形。 */
    select(node, start, end, rects = []) {
      return env.selectAcross(node, start, node, end, rects);
    },

    /** 用户从 startNode 的 startOffset 拖选到 endNode 的 endOffset（可以跨节点、跨题）。 */
    selectAcross(startNode, startOffset, endNode, endOffset, rects = []) {
      selection.removeAllRanges();
      selection.addRange(new FakeRange(startNode, startOffset, endNode, endOffset, rects, liveRanges));
      return selection.getRangeAt(0);
    },

    /**
     * 站点把 node 摘掉。按 DOM 规范（Chromium 实测同样）更新所有活 Range：
     * 边界落在被摘子树里的，移到 (父节点, 原位置)；同一父节点里位置靠后的边界前移一位。
     */
    remove(node) {
      const parent = node.parentNode;
      const index = parent.children.indexOf(node);
      parent.removeChild(node);
      const inside = (at) => {
        for (; at; at = at.parentNode) if (at === node) return true;
        return false;
      };
      for (const range of liveRanges) {
        for (const end of ["start", "end"]) {
          if (inside(range[`${end}Container`])) {
            range[`${end}Container`] = parent;
            range[`${end}Offset`] = index;
          } else if (range[`${end}Container`] === parent && range[`${end}Offset`] > index) {
            range[`${end}Offset`]--;
          }
        }
      }
    },

    /** 站点用 replacement 换掉 oldNode（Angular 重新渲染一块）：先摘再插回原位置，活 Range 照规范更新。 */
    replace(oldNode, replacement) {
      const parent = oldNode.parentNode;
      const index = parent.children.indexOf(oldNode);
      env.remove(oldNode);
      parent.insertBefore(replacement, parent.children[index] ?? null);
      for (const range of liveRanges) {
        for (const end of ["start", "end"]) {
          if (range[`${end}Container`] === parent && range[`${end}Offset`] > index) range[`${end}Offset`]++;
        }
      }
      return replacement;
    },

    /** 鼠标移到 (x, y)，下面是 target 元素。trusted 为 false 时是页面脚本造的 mousemove（isTrusted 为 false）。 */
    hover(x, y, target = null, trusted = true) {
      pointTarget = target;
      window.dispatch("mousemove", { clientX: x, clientY: y, isTrusted: trusted });
    },

    /** 鼠标离开这个 WebView（移到工具栏 WebView 或窗口外）：浏览器发 relatedTarget 为空的 mouseout。 */
    leave() {
      pointTarget = null;
      window.dispatch("mouseout", { relatedTarget: null });
    },

    /** 窗口失焦（切到别的应用、点了工具栏）。 */
    blur() {
      window.dispatch("blur", {});
    },

    /** 页面滚动（鼠标不动）。 */
    scroll() {
      window.dispatch("scroll", {});
    },

    /** 让 element 拿到焦点。 */
    focus(element) {
      document.activeElement = element;
    },

    /** 某个名字的 Highlight 里登记了几处范围；没登记过就是 0。 */
    markCount(name) {
      return highlightRegistry.get(name)?.size ?? 0;
    },

    /** 仅 debug 构建暴露的内部观察口（见 init.js 末尾）。 */
    get internals() {
      return window.__fenbiWrapperInternals ?? null;
    },
  };

  // Rust 通过 WebView::eval 追加脚本，与初始化脚本共享同一页面和时钟。
  env.evalScript = (script) => new Function(...names, script)(...Object.values(sandbox));
  return env;
}
