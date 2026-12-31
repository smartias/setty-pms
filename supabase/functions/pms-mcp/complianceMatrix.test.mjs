// The requirement-by-requirement check saved with a submittal review
// (aiReview.compliance, caCompliance.ts) and its hand-off to the next round.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanComplianceRows, complianceCounts, openComplianceRows, complianceStampWarning, CA_COMPLIANCE_STATUSES, CA_COMPLIANCE_MAX, CA_COMPLIANCE_CARRY_MAX, CA_COMPLIANCE_ASK } from "./caCompliance.ts";
import { relatedItems } from "./caReviewPacket.ts";

const read = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
const row = (o = {}) => ({ requirement: "Working pressure 300 psig", status: "complies", ...o });

test("rows are stored one line each, in order, and a bad row is dropped, not guessed", () => {
  const out = cleanComplianceRows([
    row({ requirement: "  Hose  and\nbraid stainless ", specRef: " 2.2.A.5 ", submitted: "bronze, p.3", status: "does-not-comply", note: "" }),
    row({ status: "probably" }), row({ requirement: "  " }), null, "x",
    row({ status: "not-submitted", earlier: "still-open" }), row({ earlier: "maybe" }),
  ]);
  assert.deepEqual(out, [
    { requirement: "Hose and braid stainless", specRef: "2.2.A.5", submitted: "bronze, p.3", status: "does-not-comply" },
    { requirement: "Working pressure 300 psig", status: "not-submitted", earlier: "still-open" },
    { requirement: "Working pressure 300 psig", status: "complies" },
  ]);
  assert.deepEqual(cleanComplianceRows(undefined), []);
  assert.equal(cleanComplianceRows(Array.from({ length: 90 }, () => row())).length, CA_COMPLIANCE_MAX);
  assert.equal(cleanComplianceRows([row({ requirement: "x".repeat(900) })])[0].requirement.length, 240);
});

test("counts, and what the next round has to answer", () => {
  const rows = cleanComplianceRows([row(), row({ status: "does-not-comply" }), row({ status: "cannot-verify" }), row({ status: "not-submitted", earlier: "still-open" })]);
  assert.deepEqual(complianceCounts(rows), { total: 4, complies: 1, doesNotComply: 1, cannotVerify: 1, notSubmitted: 1 });
  const open = openComplianceRows(rows);
  assert.deepEqual(open.map((r) => r.status), ["does-not-comply", "cannot-verify", "not-submitted"]);
  assert.ok(open.every((r) => !("earlier" in r)), "the earlier mark belongs to the round that set it");
  assert.equal(openComplianceRows(Array.from({ length: 50 }, () => row({ status: "not-submitted" }))).length, CA_COMPLIANCE_CARRY_MAX);
});

test("a stamp that disagrees with the matrix is pointed out, never changed", () => {
  const bad = cleanComplianceRows([row(), row({ status: "does-not-comply" })]);
  assert.match(complianceStampWarning(bad, "Approved"), /Approved, but of the 2 requirements checked 1 do not comply/);
  assert.equal(complianceStampWarning(bad, "Approved as Noted"), null);
  assert.equal(complianceStampWarning(bad, "Revise and Resubmit"), null);
  assert.equal(complianceStampWarning(cleanComplianceRows([row()]), "Approved"), null);
  assert.match(complianceStampWarning(cleanComplianceRows([row({ status: "does-not-comply" })]), "approved as noted"), /none of the 1/);
  assert.equal(complianceStampWarning([], "Approved"), null);
});

test("an earlier round hands its open rows to the resubmittal's packet", () => {
  const earlier = { id: "a", number: "220516-004-0", specSection: "22 05 16", description: "Loops", aiReview: { compliance: [row(), row({ requirement: "NSF 61 certificate", status: "not-submitted" })] } };
  const other = { id: "c", number: "220516-009-0", specSection: "22 05 16", description: "Guides", aiReview: { compliance: [row({ status: "not-submitted" })] } };
  const item = { id: "b", number: "220516-004-1", specSection: "22 05 16", description: "Loops", resubNumber: 1 };
  const rel = relatedItems({ submittals: [earlier, other, item], rfis: [] }, item, "submittal");
  const round = rel.find((r) => r.number === "220516-004-0");
  assert.equal(round.why, "earlier or later submission of this submittal");
  assert.deepEqual(round.openRequirements, [{ requirement: "NSF 61 certificate", status: "not-submitted" }]);
  assert.equal(rel.find((r) => r.number === "220516-009-0").openRequirements, undefined, "another submittal of the section is not a round");
});

test("save_ca_review takes the rows, stores them, keeps them on a merge and refuses them on an RFI", () => {
  const mcp = read("./index.ts");
  const a = mcp.indexOf('mcp.tool("save_ca_review"'), save = mcp.slice(a, a + 34000);
  assert.match(save, /compliance: z\.array\(z\.object\(\{/);
  assert.match(save, /status: z\.enum\(CA_COMPLIANCE_STATUSES\)/);
  assert.match(save, /\.max\(CA_COMPLIANCE_MAX\)\.optional\(\)/);
  assert.match(save, /\.\.\.\(matrix\.length \? \{ compliance: matrix \} : \{\}\)/);
  assert.match(save, /if \(compliance !== undefined\) providedOnly\.compliance = matrix;/);
  assert.match(save, /type === "rfi" && compliance\?\.length\) return asText\(\{ error:/);
  assert.match(read("./caReviewPacket.ts"), /\.\.\.\(isRFI \? \[\] : \[CA_COMPLIANCE_ASK\]\)/);
  assert.match(CA_COMPLIANCE_ASK, /never pass an item you could not check/);
  assert.match(CA_COMPLIANCE_ASK, /INTERNAL/);
});

test("the page layout file names the same four statuses", () => {
  const js = read("../../../caReviewEmail.js");
  const m = /var COMPLIANCE_STATUS = \{([^}]+)\}/.exec(js);
  assert.ok(m, "caReviewEmail.js defines COMPLIANCE_STATUS");
  const keys = [...m[1].matchAll(/"([a-z-]+)":/g)].map((x) => x[1]);
  assert.deepEqual(keys, [...CA_COMPLIANCE_STATUSES]);
});
