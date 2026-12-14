// errorReport.js: what gets sent when a page breaks, what is kept out of it,
// and that every page which signs in loads the script first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

// A plain browser script: run it the way a page does and read the global.
// The sandbox has no document, so the browser wiring stays off.
const SRC = readFileSync(new URL("./errorReport.js", import.meta.url), "utf8");
const sandbox = { Promise };
vm.runInNewContext(SRC, sandbox);
const R = sandbox.settyErrorReport;

const CTX = { pathname: "/setty-pms/SettyPMS.html", appVersion: "2026-12-14-pms-v265", userAgent: "TestBrowser/1" };

test("an error becomes one row with the page, version and position", () => {
  const row = R.normalize("error", {
    message: "Uncaught TypeError: x is not a function",
    source: "https://smartias.github.io/setty-pms/SettyPMS.html?project=abc#tab",
    line: "120", col: 7, stack: "TypeError: x is not a function\n    at f (SettyPMS.html:120:7)",
  }, CTX);
  assert.equal(row.page, "SettyPMS.html");
  assert.equal(row.app_version, "2026-12-14-pms-v265");
  assert.equal(row.kind, "error");
  assert.equal(row.message, "Uncaught TypeError: x is not a function");
  assert.equal(row.source, "https://smartias.github.io/setty-pms/SettyPMS.html");
  assert.equal(row.line_no, 120);
  assert.equal(row.col_no, 7);
  assert.match(row.stack, /at f/);
  assert.equal(row.user_agent, "TestBrowser/1");
});

test("the root address is named, and missing details are null", () => {
  const row = R.normalize("rejection", { message: "Failed to fetch" }, { pathname: "/setty-pms/" });
  assert.equal(row.page, "(index)");
  assert.equal(row.app_version, null);
  assert.equal(row.source, null);
  assert.equal(row.line_no, null);
  assert.equal(row.stack, null);
});

test("browser noise is not reported", () => {
  for (const m of ["", "   ", "Script error.", "Script error", "ResizeObserver loop limit exceeded",
                   "ResizeObserver loop completed with undelivered notifications."]) {
    assert.equal(R.normalize("error", { message: m }, CTX), null, JSON.stringify(m));
  }
  assert.ok(R.normalize("error", { message: "Script error in my code" }, CTX));
});

test("tokens, emails and URL queries never leave the browser", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123_-xyz";
  const row = R.normalize("rejection", {
    message: `Request to https://x.supabase.co/rest/v1/t?select=*&apikey=${jwt} failed for jane.doe@setty.com with Bearer ${jwt}`,
    stack: `Error\n    at https://smartias.github.io/setty-pms/auth-callback.html#access_token=${jwt}&refresh_token=r3fr3sh:1:1`,
    source: `https://smartias.github.io/setty-pms/SettyPMS.html#access_token=${jwt}`,
  }, CTX);
  const all = JSON.stringify(row);
  assert.ok(!all.includes("eyJ"), all);
  assert.ok(!all.includes("jane.doe"), all);
  assert.ok(!all.includes("r3fr3sh"), all);
  assert.ok(!all.includes("select="), all);
  assert.equal(row.source, "https://smartias.github.io/setty-pms/SettyPMS.html");
  assert.match(row.message, /\[email\]/);
});

test("long text is cut to what the table accepts", () => {
  const row = R.normalize("error", { message: "m".repeat(5000), stack: "s".repeat(50000), source: "https://a/" + "p".repeat(900) },
    { pathname: "/" + "n".repeat(300) + ".html", appVersion: "v".repeat(500), userAgent: "u".repeat(900) });
  assert.equal(row.message.length, 500);
  assert.equal(row.stack.length, 4000);
  assert.equal(row.source.length, 300);
  assert.equal(row.page.length, 80);
  assert.equal(row.app_version.length, 120);
  assert.equal(row.user_agent.length, 300);
});

test("what a thrown value says about itself", () => {
  assert.equal(R.describe(new TypeError("bad")).message, "TypeError: bad");
  assert.equal(R.describe(new Error("plain")).message, "plain");
  assert.equal(R.describe("a string").message, "a string");
  assert.equal(R.describe({ error: "invalid_grant" }).message, "invalid_grant");
  assert.equal(R.describe({ code: 7 }).message, '{"code":7}');
  assert.equal(R.describe(undefined).message, "undefined");
});

// A reporter with a fake network.
function harness({ signedIn = true, answer = "ok" } = {}) {
  const sent = [];
  const state = { signedIn, answer };
  const rep = R.createReporter({
    context: () => CTX,
    canSend: () => state.signedIn,
    send: (row) => { sent.push(row); return Promise.resolve(state.answer); },
  });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  return { rep, sent, state, settle };
}

test("the same error is sent once per page load", async () => {
  const { rep, sent, settle } = harness();
  assert.equal(rep.report("error", { message: "boom", source: "a.js", line: 1 }), true);
  assert.equal(rep.report("error", { message: "boom", source: "a.js", line: 1 }), false);
  assert.equal(rep.report("error", { message: "boom", source: "a.js", line: 2 }), true);
  await settle(); await settle();
  assert.equal(sent.length, 2);
});

test("a page that errors in a loop sends at most MAX_PER_LOAD rows", async () => {
  const { rep, sent, settle } = harness();
  for (let i = 0; i < 50; i++) rep.report("error", { message: "boom " + i });
  for (let i = 0; i < 30; i++) await settle();
  assert.equal(sent.length, R.MAX_PER_LOAD);
});

test("errors before sign-in wait, then go out when the session exists", async () => {
  const { rep, sent, state, settle } = harness({ signedIn: false });
  rep.report("resource", { message: "Failed to load script", source: "https://cdn.example/x.js" });
  rep.report("error", { message: "React is not defined" });
  await settle();
  assert.equal(sent.length, 0);
  assert.equal(rep.pending(), 2);
  state.signedIn = true;
  rep.flush();
  await settle(); await settle(); await settle();
  assert.equal(sent.length, 2);
  assert.equal(sent[0].kind, "resource");
  assert.equal(rep.pending(), 0);
});

test("a missing table or a refused insert turns reporting off for the page load", async () => {
  const { rep, sent, settle } = harness({ answer: "off" });
  rep.report("error", { message: "one" });
  rep.report("error", { message: "two" });
  await settle(); await settle();
  assert.equal(sent.length, 1);
  assert.equal(rep.isOff(), true);
  assert.equal(rep.report("error", { message: "three" }), false);
  assert.equal(rep.pending(), 0);
});

test("a network failure keeps the row for the next attempt", async () => {
  const { rep, sent, state, settle } = harness({ answer: "retry" });
  rep.report("error", { message: "one" });
  await settle();
  assert.equal(sent.length, 1);
  assert.equal(rep.pending(), 1);
  state.answer = "ok";
  rep.flush();
  await settle(); await settle();
  assert.equal(sent.length, 2);
  assert.equal(rep.pending(), 0);
});

test("a reporter whose own plumbing throws never throws at the page", () => {
  const rep = R.createReporter({
    context: () => { throw new Error("no context"); },
    canSend: () => { throw new Error("no auth"); },
    send: () => { throw new Error("no network"); },
  });
  assert.equal(rep.report("error", { message: "boom" }), false);
  rep.flush();
});

// ── pages ────────────────────────────────────────────────────────────────────
const PAGES = readdirSync(new URL("./", import.meta.url)).filter((f) => f.endsWith(".html"));
const SCRIPT = /<script\b[^>]*>/g;

test("every page that signs in loads errorReport.js as its first script", () => {
  const signedIn = [];
  for (const file of PAGES) {
    const html = readFileSync(new URL("./" + file, import.meta.url), "utf8");
    if (!/<script\b[^>]*\bsrc=["'][^"']*setty-auth\.js["']/.test(html)) continue;
    if (file === "auth-callback.html") continue;   // the sign-in popup's landing page: no app code runs there
    signedIn.push(file);
    const first = html.match(SCRIPT)?.[0] || "";
    assert.match(first, /\bsrc=["'][^"']*errorReport\.js["']/, `${file}: errorReport.js must be the first <script>, found ${first}`);
    assert.doesNotMatch(first, /\b(async|defer|type=["']module["'])/, `${file}: errorReport.js must load synchronously`);
    assert.equal((html.match(/errorReport\.js["']/g) || []).length, 1, `${file}: errorReport.js loaded more than once`);
  }
  assert.ok(signedIn.length >= 10, "expected the suite's pages, found " + signedIn.join(", "));
});
