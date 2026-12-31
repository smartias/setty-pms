// P3.12 telemetry: result classification, the project-argument recorder that
// makes the `identifier` alias retirable on evidence, and the posture the
// wrapper must hold (hidden is its own outcome; the insert never sits on the
// response path; the service lane is a label everything downstream excludes).
//
//   node supabase/functions/pms-mcp/telemetry.test.mjs
//
// The functions are COPIES (index.ts boots a server at import); drift checks
// at the bottom compare them against the shipped bodies.

import { isNotFoundMessage } from "./caLookup.ts";
let total = 0, failures = 0;
const check = (ok, label) => { total++; if (!ok) { failures++; console.error("✗ " + label); } };

// ── copies from index.ts ────────────────────────────────────────────────────
const firstString = (...vals) => {
  for (const v of vals) {
    if (typeof v === "string" && v.trim()) return v.trim().slice(0, 120);
  }
  return null;
};
function projectArgName(args) {
  if (firstString(args?.projectNumber)) return "projectNumber";
  if (firstString(args?.identifier)) return "identifier";
  if (firstString(args?.project)) return "project";
  return null;
}
const RESULT_ARRAY_KEYS = [
  "results", "items", "emails", "notes", "projects", "documents", "files", "sheets",
  "findings", "entries", "matches", "milestones", "contacts", "companies", "photos",
];
function relatedResultCount(payload) {
  const results = payload?.relatedProjects?.results;
  if (!Array.isArray(results)) return 0;
  let sum = 0;
  for (const r of results) {
    if (!r || typeof r !== "object" || r.error) continue;
    if (typeof r.count === "number") { sum += Math.max(r.count, 0); continue; }
    for (const k of RESULT_ARRAY_KEYS) {
      if (Array.isArray(r[k])) { sum += r[k].length; break; }
    }
  }
  return sum;
}
function classifyResult(payload, recordTool = false) {
  if (!payload || typeof payload !== "object") return { outcome: "hit", resultCount: null, detail: null };
  if (payload.error) {
    if (isNotFoundMessage(payload.error)) return { outcome: "empty", resultCount: 0, detail: String(payload.error).slice(0, 300) };
    return { outcome: "error", resultCount: null, detail: String(payload.error).slice(0, 300) };
  }
  let count = typeof payload.count === "number" ? payload.count : null;
  if (count === null && !recordTool) {
    for (const k of RESULT_ARRAY_KEYS) {
      if (Array.isArray(payload[k])) { count = payload[k].length; break; }
    }
  }
  if (count === 0) {
    // Nothing on the named project, but its Related Projects siblings answered
    // too (relatedSearch.ts attaches each sibling's own result). If any of them
    // found something the caller was served, so this is a hit: logging it
    // `empty` counted a document found under the sibling phase as a miss.
    const related = relatedResultCount(payload);
    if (related > 0) {
      return { outcome: "hit", resultCount: related, detail: `0 on the named project; ${related} on related project(s)` };
    }
    return { outcome: "empty", resultCount: 0, detail: payload.reason ? String(payload.reason).slice(0, 300) : null };
  }
  return { outcome: "hit", resultCount: count, detail: null };
}

// ── 1. classifyResult ───────────────────────────────────────────────────────
check(classifyResult({ count: 3, sheets: [] }).outcome === "hit", "count wins over an array key");
check(classifyResult({ count: 0, sheets: [{}] }).outcome === "empty", "count 0 is empty even with a non-empty array elsewhere");
check(classifyResult({ project: "X", sheets: [] }).outcome === "empty", "an empty sheets array with no count is empty");
check(classifyResult({ files: [], folder: "Outgoing" }).outcome === "empty", "an empty files array with no count is empty");
check(classifyResult({ findings: [{ title: "a" }] }).resultCount === 1, "findings array counted");
check(classifyResult({ documents: [1, 2] }).resultCount === 2, "documents array counted");
check(classifyResult({ error: "boom", nextStep: "x" }).outcome === "error", "payload.error is an error");
check(classifyResult({ error: "boom" }).detail === "boom", "error detail carried");
check(classifyResult({ error: 'No submittal "230713-001-0" on project X.' }).outcome === "empty", "an item not in the log is empty, not an error");
check(classifyResult({ error: 'No project matching "Old Westbury".' }).resultCount === 0, "a project that matches nothing is empty");
check(classifyResult({ count: 0, reason: "no folder" }).detail === "no folder", "empty reason carried");
// A one-record tool (get_project): the record's own empty lists are not the result.
check(classifyResult({ name: "Tabler", emails: [], notes: [] }, true).outcome === "hit" &&
      classifyResult({ name: "Tabler", emails: [], notes: [] }, true).resultCount === null,
  "a found record with empty emails/notes lists is a hit, not empty");
check(classifyResult({ name: "Tabler", emails: [] }).outcome === "empty", "the same payload from a list tool is still empty");
check(classifyResult({ error: "No project matching" }, true).outcome === "error", "a record tool's error is still an error");
check(classifyResult({ count: 0, emails: [] }, true).outcome === "empty", "a record tool's explicit count 0 is still empty");
check(classifyResult({ project: {} }).outcome === "hit" && classifyResult({ project: {} }).resultCount === null,
  "a payload with no count and no known array is a hit with unknown count");
check(classifyResult("plain text").outcome === "hit" && classifyResult(null).outcome === "hit",
  "non-object payloads are hits");
check(classifyResult({ count: 2, results: [] }).resultCount === 2, "resultCount is the count, not the array length");
// Related Projects: a miss on the named project that a sibling answered is a hit.
{
  const sib = (extra) => ({ count: 0, sheets: [], relatedProjects: { group: "G", included: true, results: extra } });
  const found = classifyResult(sib([{ project: "A.01", count: 3, sheets: [{}, {}, {}] }, { project: "A.02", count: 0, sheets: [] }]));
  check(found.outcome === "hit" && found.resultCount === 3, "0 on the named project and 3 on a sibling is a hit of 3");
  check(/0 on the named project; 3 on related/.test(found.detail), "the detail says the rows came from related projects");
  check(classifyResult(sib([{ project: "A.01", milestones: [{}, {}] }, { project: "A.02", count: 1 }])).resultCount === 3,
    "a sibling with no count is read by its array; siblings are summed");
  check(classifyResult(sib([{ project: "A.01", count: 0 }, { project: "A.02", error: "drive unreachable" }])).outcome === "empty",
    "nothing on any sibling, or a sibling that failed, is still empty");
  check(classifyResult(sib([{ project: "A.01", error: "x", count: 5 }])).outcome === "empty", "a failed sibling counts for nothing");
  check(classifyResult({ count: 0, relatedProjects: "Includes notes from sibling project(s) ..." }).outcome === "empty",
    "the merged-list tools' sentence is not a result list (their count already includes siblings)");
  check(classifyResult({ count: 0, relatedProjects: { included: false, note: "left out" } }).outcome === "empty",
    "siblings left out (includeRelated: false) leaves an empty result empty");
  check(classifyResult({ count: 2, relatedProjects: { results: [{ count: 9 }] } }).resultCount === 2,
    "a hit on the named project keeps its own count");
  check(classifyResult({ count: 0, reason: "no folder", relatedProjects: { results: [{ count: 0 }] } }).detail === "no folder",
    "an empty result keeps its reason");
}

// ── 2. projectArgName ───────────────────────────────────────────────────────
check(projectArgName({ projectNumber: "SAPX196006.00" }) === "projectNumber", "projectNumber recorded");
check(projectArgName({ identifier: "SAPX196006.00" }) === "identifier", "identifier (deprecated alias) recorded");
check(projectArgName({ project: "Tabler Quad" }) === "project", "project recorded");
check(projectArgName({ projectNumber: "A", identifier: "B" }) === "projectNumber", "projectNumber wins when both sent (matches projectRef precedence)");
check(projectArgName({ projectNumber: "   ", identifier: "B" }) === "identifier", "blank projectNumber does not count as used");
check(projectArgName({ query: "x" }) === null && projectArgName(undefined) === null, "no project parameter is null");

// ── 3. Drift checks against the shipped source ─────────────────────────────
import { readFileSync } from "node:fs";
const shipped = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
const here = readFileSync(new URL(import.meta.url), "utf8");
function extractBody(src, fn) {
  const i = src.indexOf(`function ${fn}(`);
  if (i < 0) return null;
  // The body's brace is the first one that ends a line; the TS return type
  // annotation on classifyResult carries inline braces before it.
  const open = src.indexOf("{\n", i);
  let depth = 0;
  for (let j = open; j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && --depth === 0) return src.slice(open, j + 1);
  }
  return null;
}
const normalise = (body) => body
  .split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n")
  .replace(/: number \| null/g, "").replace(/: any/g, "").replace(/: string/g, "")
  .replace(/\s+/g, " ").trim();
for (const fn of ["classifyResult", "relatedResultCount", "projectArgName"]) {
  const a = extractBody(shipped, fn);
  const b = extractBody(here, fn);
  check(a !== null, `could not find ${fn} in index.ts — extractor needs updating`);
  check(b !== null, `could not find ${fn} in this test file — extractor needs updating`);
  check(a !== null && b !== null && normalise(a) === normalise(b),
    `${fn} has DRIFTED from index.ts. Sync the copy in this test and re-run.`);
}
const has = (needle, label) => check(shipped.includes(needle), `${label} has DRIFTED from this test's anchor`);
has('"findings", "entries", "matches", "milestones", "contacts", "companies", "photos",', "result array key list");
has('const RECORD_TOOLS = new Set(["get_project", "get_ca_review_packet", "get_qa_review_packet"]);', "get_project and the two review packets are classified as one-record tools");
has('classifyResult(JSON.parse(res?.content?.[0]?.text ?? "null"), RECORD_TOOLS.has(name))', "the wrapper tells classifyResult which tools return one record");
has('type TelemetryOutcome = "hit" | "empty" | "error" | "hidden";', "hidden is its own outcome");
has('cls = { outcome: "hidden", resultCount: null, detail: `caps: projects.view denied for "${ref}"`.slice(0, 300) };',
  "the caps hide path logs hidden, not error");
has("function logTelemetry(row: Record<string, unknown>): void {", "logTelemetry is synchronous fire-and-forget");
has("if (rt && typeof rt.waitUntil === \"function\") rt.waitUntil(settled);", "the background insert is handed to EdgeRuntime.waitUntil");
check(!/finally \{[\s\S]{0,400}await logTelemetry\(/.test(shipped), "the wrapper's finally does not await the telemetry insert");
has("project_arg: projectArgName(args),", "project_arg is written on every row");
has('const TELEMETRY_SERVICE_LABEL = "(shared-secret)";', "service-lane label is one constant");
has('currentCaller().kind === "service" ? TELEMETRY_SERVICE_LABEL : currentCaller().email', "telemetry labels the shared-secret lane");
has("if (!email || email === TELEMETRY_SERVICE_LABEL || email === self || !ref || !refSet.has(ref)) continue;",
  "team activity excludes the service lane");

// The Admin card must treat the label as the service lane, not a person.
const admin = readFileSync(new URL("../../../SettyAdmin.html", import.meta.url), "utf8");
check(admin.includes('const SERVICE_LABEL = "(shared-secret)";') &&
      admin.includes("const isService = (r) => !r.caller_email || r.caller_email === SERVICE_LABEL;"),
  "Admin Usage & audit card recognises the service-lane label");
// The totals are added up in the database: the label becomes "no caller" there,
// and the page counts only rows that have one.
const summary = readFileSync(new URL("../../migrations/20261231180000_mcp_audit_summary.sql", import.meta.url), "utf8");
check(summary.includes("nullif(m.caller_email, '(shared-secret)') as caller") &&
      admin.includes("callers.filter(c => c.caller).length"),
  "Admin card's signed-in caller count excludes the service lane");

console.log(failures
  ? `\n${failures} of ${total} assertions FAILED`
  : `\nall ${total} assertions pass (telemetry)`);
process.exit(failures ? 1 : 0);
