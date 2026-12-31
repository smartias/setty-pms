// The suite logo in a page header ("Setty PMS: Project Intelligence Suite").
// A plain <script src> in <head>: it adds the logo's CSS before the body is
// read, then picks the copy that fits what the logo sits on (white letters on
// a dark background, navy letters on a light one). The pages have different
// theme switches, so it reads the background the browser actually painted
// instead of knowing each page's rule. Bump SUITE_BRAND_VERSION and the ?v=
// on every page together.
(function (root) {
  var SUITE_BRAND_VERSION = "2026-12-31-1";

  // "rgb(15, 17, 23)" / "rgba(0, 0, 0, 0)" -> {r, g, b, a}, or null.
  function parseColor(text) {
    var m = /rgba?\(([^)]+)\)/.exec(String(text || ""));
    if (!m) return null;
    var p = m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
    if (p.length < 3 || p.slice(0, 3).some(isNaN)) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 && !isNaN(p[3]) ? p[3] : 1 };
  }

  // "light" when the background is bright enough for the navy letters.
  function tone(color) {
    if (!color) return "light";
    var lin = function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    var lum = 0.2126 * lin(color.r) + 0.7152 * lin(color.g) + 0.0722 * lin(color.b);
    return lum > 0.35 ? "light" : "dark";
  }

  // The first painted background behind an element. A page with none is white.
  function backgroundOf(el) {
    for (; el && el.nodeType === 1; el = el.parentElement) {
      var c = parseColor(root.getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.5) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function apply() {
    var all = root.document.querySelectorAll(".suite-brand");
    for (var i = 0; i < all.length; i++) {
      var on = tone(backgroundOf(all[i]));
      if (all[i].getAttribute("data-on") !== on) all[i].setAttribute("data-on", on);
    }
  }

  var api = { SUITE_BRAND_VERSION: SUITE_BRAND_VERSION, parseColor: parseColor, tone: tone, apply: apply };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (!root || !root.document) return;
  root.SuiteBrand = api;

  var css =
    ".suite-brand{display:flex;width:max-content;max-width:100%;align-items:center;line-height:0;margin:0 0 6px;text-decoration:none}" +
    ".suite-brand img{height:16px;width:auto;max-width:100%;display:block}" +
    ".suite-brand.sb-lg{margin:0 auto 14px}.suite-brand.sb-lg img{height:56px;object-fit:contain}" +
    ".suite-brand .sb-navy{display:none}" +
    '.suite-brand[data-on="light"] .sb-navy{display:block}' +
    '.suite-brand[data-on="light"] .sb-white{display:none}' +
    "@media print{.suite-brand{display:none}}";
  var style = root.document.createElement("style");
  style.setAttribute("data-suite-brand", SUITE_BRAND_VERSION);
  style.textContent = css;
  root.document.head.appendChild(style);

  // Again when the page is read, when it has loaded, when its theme switch or
  // the computer's light/dark setting changes, and when a page that draws its
  // header late (React) adds the logo.
  var later = function () { root.setTimeout(apply, 0); };
  root.document.addEventListener("DOMContentLoaded", apply);
  root.addEventListener("load", later);
  try {
    new root.MutationObserver(later).observe(root.document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    root.document.addEventListener("DOMContentLoaded", function () {
      new root.MutationObserver(function (list) {
        for (var i = 0; i < list.length; i++) if (list[i].addedNodes.length) { later(); return; }
      }).observe(root.document.body, { childList: true, subtree: true });
      new root.MutationObserver(later).observe(root.document.body, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    });
    root.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", later);
  } catch (e) { /* an old browser keeps the first pick */ }
})(typeof window !== "undefined" ? window : null);
