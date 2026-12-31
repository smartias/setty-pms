// The suite logo in the page headers (suiteBrand.js).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const SuiteBrand = require("./suiteBrand.js");

test("navy letters on a light background, white letters on a dark one", () => {
  const t = (c) => SuiteBrand.tone(SuiteBrand.parseColor(c));
  assert.equal(t("rgb(255, 255, 255)"), "light");
  assert.equal(t("rgb(243, 245, 249)"), "light");
  assert.equal(t("rgb(15, 17, 23)"), "dark");
  assert.equal(t("rgb(11, 30, 74)"), "dark");
  assert.equal(t("rgba(31, 56, 100, 0.9)"), "dark");
});

test("a colour it cannot read is not a colour", () => {
  assert.equal(SuiteBrand.parseColor("transparent"), null);
  assert.equal(SuiteBrand.parseColor(""), null);
  assert.equal(SuiteBrand.parseColor("rgba(0, 0, 0, 0)").a, 0);
});

test("every page that shows the logo loads suiteBrand.js at the current version", () => {
  const pages = readdirSync(".").filter((f) => f.endsWith(".html"));
  const withLogo = pages.filter((f) => /class(Name)?="suite-brand/.test(readFileSync(f, "utf8")));
  assert.ok(withLogo.length >= 10, "expected the logo on the suite's pages, found " + withLogo.length);
  for (const f of withLogo) {
    const m = /<script src="suiteBrand\.js\?v=([^"]+)"><\/script>/.exec(readFileSync(f, "utf8"));
    assert.ok(m, f + " shows the logo but does not load suiteBrand.js");
    assert.equal(m[1], SuiteBrand.SUITE_BRAND_VERSION, f + " loads another version of suiteBrand.js");
  }
});

test("both copies of the logo exist for each size the pages use", () => {
  for (const f of ["setty-pms-mark.png", "setty-pms-mark-reversed.png", "setty-pms-logo.png", "setty-pms-logo-reversed.png"]) {
    assert.ok(readFileSync("brand/" + f).length > 1000, f);
  }
});
