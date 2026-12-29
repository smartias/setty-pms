// readinessCheck.js: the request behind "Run a Readiness check" on the
// Schedule tab. It opens a Claude chat that compares the firm's design task
// lists (the connector's get_design_tasks) with what is on file for ONE
// deliverable and names the few gaps that matter.
//
// It stores nothing, and the chat is told to change nothing: there is no
// status and no tick box, because nobody would keep one up.
//
// A plain <script src> (not a module): SettyPMS.html loads it. Bump
// READINESS_CHECK_VERSION and the ?v= together. Tests: readinessCheck.test.mjs.
var READINESS_CHECK_VERSION = "2026-12-29a";

function rcText(v) { return String(v == null ? "" : v).replace(/\s+/g, " ").trim(); }

// The task-list phases a deliverable's NAME says. The phase code is not used:
// PMs rename phases and keep the code ("100% CD" sits on code DD, and
// "Mobilization" on SD), so a code would point the check at the wrong list.
function readinessPhases(name) {
  var s = rcText(name).toLowerCase(), out = [];
  if (/\bsds?\b|schematic|concept/.test(s)) out.push("SD");
  if (/\bdds?\b|design development/.test(s)) out.push("DD");
  if (/\bcds?\b|construction doc|permit|\bbid\b/.test(s)) out.push("CD");
  if (/\bca\b|construction admin/.test(s)) out.push("CA");
  return out;
}

// Only work still ahead is worth checking.
function readinessOffered(m) {
  return !!m && !m.cancelled && !(Number(m.pctComplete) >= 100) && !!rcText(m.name);
}

function readinessPrompt(project, m) {
  var p = project || {}, ms = m || {};
  var num = rcText(p.projectNumber), nm = rcText(p.name);
  var label = num && nm ? num + " (" + nm + ")" : num || nm;
  var phases = readinessPhases(ms.name);
  return [
    "Run a readiness check on project " + label + " with the Setty PMS connector, for this deliverable: \"" + rcText(ms.name) + "\", " +
      (ms.dueDate ? "due " + rcText(ms.dueDate) : "no due date set") + ", " + (Number(ms.pctComplete) || 0) + "% complete in the PMS.",
    "",
    "1. WHERE THE JOB IS. Read the project (get_project, list_milestones), the newest filed emails (search_emails, read_email) and the newest sets issued (find_latest_drawing_sets). If the record shows this deliverable already went out, was dropped, or another piece of work is the live one, say so first and check what is actually next. If files or emails point to a related project number (.00 and .01), look there too.",
    "2. OUR SCOPE. Read the contracted scope and which disciplines we have. Skip anything outside it.",
    "3. THE TASKS. Call get_design_tasks for each of our disciplines" +
      (phases.length ? ", phase " + phases.join(" and ") + ", and glance at the phase before for anything this one depends on."
        : ". The name does not say which phase list applies (Start-up, SD, DD, CD or CA): work it out from the record, and tell me which you used. If none fits, say so and check against the scope only."),
    "4. THE EVIDENCE. For each task that fits this job, look for it yourself (find_document, list_project_documents, search_emails, search_notes, list_action_items, list_qa_findings). Open the few files the answer rests on: a report marked closed can still have an open item in it.",
    "5. THE ANSWER. Start with one line: does this look ready, close, or not yet, and why. Then the few gaps that matter, five at most, most consequential first, items with a long wait or an outside party ahead of the rest. For each: what is missing or out of date, where you looked, and what to do next and who would do it. Then one line on what looks in good shape, and what you could not read.",
    "",
    "Say \"nothing found on file\", never \"not done\": calculations, calls and reviews often leave no file. Do not give me the whole task list. The project's contract and the agency's own submission requirements come before our general lists. If there are no real gaps, say that.",
    "Only read. Do not create, save or send anything unless I ask."
  ].join("\n");
}

var ReadinessCheck = { VERSION: READINESS_CHECK_VERSION, phases: readinessPhases, offered: readinessOffered, prompt: readinessPrompt };
if (typeof window !== "undefined") window.ReadinessCheck = ReadinessCheck;
if (typeof module !== "undefined" && module.exports) module.exports = ReadinessCheck;
