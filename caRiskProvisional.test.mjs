// caRiskProvisional.js: the provisional colour of an open item with no review.
//   node --test caRiskProvisional.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = f => readFileSync(new URL(f, import.meta.url), "utf8");
const src = read("./caRiskProvisional.js");
const root = {};
new Function("window", src)(root);
const P = root.CaRiskProvisional;
const pms = read("./SettyPMS.html").replace(/\r\n/g, "\n"), tracker = read("./RFISubmittalSync_Preview.html");
const connector = read("./supabase/functions/pms-mcp/caRisk.ts");

test("the patterns are the connector's, letter for letter", () => {
  for (const name of ["LIFE_SAFETY_RE", "SUBSTITUTION_RE", "COST_RE", "FIELD_RE"]) {
    const m = new RegExp("const " + name + " = (\\/.*\\/i);?\\n").exec(connector);
    assert.ok(m, name + " in caRisk.ts");
    assert.equal(String(P.patterns[name]), m[1], name);
  }
  // The same fields of the item are read, in the same order.
  const fields = /return \[(item\?\.[^\]]+)\]/.exec(connector)[1].replace(/item\?\./g, "").split(/,\s*/);
  assert.deepEqual(fields, ["title", "description", "fullDescription", "question", "notes", "response", "comments"]);
  for (const f of fields) assert.match(src, new RegExp("item\\." + f + "\\b"), f);
});

test("teal when the item's own words say look harder, grey Not reviewed otherwise, never more", () => {
  const plain = P.of({ number: "230500-001-0", specSection: "23 05 00", discipline: "Mechanical", description: "Hangers and supports" }, false);
  assert.equal(plain.level, "none", "never green: nobody has looked");
  assert.match(plain.why, /^Not reviewed yet/);
  assert.match(P.of({ specSection: "21 13 13" }, false).why, /^Provisional.*not a review/);
  assert.equal(P.of({ specSection: "21 13 13", description: "Sprinkler heads" }, false).level, "caution");
  assert.equal(P.of({ discipline: "Fire Protection", description: "Pipe" }, false).level, "caution");
  assert.deepEqual(P.of({ title: "Duct does not fit above ceiling", question: "Existing conditions differ" }, true).keys, ["field-condition"]);
  assert.equal(P.of({ description: "Duct does not fit" }, false).level, "none", "a field condition is an RFI signal only");
  assert.deepEqual(P.of({ number: "233113-004-2", description: "Ductwork" }, false).keys, ["late-round"]);
  assert.deepEqual(P.of({ number: "233113-004-1", description: "Ductwork" }, false).keys, []);
  const worst = P.of({ specSection: "28 31 00", description: "Fire alarm substitution, additional cost, change order", number: "283100-001-3" }, false);
  assert.equal(worst.level, "caution", "signals alone never pass teal");
  assert.equal(P.of(null, true), null);
});

test("the office's standing RFI paragraphs are not a signal", () => {
  const boiler = "This RFI, RFI response, and related correspondence shall not be construed as authorization for additional costs unless by accepted change order (ACO).";
  assert.equal(P.of({ title: "Confirm valve tag", response: boiler }, true).level, "none");
});

test("both pages load the one file at its version and keep no copy", () => {
  const v = /CA_RISK_PROVISIONAL_VERSION = "([^"]+)"/.exec(src)[1];
  for (const page of [pms, tracker]) {
    assert.ok(page.includes('<script src="caRiskProvisional.js?v=' + v + '"></script>'), "loaded at " + v);
    assert.doesNotMatch(page, /LIFE_SAFETY_RE|SUBSTITUTION_RE/, "no copy of the patterns");
  }
});

test("the chip is only for an open item with no saved level, dashed and marked", () => {
  const fn = (s, name) => { const i = s.indexOf("function " + name + "("); assert.ok(i >= 0, name); let d = 0, j = s.indexOf("{", s.indexOf(")", i)); for (; j < s.length; j++) { if (s[j] === "{") d++; else if (s[j] === "}" && --d === 0) break; } return s.slice(i, j + 1); };
  const chip = fn(pms, "CaProvisionalChip");
  assert.match(chip, /!caIsOpenStatus\(isRFI, item\.status\) \|\| caRiskOf\(item\.aiReview\)\) return null/);
  assert.match(chip, /1px dashed/);
  assert.match(chip, /pr\.level === "none" \? "Not reviewed" : st\.label \+ "\?"/);
  assert.doesNotMatch(src, /"low"/, "the file never says green");
  assert.equal((pms.match(/<CaProvisionalChip /g) || []).length, 3, "RFI list, Submittals list, Team Dashboard");
  const t = fn(tracker, "caProvisionalChipHtml");
  assert.match(t, /!OPEN_STATUSES\.includes\(r\.status\|\|""\)\|\|caRiskKey\(r\)!=="none"\) return ""/);
  assert.match(t, /1px dashed/);
  assert.match(t, /esc\(pr\.why\)/);
  assert.match(t, /pr\.level==="none"\?"Not reviewed":st\[0\]\+"\?"/);
  // Not counted with the reviewed levels: the count rows read only a saved level.
  assert.doesNotMatch(fn(pms, "caRiskKey"), /Provisional/);
  assert.doesNotMatch(fn(tracker, "caRiskKey"), /Provisional/);
});
