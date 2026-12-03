// Reviewer comments → lessons: candidates, coverage, paraphrase and scope.
//
//   node --test supabase/functions/pms-mcp/commentLessons.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  commentLessonCandidates, coveredCommentIds, verbatimRun, commentLessonScopeError,
  COMMENT_LINK_TYPE, FIRM_WIDE_MIN_PROJECTS,
} from "./commentLessons.ts";

const PROJECTS = [
  { projectNumber: "SAPX266013.00", owner: "School Construction Authority - New York City", name: "PS 9" },
  { projectNumber: "SAPX196006.00", owner: "DASNY", name: "Tabler" },
  { projectNumber: "SAPX246004.00", owner: "DASNY", name: "CSI" },
];
const ROWS = [
  { id: 1, project: "SAPX266013.00", source: "owner", discipline: "Plumbing", title: "SCA SD P-7: provide floor drain in the RPZ closet (DR 6.1.6)", status: "open" },
  { id: 2, project: "SAPX266013.00", source: "owner", discipline: "Plumbing", title: "SCA SD P-12: confirm frost-proof roof hydrant", evidence: "Design team response: frost-proof hydrant scheduled.", status: "closed", status_note: "Auto-backcheck: P-601 lists RH-1 frost-proof." },
  { id: 3, project: "SAPX196006.00", source: "agency", discipline: "Fire Alarm", title: "Provide FA riser note numbering in sequence", status: "open" },
  { id: 4, project: "SAPX246004.00", source: "drchecks", discipline: "Fire Alarm", title: "DrChecks 431058: FA riser notes jump from #12 to #15", status: "closed" },
  { id: 5, project: "SAPX266013.00", source: "owner", discipline: "Mechanical", title: "For reference: CM 52 (A212): ceiling heights", sheets: ["A212 30% DD (Arch)"], status: "open" },
  // Never candidates: dismissed, internal, a project the caller cannot see.
  { id: 6, project: "SAPX266013.00", source: "owner", discipline: "Plumbing", title: "spelling", status: "dismissed" },
  { id: 7, project: "SAPX266013.00", source: "qa", discipline: "Plumbing", title: "internal finding", status: "open" },
  { id: 8, project: "SAPX999999.00", source: "owner", discipline: "Plumbing", title: "hidden project", status: "open" },
  { id: 9, project: "SAPX266013.00", source: "owner", discipline: null, title: "SCA SD G-1: submit a narrative with the SD set", status: "open" },
];
const LESSONS = [
  { status: "approved", agency: "SCA", linked_records: [{ type: COMMENT_LINK_TYPE, finding_id: 2, project: "SAPX266013.00" }] },
  { status: "rejected", agency: "SCA", linked_records: [{ type: COMMENT_LINK_TYPE, finding_id: 1, project: "SAPX266013.00" }] },
  { status: "approved", agency: "DASNY", linked_records: [{ type: "rfi", rfi_id: "RFI-1", project: "SAPX196006.00" }] },
];

test("covered means a live or queued lesson links the comment; rejected and archived lessons cover nothing", () => {
  const c = coveredCommentIds(LESSONS);
  assert.deepEqual([...c], ["2"]);
  assert.equal(coveredCommentIds([{ status: "suggested", linked_records: [{ type: "QA_COMMENT", finding_id: 7 }] }]).has("7"), true);
  assert.equal(coveredCommentIds([{ status: "approved", linked_records: "not a list" }]).size, 0);
});

test("a lesson promoted to Agency Preferences keeps covering its comments; other archived lessons do not", () => {
  const link = (id) => [{ type: COMMENT_LINK_TYPE, finding_id: id, project: "SAPX266013.00" }];
  const c = coveredCommentIds([
    { status: "archived", agency: "SCA", review_note: "Promoted to Agency Preferences (SCA)", linked_records: link(1) },
    { status: "archived", agency: "SCA", review_note: "Superseded by a newer lesson", linked_records: link(3) },
    { status: "archived", agency: "SCA", review_note: null, linked_records: link(4) },
  ]);
  assert.deepEqual([...c], ["1"]);
  const out = commentLessonCandidates(ROWS, [...LESSONS, { status: "archived", agency: "SCA", review_note: "Promoted to Agency Preferences (SCA)", linked_records: link(1) }], PROJECTS);
  assert.equal(out.alreadyInALesson, 2, "id 2 by an approved lesson, id 1 by a promoted one");
});

test("the candidate reader asks for archived lessons and their review note", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.ok(src.includes('pms_lessons?select=status,agency,linked_records,review_note&" + COVERING_LESSON_STATUSES'));
});

test("candidates: external, not dismissed, visible, uncovered, not addressed to another party", () => {
  const out = commentLessonCandidates(ROWS, LESSONS, PROJECTS);
  assert.equal(out.external, 6, "ids 1,2,3,4,5,9");
  assert.equal(out.alreadyInALesson, 1);
  assert.equal(out.aimedAtOthers, 1);
  assert.equal(out.withoutALesson, 4);
  const ids = out.groups.flatMap((g) => g.items.map((i) => i.commentId)).sort((a, b) => a - b);
  assert.deepEqual(ids, [1, 3, 4, 9]);
});

test("grouped by owner and discipline; an ask seen on several projects first and marked firm-wide eligible", () => {
  const out = commentLessonCandidates(ROWS, LESSONS, PROJECTS);
  const [first, ...rest] = out.groups;
  assert.equal(first.owner, "DASNY");
  assert.equal(first.discipline, "Fire Alarm");
  assert.equal(first.projects, FIRM_WIDE_MIN_PROJECTS);
  assert.equal(first.firmWideEligible, true);
  for (const g of rest) assert.equal(g.firmWideEligible, undefined);
  assert.ok(rest.some((g) => g.discipline === "Unassigned"), "a comment with no discipline still groups");
  assert.deepEqual(out.agencyNamesInUse, ["DASNY", "SCA"]);
});

test("each item carries the design team's answer and the back-check note when there is one", () => {
  const out = commentLessonCandidates(ROWS, [], PROJECTS);
  const item2 = out.groups.flatMap((g) => g.items).find((i) => i.commentId === 2);
  assert.equal(item2.settyResponse, "Design team response: frost-proof hydrant scheduled.");
  assert.equal(item2.outcome, "Auto-backcheck: P-601 lists RH-1 frost-proof.");
  const item1 = out.groups.flatMap((g) => g.items).find((i) => i.commentId === 1);
  assert.equal("settyResponse" in item1, false);
});

test("limits: groups and items per group are capped and say what was left out", () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, project: "SAPX266013.00", source: "owner", discipline: "Electrical", title: "E-" + i, status: "open" }));
  const out = commentLessonCandidates([...ROWS, ...many], [], PROJECTS, { groupLimit: 1, itemsPerGroup: 5 });
  assert.equal(out.groups.length, 1);
  assert.ok(out.groupsTotal > 1);
  const elec = commentLessonCandidates(many, [], PROJECTS, { itemsPerGroup: 5 }).groups[0];
  assert.equal(elec.items.length, 5);
  assert.equal(elec.moreNotShown, 15);
});

test("paraphrase: a run of 8 or more words copied from the comment is quoting", () => {
  const comment = "Provide floor drain in the RPZ closet per SCA design requirements section 6.1.6";
  assert.equal(verbatimRun("SCA reviewers ask for a floor drain wherever an RPZ backflow preventer sits in a closet; show it at SD.", [comment]), null);
  assert.equal(verbatimRun("On SCA jobs, provide floor drain in the RPZ closet per SCA design requirements.", [comment]),
    "provide floor drain in the rpz closet per sca design requirements");
  assert.equal(verbatimRun("anything", [null, undefined, ""]), null);
  // Case and punctuation do not hide a copy.
  assert.ok(verbatimRun("PROVIDE FLOOR-DRAIN, in the RPZ closet: per SCA design!", [comment]));
});

test("paraphrase: a section number counts as one word, so citing the same code section is not quoting", () => {
  // The two false refusals from the first SCA batch (PS 9 comments 1013 and 1019).
  const c1013 = "CM 82 (F104): remove sprinkler heads in electrical closets, MDF and IDF per BC 903.2 exception and DR 6.3.1A; coordinate 2-hr rating with A020 series";
  assert.equal(verbatimRun("Omit sprinklers in electrical rooms, MDF and IDF where the BC 903.2 exception and DR 6.3.1A allow.", [c1013]), null);
  const c1019 = "CM 85 (P101): confirm two milk sinks in cafeteria; one per servery line (DR 1.3.5.1 F)";
  assert.equal(verbatimRun("Provide one milk sink per servery line (DR 1.3.5.1 F) in SCA cafeterias.", [c1019]), null);
  // A real copy that contains a section number is still caught, and the number counts once.
  assert.equal(verbatimRun("Remove sprinkler heads in electrical closets, MDF and IDF per BC 903.2.", [c1013]),
    "remove sprinkler heads in electrical closets mdf and idf per bc 9032");
  // A sentence-ending period is not a section number.
  assert.ok(verbatimRun("Provide floor drain in the RPZ closet per SCA design requirements. Section 6.1.6 applies.",
    ["Provide floor drain in the RPZ closet per SCA design requirements section 6.1.6"]));
});

test("scope: one comment is enough for a client lesson; firm-wide needs two projects", () => {
  assert.equal(commentLessonScopeError({ agency: "SCA", commentProjects: ["SAPX266013.00"] }), null);
  assert.equal(commentLessonScopeError({ projectNumber: "SAPX266013.00", commentProjects: ["SAPX266013.00"] }), null);
  assert.equal(commentLessonScopeError({ commentProjects: ["SAPX196006.00", "sapx246004.00 "] }), null);
  const e = commentLessonScopeError({ commentProjects: ["SAPX266013.00", "SAPX266013.00"] });
  assert.match(e, /at least 2 projects; these come from 1/);
  assert.match(e, /Name the agency/);
});

test("the connector registers the tool read-only and save_knowledge enforces the rules", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const tool = src.slice(src.indexOf('mcp.tool("list_comment_lesson_candidates"'), src.indexOf('mcp.tool("save_knowledge"'));
  assert.ok(tool.length > 100, "registered before save_knowledge");
  assert.ok(!/sbInsert|sbPatch|sbUpsert|sbDelete|updateProjectRecord|graphFetch/.test(tool), "it writes nothing");
  assert.match(tool, /await getProjects\(\)/, "visible projects only");
  const save = src.slice(src.indexOf('mcp.tool("save_knowledge"'));
  assert.match(save, /linkedComments: z\.array\(z\.number\(\)\.int\(\)\.positive\(\)\)\.max\(60\)/);
  assert.match(save, /verbatimRun\(summary/);
  assert.match(save, /commentLessonScopeError\(/);
  assert.match(save, /projectVisible\(caps, r\.project\)/);
  assert.match(save, /!commentLinks\.length \? "approved" : "suggested"/, "a lesson from comments always queues");
  assert.match(readFileSync(new URL("../../../SettyAdmin.html", import.meta.url), "utf8"), /list_comment_lesson_candidates/);
  assert.match(readFileSync(new URL("./README.md", import.meta.url), "utf8"), /list_comment_lesson_candidates/);
  assert.match(readFileSync(new URL("../../../.claude/skills/review-comment-responses/SKILL.md", import.meta.url), "utf8"), /list_comment_lesson_candidates/);
});
