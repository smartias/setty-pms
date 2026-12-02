// qaNarrativeBullets.js: a review's "Design as read" narrative as short
// bullets for the top of the Send to team punch list email.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("./qaNarrativeBullets.js", import.meta.url), "utf8");
const sandbox = {};
vm.runInNewContext(SRC, sandbox);
const bullets = (...args) => JSON.parse(JSON.stringify(sandbox.qaNarrativeBullets(...args)));

// The opening of review #121's narrative (Skyport plumbing, 2026-12-02).
const SKYPORT = `Scope: Replacement of the domestic cold water distribution serving the floating slips along the Skyport marina walkway, Manhattan (P-001, P-110, 75% Progress Set plotted 2026-07-21). Existing marina water piping, hose bibbs with vacuum breakers and double check valves at docks A to J are demolished (PD-110). Eight proposed slips (slips 1 to 8) each get a new combination meter/dispenser.

Codes and criteria: 2022 NYC Building and Plumbing Codes; energy code cited as 2025 NYCECC in the design criteria and 2020 NYCECC in general note 8 (#737). Flood zone special inspection BC 1705.34 / G107.

Plumbing: A new 2 in. CW main runs along the walkway from the existing 2 in. CW that leaves the building RPZ, with 1 in. CW branches to the eight combo meter/dispensers and a 3/4 in. branch to the post hydrant (P-110, P-501 riser 1). Branches cross to the floating slips on the gangway with a flexible connection whose type and length are not given (P-701 detail 1; #731).`;

test("one bullet per labelled paragraph, opening sentences only", () => {
  const b = bullets(SKYPORT);
  assert.deepEqual(b.map((x) => x.label), ["Scope", "Codes and criteria", "Plumbing"]);
  assert.match(b[0].text, /^Replacement of the domestic cold water distribution/);
  assert.ok(b.every((x) => x.text.length <= 261), "each bullet is short");
  // "2 in." does not end the sentence.
  assert.match(b[2].text, /^A new 2 in\. CW main runs along the walkway/);
  assert.match(b[2].text, /post hydrant \(P-110, P-501 riser 1\)\.$/);
});

test("finding ids and sheet numbers survive", () => {
  const b = bullets(SKYPORT, { maxChars: 400 });
  assert.match(b[1].text, /#737/);
  assert.match(b[2].text, /#731/);
});

test("a long first sentence is cut at a word, with an ellipsis", () => {
  const long = "Electrical: " + "The pier distribution panel feeds eight slips through long feeders ".repeat(8) + "end.";
  const [b] = bullets(long, { maxChars: 120 });
  assert.equal(b.label, "Electrical");
  assert.ok(b.text.length <= 121);
  assert.match(b.text, /…$/);
  assert.doesNotMatch(b.text, /\s…$/);
});

test("unlabelled paragraphs, single-newline labels, limits and empty input", () => {
  assert.deepEqual(bullets(""), []);
  assert.deepEqual(bullets(null), []);
  const b = bullets("Just a sentence. And another.\nFire protection: None in this set.");
  assert.deepEqual(b.map((x) => x.label), ["", "Fire protection"]);
  assert.equal(b[0].text, "Just a sentence. And another.");
  const many = Array.from({ length: 12 }, (_, i) => `Part ${String.fromCharCode(65 + i)}: Text ${i}.`).join("\n\n");
  assert.equal(bullets(many).length, 8);
  assert.equal(bullets(many, { maxBullets: 3 }).length, 3);
});

test("SettyPMS.html loads it and the email uses it", () => {
  const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
  assert.match(page, /<script src="qaNarrativeBullets\.js"><\/script>/);
  assert.match(page, /qaNarrativeBullets\(/);
  assert.doesNotMatch(page, /function qaNarrativeBullets\b/);
  assert.match(page, /Design as read/);
});
