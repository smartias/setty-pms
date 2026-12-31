// Tests for caLookup.ts: finding an RFI or submittal by the number as a person
// types it. The cases are the lookups that failed in production (2026-11).
import { strict as assert } from "node:assert";
import test from "node:test";
import { caNumberKey, findCaItemLoose, caMissMessage, submittalSepKey, submittalBaseKey } from "./caLookup.ts";

const rfi = (number, extra = {}) => ({ id: "id-" + number, number, ...extra });

test("the exact number wins, even when another item is the same number written differently", () => {
  const log = [rfi("RFI-012"), rfi("012")];
  const m = findCaItemLoose(log, "012", "rfi");
  assert.equal(m.item, log[1]);
  assert.equal(m.matchedBy, "number");
});

test("an id still finds the item", () => {
  const log = [rfi("RFI-011")];
  assert.equal(findCaItemLoose(log, "id-RFI-011", "rfi").matchedBy, "id");
});

test("an RFI is found when the prefix or leading zeros differ", () => {
  const log = [rfi("RFI-011"), rfi("RFI-343"), rfi("019"), rfi("003 Pre-Bid RFI")];
  assert.equal(findCaItemLoose(log, "011", "rfi").item, log[0]);
  assert.equal(findCaItemLoose(log, "343", "rfi").item, log[1]);
  assert.equal(findCaItemLoose(log, "19", "rfi").item, log[2]);
  assert.equal(findCaItemLoose(log, "RFI-19", "rfi").item, log[2]);
  assert.equal(findCaItemLoose(log, "003 Pre-Bid", "rfi").item, log[3]);
  assert.equal(findCaItemLoose(log, "011", "rfi").matchedBy, "format");
});

test("a different RFI is never taken for the one asked", () => {
  const log = [rfi("BID-RFI-314"), rfi("121.1"), rfi("RFI-005R")];
  assert.equal(findCaItemLoose(log, "121", "rfi").item, null, "121.1 is a follow-up, not RFI 121");
  assert.equal(findCaItemLoose(log, "5", "rfi").item, null, "5R is a revision, not RFI 5");
  assert.equal(findCaItemLoose(log, "314", "rfi").item, null, "the bid RFI is its own item");
  assert.deepEqual(findCaItemLoose(log, "314", "rfi").similar, ["BID-RFI-314"]);
});

test("two live items that fit come back as candidates, not a guess", () => {
  const log = [rfi("RFI-016"), rfi("#16")];
  const m = findCaItemLoose(log, "16", "rfi");
  assert.equal(m.item, null);
  assert.deepEqual(m.candidates, ["RFI-016", "#16"]);
  assert.match(caMissMessage(m, "rfi", "16", "on this project", 2), /fits 2 rfis.*RFI-016, #16/);
});

test("a voided twin does not make the live item ambiguous", () => {
  const log = [rfi("RFI-016", { status: "Void" }), rfi("#16", { status: "Open" })];
  assert.equal(findCaItemLoose(log, "16", "rfi").item, log[1]);
});

test("a submittal is found across spacing, prefix and leading zeros", () => {
  const log = [rfi("23 22 16-1.0"), rfi("230523-001-0"), rfi("SUB-004")];
  assert.equal(findCaItemLoose(log, "232216-1.0", "submittal").item, log[0]);
  assert.equal(findCaItemLoose(log, "23 05 23-1-0", "submittal").item, log[1]);
  assert.equal(findCaItemLoose(log, "4", "submittal").item, log[2]);
  assert.equal(findCaItemLoose(log, "232216-2.0", "submittal").item, null);
});

test("caNumberKey", () => {
  assert.equal(caNumberKey("rfi", "RFI-012"), "12");
  assert.equal(caNumberKey("submittal", "Submittal #23 22 16-1.0"), "232216-1.0");
  assert.equal(caNumberKey("submittal", "SUB-004"), "4");
  assert.equal(caNumberKey("submittal", null), "");
});

test("a miss says what is in the log", () => {
  const log = [rfi("RFI-190A"), rfi("RFI-200")];
  const m = findCaItemLoose(log, "RFI-190", "rfi");
  assert.equal(m.item, null);
  assert.equal(caMissMessage(m, "rfi", "RFI-190", "on project X", 2), 'No rfi "RFI-190" on project X. Closest numbers in the log: RFI-190A.');
  assert.equal(caMissMessage(findCaItemLoose([], "19", "rfi"), "rfi", "19", "on project X", 0),
    'No rfi "19" on project X. The rfi log on project X is empty.');
  assert.equal(findCaItemLoose(log, "", "rfi").item, null);
  assert.equal(findCaItemLoose(null, "1", "rfi").item, null);
});

// ── log statuses (backload_ca_item) ─────────────────────────────────────────
{
  const { canonicalCaStatus, CA_STATUSES } = await import("./caLookup.ts");
  const { readFileSync } = await import("node:fs");
  test("backfill statuses: the log's spelling, known near misses mapped, anything else refused", () => {
    assert.equal(canonicalCaStatus("submittal", "under review"), "Under Review");
    assert.equal(canonicalCaStatus("submittal", "In Review"), "Under Review");
    assert.equal(canonicalCaStatus("submittal", " Revise and  Resubmit "), "Resubmittal Required");
    assert.equal(canonicalCaStatus("rfi", "CLOSED"), "Closed");
    assert.equal(canonicalCaStatus("rfi", "Returned"), null);
    assert.equal(canonicalCaStatus("submittal", "Responded"), null);
    assert.equal(canonicalCaStatus("rfi", ""), null);
  });
  test("the connector's status lists are the ones the PMS and Tracker use (caStatus.js)", async () => {
    const shared = await import("../../../caStatus.js");
    assert.deepEqual(CA_STATUSES.rfi, shared.RFI_STATUSES);
    assert.deepEqual(CA_STATUSES.submittal, shared.SUBMITTAL_STATUSES);
    const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    const body = src.slice(src.indexOf('mcp.tool("backload_ca_item"'));
    assert.match(body.slice(0, 9000), /canonicalCaStatus\(type, args\.status\)/, "backload_ca_item checks the status before writing");
  });
}

// ── Dot for dash, and the revision left off (misses of 2026-12) ─────────────
const sub = (number, extra = {}) => ({ id: "id-" + number, number, ...extra });

test("a submittal typed with a dot finds the one logged with a dash", () => {
  const log = [sub("230529-001-1"), sub("230529-002-0")];
  const m = findCaItemLoose(log, "23 05 29-1.1", "submittal");
  assert.equal(m.item, log[0]);
  assert.equal(m.matchedBy, "format");
  assert.equal(submittalSepKey("23 05 29-1.1"), submittalSepKey("230529-001-1"));
});

test("a submittal typed without its revision finds the only revision logged", () => {
  const log = [sub("078413-013-0"), sub("078413-014-0")];
  const m = findCaItemLoose(log, "078413-013", "submittal");
  assert.equal(m.item, log[0]);
  assert.equal(m.matchedBy, "format");
});

test("without a revision, two live revisions come back as candidates, not a guess", () => {
  const log = [sub("078413-013-0"), sub("078413-013-1")];
  const m = findCaItemLoose(log, "078413-013", "submittal");
  assert.equal(m.item, null);
  assert.deepEqual(m.candidates, ["078413-013-0", "078413-013-1"]);
});

test("a voided revision does not make the live one ambiguous", () => {
  const log = [sub("078413-013-0", { status: "Void" }), sub("078413-013-1")];
  assert.equal(findCaItemLoose(log, "078413-013", "submittal").item, log[1]);
});

test("a two-part number has no revision to drop, and RFIs are untouched", () => {
  assert.equal(submittalBaseKey("078413-013"), null);
  assert.equal(submittalBaseKey("078413-013-0"), "78413-13");
  // "078413" alone must not match "078413-013": the last part there is the sequence.
  assert.equal(findCaItemLoose([sub("078413-013")], "078413", "submittal").item, null);
  assert.equal(findCaItemLoose([rfi("RFI-012-1")], "12", "rfi").item, null);
});

test("the same number written exactly still wins over a revision-less match", () => {
  const log = [sub("078413-013"), sub("078413-013-0")];
  assert.equal(findCaItemLoose(log, "78413-13", "submittal").item, log[0]);
});

// ── 2026-12-31: the misses of the 30 days before (call log) ──
import { similarNumbers, isNotFoundMessage } from "./caLookup.ts";
import { readFileSync } from "node:fs";

test("a submittal typed with its spec section finds the one logged without it", () => {
  const log = [rfi("128-01"), rfi("126-01"), rfi("238126-001-0")];
  assert.equal(findCaItemLoose(log, "260923-128-01", "submittal").item, log[0]);
  assert.equal(findCaItemLoose(log, "260923-126-01", "submittal").item, log[1]);
  // A one-part logged number is never a tail.
  assert.equal(findCaItemLoose([rfi("1")], "230523-1", "submittal").item, null);
  // Two that fit are candidates, not a guess.
  const two = findCaItemLoose([rfi("128-01"), rfi("128-1")], "260923-128-01", "submittal");
  assert.equal(two.item, null);
});

test("a near number is offered, never taken: a bid RFI is not the construction RFI", () => {
  const log = [rfi("BID-RFI-345"), rfi("RFI-327")];
  const m = findCaItemLoose(log, "345", "rfi");
  assert.equal(m.item, null);
  assert.deepEqual(m.similar, ["BID-RFI-345"]);
  assert.match(caMissMessage(m, "rfi", "345", "on project X", 2), /Closest numbers in the log: BID-RFI-345/);
});

test("a miss offers the same spec section's items and skips voided ones", () => {
  const log = [rfi("260533-001-0"), rfi("260533-002-0", { status: "Void" }), rfi("230713-001-0"), rfi("19-01")];
  assert.deepEqual(similarNumbers(log, "260533-019-01", "submittal"), ["19-01", "260533-001-0"]);
  assert.deepEqual(similarNumbers(log, "23 07 13-4.0", "submittal"), ["230713-001-0"]);
  assert.deepEqual(similarNumbers(log, "abc", "submittal"), []);
  const many = Array.from({ length: 20 }, (_, i) => rfi(`260533-0${10 + i}-0`));
  assert.equal(similarNumbers(many, "260533-099-0", "submittal").length, 8);
});

test("not found is not a failure in the call log", () => {
  assert.ok(isNotFoundMessage('No submittal "230713-001-0" on project SAPX246004.00.'));
  assert.ok(isNotFoundMessage('No rfi "345" on this project — run backload_ca_item first.'));
  assert.ok(isNotFoundMessage('"012" fits 2 rfis on this project: 012, RFI-012. Pass the number exactly as one of these is written.'));
  assert.ok(isNotFoundMessage('No project matching "SUNY Old Westbury".'));
  assert.equal(isNotFoundMessage("Supabase 503: upstream"), false);
  assert.equal(isNotFoundMessage("Could not write the review onto the record: Project changed since it was read"), false);
  const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.equal((index.match(/isNotFoundMessage\(/g) || []).length, 2, "both the returned error and the thrown one");
});
