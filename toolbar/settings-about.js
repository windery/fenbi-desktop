/* 设置页面「关于」页：页标题和一张卡片。卡片里的内容（应用图标、名称、版本号和检查结果、项目地址和反馈问题两个链接、检查更新 / 下载按钮）
 * 由 toolbar.js 画好交过来（ctx.about）：版本号、新版、红点和「看过新版」都归工具栏管，这一页只负责摆。
 *
 * window.__fenbiSettingsPage.pages.about(ctx)：返回 { build(section), paint() }，由主文件（feature-settings.js）调。
 * 它不靠功能设置，主文件在打开设置页面时就搭，功能设置读不到也照样能查新版；没有要按设置重画的东西。 */
(function () {
  "use strict";

  var ns = (window.__fenbiSettingsPage = window.__fenbiSettingsPage || { pages: {} });
  var el = window.__fenbiUi.el;

  ns.pages.about = function (ctx) {
    function build(page) {
      var head = page.appendChild(el("h2", "fenbi-page-title", "关于"));
      ctx.rows.named(page, head);
      if (ctx.about) ctx.rows.card(page).appendChild(ctx.about);
    }

    return { build: build, paint: function () {} };
  };
})();
