/* 工具栏页面共用的小零件，挂在 window.__fenbiUi 上：工具栏（toolbar.js）和设置页面（feature-settings.js、settings-*.js）都用，
 * 所以在 index.html 里最先加载。只有不带状态的小函数，带状态的东西各归各的文件。 */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";

  /* 建一个元素：className、text 为空就不设。 */
  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  /* 线条图标，统一圆头。spec 是 [viewBox 边长, 显示尺寸, 线宽, [路径…]]；显示尺寸为 0 时不写 width / height，大小交给样式表（工具栏按钮的图标）。 */
  function icon(spec) {
    var svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 " + spec[0] + " " + spec[0]);
    if (spec[1]) {
      svg.setAttribute("width", String(spec[1]));
      svg.setAttribute("height", String(spec[1]));
    }
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", String(spec[2]));
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    spec[3].forEach(function (d) {
      var path = document.createElementNS(SVG_NS, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    });
    return svg;
  }

  /* 一个 type="button" 的按钮，onClick 可不给。 */
  function button(text, className, onClick) {
    var node = el("button", className, text);
    node.setAttribute("type", "button");
    if (onClick) node.addEventListener("click", onClick);
    return node;
  }

  /* 「此刻用不上的按钮不出现」和「整组变灰」都靠属性：hidden 藏起来，disabled 变灰（fieldset 连同里面的控件一起）。 */
  function show(node, visible) {
    if (visible) node.removeAttribute("hidden");
    else node.setAttribute("hidden", "");
  }

  function disable(node, off) {
    if (off) node.setAttribute("disabled", "");
    else node.removeAttribute("disabled");
  }

  /* 只改 className 里的一个词（工具栏页面不靠 classList，测试替身也没有它）。 */
  function flag(node, name, on) {
    var words = String(node.className || "").split(/\s+/).filter(function (word) {
      return word && word !== name;
    });
    if (on) words.push(name);
    node.className = words.join(" ");
  }

  /* 设置数据的深拷贝（都是 JSON 能表示的值）。 */
  function copy(value) {
    return JSON.parse(JSON.stringify(value));
  }

  window.__fenbiUi = { el: el, icon: icon, button: button, show: show, disable: disable, flag: flag, copy: copy };
})();
