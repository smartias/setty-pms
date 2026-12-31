// Tests for documentSearch.ts: how find_document narrows candidates in SQL and
// shapes rows back into files for the existing scorer. The ranking itself is
// covered by findDocument.test.mjs and is unchanged.
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";
import {
  safeTokens, buildDocumentsQuery, tableIsFresh, rowToFile, fullFolderPath, unlabelledFor,
  DOCS_TABLE_MAX_AGE_MS, DOCS_TABLE_MAX_ROWS, otherDriveNumber, unownedDriveNumber, driveFilesToAdd, liveRecordForNumber, linkedFolderIsFree,
} from "./documentSearch.ts";
import { norm, normaliseDocType, normaliseDiscipline, DOC_TYPES } from "./documentMeta.ts";

const NOW = Date.parse("2026-10-02T12:00:00Z");

test("the table is trusted only after a recent completed sync", () => {
  assert.equal(tableIsFresh(null, NOW), false);
  assert.equal(tableIsFresh({ last_completed_at: null }, NOW), false);
  assert.equal(tableIsFresh({ last_completed_at: "garbage" }, NOW), false);
  assert.equal(tableIsFresh({ last_completed_at: "2026-10-01T03:00:00Z" }, NOW), true);
  assert.equal(tableIsFresh({ last_completed_at: new Date(NOW - DOCS_TABLE_MAX_AGE_MS - 1000).toISOString() }, NOW), false);
});

test("hard filters become eq filters on the view; no filters means none", () => {
  const withBoth = buildDocumentsQuery({ projectPrefix: "SAPX196006.00", tokens: [], docType: "Comment Log", discipline: "FP" });
  assert.match(withBoth, /^pms_documents_v\?select=/);
  assert.ok(withBoth.includes("project_prefix=eq.sapx196006.00"));
  assert.ok(withBoth.includes("doc_type=eq.Comment%20Log"));
  assert.ok(withBoth.includes("discipline=eq.FP"));
  assert.ok(!withBoth.includes("or=("), "no tokens, no prefilter");
  const bare = buildDocumentsQuery({ projectPrefix: "p1", tokens: ["narrative"] });
  assert.ok(!bare.includes("doc_type=eq") && !bare.includes("discipline=eq"));
  assert.ok(bare.includes("order=item_id"), "paging must be deterministic");
});

test("tokens are made safe for PostgREST and cannot act as wildcards", () => {
  assert.deepEqual(safeTokens(["100%", "a_b", "(x),y", "", "CD"]), ["100", "ab", "xy", "cd"]);
  const q = buildDocumentsQuery({ projectPrefix: "p1", tokens: ["100%", "bod,x", "(a)"] });
  const patterns = [...q.matchAll(/\.ilike\.\*([^*]*)\*/g)].map((m) => m[1]);
  assert.ok(patterns.length >= 9, "three tokens, three columns");
  for (const pat of patterns) assert.match(pat, /^[a-z0-9]+$/, "no ilike wildcards or filter syntax smuggled in");
  assert.ok(q.includes("name.ilike.*bodx*"));
});

test("scope only matches for library rows, so naming the project number does not pull in the project", () => {
  const q = buildDocumentsQuery({ projectPrefix: "p1", tokens: ["sapx196006"] });
  assert.ok(q.includes("and(scope.like.lib:*,scope.ilike.*sapx196006*)"));
  assert.ok(!/,scope\.ilike/.test(q.replace("and(scope.like.lib:*,scope.ilike.", "")));
});

test("the prefilter is a superset of what the scorer's includes() can match", () => {
  // The scorer tests norm(name).includes(token) / norm(path).includes(token).
  // The SQL prefilter tests lower(raw).includes(safeToken). Every scorer hit
  // must also be a prefilter hit, or a real match is dropped before ranking.
  const names = [
    "E211 - GROUND FLOOR PLAN - EAST WING - ELECTRICAL POWER.pdf", "STTQ-01-E_Bulletin #13.pdf",
    "FP Basis of Design.docx", "2026-05-19 BOYLAN HALL.pdf", "M501_MECHANICAL_DETAILS.pdf",
    "Fee proposal (CD) rev.2.pdf", "100% CD Narrative.docx",
  ];
  const queries = ["electrical power", "bulletin 13", "basis of design", "boylan", "mechanical details", "fee proposal cd", "100% cd narrative", "13", "rev 2"];
  for (const n of names) for (const query of queries) {
    for (const tok of norm(query).split(" ").filter(Boolean)) {
      const scorerHit = norm(n).includes(tok);
      const sqlHit = safeTokens([tok]).some((t) => n.toLowerCase().includes(t));
      if (scorerHit) assert.ok(sqlHit, `prefilter lost "${tok}" in "${n}"`);
    }
  }
});

test("library rows regain their top folder so the scorer sees the client name", () => {
  assert.equal(fullFolderPath({ scope: "lib:Proposals/Dutchess County", folder_path: "Round 2" }), "Dutchess County/Round 2");
  assert.equal(fullFolderPath({ scope: "lib:Proposals/Dutchess County", folder_path: "/" }), "Dutchess County");
  assert.equal(fullFolderPath({ scope: "sapx196006.00", folder_path: "Outgoing/2026-04-17_Bulletin #13" }), "Outgoing/2026-04-17_Bulletin #13");
  assert.equal(fullFolderPath({ scope: "sapx196006.00", folder_path: "" }), "/");
});

test("a row becomes the file shape the scorer and read_document already use", () => {
  const f = rowToFile({
    item_id: "d|1", scope: "sapx196006.00", library: "Project Document Library", folder_path: "Outgoing/2026-04-17_Bulletin #13",
    name: "E211.PDF", ext: "PDF", web_url: "https://x", modified_at: "2026-09-09T16:44:42Z",
  });
  assert.deepEqual(f, {
    itemId: "d|1", name: "E211.PDF", library: "Project Document Library", folderPath: "Outgoing/2026-04-17_Bulletin #13",
    webUrl: "https://x", modified: "2026-09-09T16:44:42Z", size: 0, ext: "pdf",
  });
});

test("filter words: any spelling of a known type or discipline, nothing else", () => {
  assert.equal(normaliseDocType("narratives"), "Narrative");
  assert.equal(normaliseDocType("COMMENT LOG"), "Comment Log");
  assert.equal(normaliseDocType("Drawings"), "Drawing");
  assert.equal(normaliseDocType("email attachment"), "Email Attachment");
  assert.equal(normaliseDocType("lunch menu"), null);
  for (const t of DOC_TYPES) assert.equal(normaliseDocType(t), t);
  assert.equal(normaliseDiscipline("mechanical"), "M");
  assert.equal(normaliseDiscipline("Fire Protection"), "FP");
  assert.equal(normaliseDiscipline("plumbng"), null);
});

test("the cap is explicit, not a silent sample", () => {
  assert.equal(DOCS_TABLE_MAX_ROWS % 1000, 0, "rows are pulled in whole 1000-row PostgREST pages");
});

// ── wiring: the handler really reads the table, and nothing else changed ────
const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const handler = shipped.slice(shipped.indexOf('mcp.tool("find_document"'), shipped.indexOf("// ─── SHEET INDEX"));
test("find_document reads the table first and falls back to the live walk", () => {
  assert.ok(handler.includes("documentsFromTable("), "reads the table");
  assert.ok(handler.includes(": await projectTree(String(project).toLowerCase().trim())"), "keeps the live walk as fallback");
  assert.ok(handler.includes("FIND_DOCUMENT_USE_TABLE"), "has a kill switch");
  assert.ok(handler.includes("normaliseDiscipline(discipline)") && handler.includes("normaliseDocType(docType)"), "validates the hard filters");
});
test("prepare_transmittal still walks the live tree untouched", () => {
  const pt = shipped.slice(shipped.indexOf('mcp.tool("prepare_transmittal"'), shipped.indexOf('mcp.tool("prepare_transmittal"') + 12000);
  assert.ok(!pt.includes("documentsFromTable"), "only find_document switched");
});

// ── Files the index could not label (2026-12-01) ─────────────────────────────

test("keepUnlabelled asks for the label OR no label, and still ANDs the word filter", () => {
  const one = buildDocumentsQuery({ projectPrefix: "p1", tokens: [], docType: "Comment Log", keepUnlabelled: true });
  assert.ok(one.includes("&or=(doc_type.eq.%22Comment%20Log%22,doc_type.is.null)&"), one);
  assert.ok(!one.includes("doc_type=eq."));

  const all = buildDocumentsQuery({ projectPrefix: "p1", tokens: ["narrative"], docType: "Narrative", discipline: "FP", keepUnlabelled: true });
  assert.ok(all.includes("&and=(or(doc_type.eq.%22Narrative%22,doc_type.is.null),or(discipline.eq.%22FP%22,discipline.is.null),or(name.ilike.*narrative*,"), all);
  assert.ok(!/[?&]or=/.test(all), "several groups go out as one and=(...), never as repeated or= keys");

  const words = buildDocumentsQuery({ projectPrefix: "p1", tokens: ["narrative"], keepUnlabelled: true });
  assert.equal(words, buildDocumentsQuery({ projectPrefix: "p1", tokens: ["narrative"] }), "no label filter, nothing changes");
});

test("unlabelledFor names the label a row lacks, only among those asked for", () => {
  assert.deepEqual(unlabelledFor({ doc_type: null, discipline: "M" }, { docType: "Spec", discipline: "M" }), ["docType"]);
  assert.deepEqual(unlabelledFor({ doc_type: "Spec", discipline: null }, { docType: "Spec" }), []);
  assert.deepEqual(unlabelledFor({ doc_type: null, discipline: null }, { docType: "Spec", discipline: "M" }), ["docType", "discipline"]);
  assert.deepEqual(unlabelledFor(null, { docType: "Spec" }), [], "the live folder walk has no labels at all");
});

test("find_document keeps unlabelled files, ranks them after labelled ones and says so", () => {
  const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.equal(shipped.split("keepUnlabelled: true").length - 1, 2, "both index reads");
  assert.ok(shipped.includes("(a.missing.length ? 1 : 0) - (b.missing.length ? 1 : 0) ||"), "labelled first");
  assert.ok(shipped.includes("labelMissing: r.missing"));
  assert.ok(shipped.includes("labelledMatches: phaseFiltered.length - unl, unlabelledMatches: unl,"));
});

test("a project's drive folder number is another number, or nothing", () => {
  assert.equal(otherDriveNumber({ projectNumber: "SAPX256010.01", driveNumber: " SAPX256010.00 " }), "sapx256010.00");
  assert.equal(otherDriveNumber({ projectNumber: "SAPX256010.01", driveNumber: "sapx256010.01" }), null);
  assert.equal(otherDriveNumber({ projectNumber: "SAPX256010.01", driveNumber: "" }), null);
  assert.equal(otherDriveNumber({ projectNumber: "SAPX256010.01" }), null);
  assert.equal(otherDriveNumber(null), null);
});

test("the drive folder number adds drive files only, each once", () => {
  const have = [{ itemId: "sp1" }, { itemId: "az:a" }];
  const extra = [{ itemId: "az:a" }, { itemId: "az:b" }, { itemId: "sp2" }, { itemId: "az:b" }, { itemId: "" }];
  assert.deepEqual(driveFilesToAdd(have, extra), [{ itemId: "az:b" }]);
  assert.deepEqual(driveFilesToAdd([], null), []);
});

test("find_document and the drive pointer look under the drive folder number only for a project the caller can see", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const helper = src.slice(src.indexOf("async function visibleDriveNumber"), src.indexOf("async function azureAnnexFor"));
  assert.match(helper, /otherDriveNumber\(/);
  assert.match(helper, /projectRefVisible\(dn\)/, "a hidden project's file names are not shown");
  const fd = src.slice(src.indexOf('mcp.tool("find_document"'));
  assert.match(fd.slice(0, fd.indexOf("const now = Date.now();")), /visibleDriveNumber\(String\(project\)\)[\s\S]*driveFilesToAdd\(/);
  const annex = src.slice(src.indexOf("async function azureAnnexFor"), src.indexOf("// Visibility for share paths"));
  assert.match(annex, /visibleDriveNumber\(num\)/);
});

test("the photo, drawing-set and CA readers fall back to the drive folder number; the indexes do not", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const body = (name, end) => src.slice(src.indexOf("async function " + name), src.indexOf(end, src.indexOf("async function " + name)));
  const dn = body("azureProjectHitsDn", "function azureFolderPointer");
  assert.match(dn, /if \(own\.hits\.length\) return own;/, "the project's own folder wins");
  assert.match(dn, /visibleDriveNumber\(num\)/);
  for (const [name, end] of [["driveFieldPhotoRows", "\n}\n"], ["liveSetCandidates", "\n}\n"], ["azureCaItems", "\n}\n"]]) {
    assert.match(body(name, end), /azureProjectHitsDn\(/, name);
  }
  // Keyed by file: a folder indexed under two project numbers would flip between them.
  for (const [name, end] of [["projectTree", "\n}\n"], ["azureDrawingScope", "\n}\n"]]) {
    assert.doesNotMatch(body(name, end), /azureProjectHitsDn\(/, name);
  }
  assert.match(src, /sameProjectNumber\(gate\.projectNumber, w\.num\) \|\| sameProjectNumber\(gate\.projectNumber, w\.project\?\.driveNumber\)/, "save_photo_tags accepts the drive folder number");
  const sib = body("drawingSiblingsOf", "const withRelatedDrawings");
  assert.match(sib, /await getProjects\(\)/, "visibility-filtered list");
  assert.equal((src.match(/handler: (withUnreadDrawings\()?withRelatedDrawings\(/g) || []).length, 2, "search_drawings and find_equipment");
});

test("a drive folder number that no live record carries belongs to the project that names it", () => {
  const ca = { projectNumber: "SAPX216001.01", driveNumber: "SAPX216001.00" };
  // No record numbered .00: this project indexes and answers for the folder.
  assert.equal(unownedDriveNumber(ca, [ca, { projectNumber: "SAPX256010.00" }]), "sapx216001.00");
  // A live record carries it: that record indexes its own folder (the Public Restroom case).
  assert.equal(unownedDriveNumber(ca, [ca, { projectNumber: " sapx216001.00 " }]), null);
  // An archived record is not indexed, so it does not own the folder.
  assert.equal(unownedDriveNumber(ca, [ca, { projectNumber: "SAPX216001.00", archived: true }]), "sapx216001.00");
  // No drive folder number, or its own: nothing to take over.
  assert.equal(unownedDriveNumber({ projectNumber: "SAPX216001.01" }, []), null);
  assert.equal(unownedDriveNumber({ projectNumber: "SAPX216001.01", driveNumber: "sapx216001.01" }, []), null);
  assert.equal(unownedDriveNumber(null, []), null);
});

test("a hand-linked folder: the record is found whatever the letter case of the number", () => {
  const all = [
    { id: "a", projectNumber: "SAPX216001.01" },
    { id: "old", projectNumber: "SAPX216001.01", archived: true },
    { id: "b", projectNumber: " SIPQ262928.00 " },
  ];
  // The file index passes its scope, which is lower case.
  assert.equal(liveRecordForNumber("sapx216001.01", all)?.id, "a");
  assert.equal(liveRecordForNumber("SAPX216001.01", all)?.id, "a");
  assert.equal(liveRecordForNumber("sipq262928.00", all)?.id, "b");
  assert.equal(liveRecordForNumber("sapx999999.00", all), null);
  assert.equal(liveRecordForNumber("", all), null);
  assert.equal(liveRecordForNumber("sapx216001.01", [{ id: "old", projectNumber: "SAPX216001.01", archived: true }]), null, "an archived record is not indexed");
});

test("a hand-linked folder is not read when another live record is numbered after it", () => {
  const all = [{ projectNumber: "SAPX216001.01" }, { projectNumber: "SIPQ262928.00" }, { projectNumber: "SIPQ262928.04" }, { projectNumber: "SAPQ258915.04", archived: true }];
  // No record is numbered SAPX216001.00: the linked folder is this project's.
  assert.equal(linkedFolderIsFree("SAPX216001.00", "sapx216001.01", all), true);
  // A folder carrying the project's own number, with a name after it.
  assert.equal(linkedFolderIsFree("SAPX216001.01 North Wing", "SAPX216001.01", all), true);
  // SIPQ262928.04 has its own record, which indexes that folder itself.
  assert.equal(linkedFolderIsFree("SIPQ262928.04", "sipq262928.00", all), false);
  // An archived record does not own a folder.
  assert.equal(linkedFolderIsFree("SAPQ258915.04", "sapq238915.00", all), true);
  assert.equal(linkedFolderIsFree("", "sapx216001.01", all), false);
});

test("index.ts looks a linked folder's record up without case, and checks the folder is free", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const i = src.indexOf("async function azureLinkedFolder(");
  const fn = src.slice(i, src.indexOf("\n}\n", i));
  assert.ok(i > 0);
  assert.doesNotMatch(fn, /projectNumber=eq\./, "an exact-text match misses a lower-cased number");
  assert.match(fn, /liveRecordForNumber\(num, every\)/);
  assert.match(fn, /linkedFolderIsFree\(/);
});
