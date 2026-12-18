// meetingRecorder.js: the browser logic behind the Notes tab's "Record
// meeting", and checks that the page is wired to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
// A plain browser script: run it the way a page does and read the global.
const sandbox = { setTimeout, clearTimeout, Promise, Blob, Date };
vm.runInNewContext(read("./meetingRecorder.js"), sandbox);
const MR = sandbox.MeetingRecorder;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("pickMimeType takes the first format the browser records", () => {
  assert.equal(MR.pickMimeType(() => true), "audio/webm;codecs=opus");
  assert.equal(MR.pickMimeType((t) => t === "audio/mp4"), "audio/mp4");
  assert.equal(MR.pickMimeType(() => false), "");
  assert.equal(MR.pickMimeType(() => { throw new Error("no"); }), "");
});

test("support explains what is missing", () => {
  assert.equal(MR.support({ navigator: {} }).ok, false);
  assert.equal(MR.support({ navigator: { mediaDevices: { getUserMedia() {} } } }).ok, false);
  const Rec = function () {}; Rec.isTypeSupported = (t) => t === "audio/webm";
  assert.equal(MR.support({ navigator: { mediaDevices: { getUserMedia() {} } }, MediaRecorder: Rec }).ok, true);
});

test("every format the recorder can produce is one the function accepts", async () => {
  const { audioFileName } = await import("./supabase/functions/meeting-notes/notesDraft.js");
  const src = read("./meetingRecorder.js");
  const list = JSON.parse(/var MIME_TYPES = (\[[^\]]+\]);/.exec(src)[1]);
  assert.ok(list.length >= 3);
  for (const t of list) assert.ok(audioFileName(t), t);
});

test("formatElapsed and localIsoDate", () => {
  assert.equal(MR.formatElapsed(0), "0:00");
  assert.equal(MR.formatElapsed(65_000), "1:05");
  assert.equal(MR.formatElapsed(3_725_000), "1:02:05");
  // 11pm on the 16th in the local zone is still the 16th.
  assert.equal(MR.localIsoDate(new Date(2026, 11, 16, 23, 30)), "2026-12-16");
  assert.equal(MR.isIsoDate("2026-02-30"), false);
});

test("micErrorMessage tells a blocked microphone from a missing one", () => {
  assert.match(MR.micErrorMessage({ name: "NotAllowedError" }), /allow the microphone/);
  assert.match(MR.micErrorMessage({ name: "NotFoundError" }), /No microphone/);
  assert.match(MR.micErrorMessage({ name: "NotReadableError" }), /in use/);
});

test("joinPieces orders the pieces and marks each one", () => {
  assert.equal(
    MR.joinPieces([{ n: 2, text: "S1: second" }, { n: 1, text: " S1: first " }, { n: 3, text: "  " }]),
    "--- piece 1 ---\nS1: first\n\n--- piece 2 ---\nS1: second",
  );
  assert.equal(MR.joinPieces([]), "");
});

test("hintPhrases turns the project's people into spelling hints", () => {
  const hints = plain(MR.hintPhrases({
    name: "Branch Library", projectManager: "Roe, Sam",
    teamMembers: [{ name: "Pat Doe" }, { name: "pat doe" }, { name: "sam@example.com" }],
    contacts: [{ name: "Lee, Kim", company: "Acme Architects, LLC" }],
  }, [{ name: "Jo Poe" }]));
  assert.deepEqual(hints, ["Branch Library", "Sam Roe", "Pat Doe", "Kim Lee", "Acme Architects, LLC", "Jo Poe"]);
});

test("filingBody sends the tool's fields and marks the notes approved", () => {
  const form = MR.formFromDraft({
    title: "Coordination", attendees: ["A (X)", "B (Y)"], minutes: " Boiler moves. ",
    items: [
      { type: "action_item", text: " Send   loads ", owner: "Architect", dueDate: "2026-12-18" },
      { type: "decision", text: "Boiler moves to the roof", owner: null, dueDate: null },
      { type: "open_question", text: "", owner: "nobody", dueDate: null },
    ],
  }, { title: "", meetingDate: "2026-12-16", meetingType: "site" });
  assert.deepEqual(plain(MR.filingProblems(form, { projectNumber: "24-118" })), []);
  assert.deepEqual(plain(MR.filingBody(form, { projectNumber: " 24-118 " })), {
    projectNumber: "24-118", meetingDate: "2026-12-16", title: "Coordination", meetingType: "site",
    attendees: ["A (X)", "B (Y)"], minutes: "Boiler moves.",
    items: [
      { type: "action_item", text: "Send loads", owner: "Architect", dueDate: "2026-12-18" },
      { type: "decision", text: "Boiler moves to the roof" },
    ],
    confirmed: true,
  });
});

test("the title the person typed before recording wins over the draft's", () => {
  assert.equal(MR.formFromDraft({ title: "From the draft" }, { title: "Mine", meetingDate: "2026-12-16" }).title, "Mine");
});

test("filingProblems names what stops a filing", () => {
  const ok = { title: "OAC meeting", meetingDate: "2026-12-16", minutes: "x", items: [] };
  assert.deepEqual(plain(MR.filingProblems(ok, { projectNumber: "24-118" })), []);
  assert.match(MR.filingProblems(ok, { projectNumber: " " })[0], /no project number/);
  assert.match(MR.filingProblems({ ...ok, title: "a" }, { projectNumber: "1" })[0], /title/);
  assert.match(MR.filingProblems({ ...ok, meetingDate: "" }, { projectNumber: "1" })[0], /date/);
  assert.match(MR.filingProblems({ ...ok, minutes: "", items: [{ text: " " }] }, { projectNumber: "1" })[0], /nothing to file/);
  assert.match(MR.filingProblems({ ...ok, items: [{ text: "y".repeat(1001) }] }, { projectNumber: "1" })[0], /too long/);
  const many = Array.from({ length: 61 }, (_, i) => ({ text: "item " + i }));
  assert.match(MR.filingProblems({ ...ok, items: many }, { projectNumber: "1" })[0], /61 items/);
});

test("filingSummary reports what the tool said happened, including what is held", () => {
  const lines = plain(MR.filingSummary({
    filed: true, project: "24-118",
    counts: { decisions: 1, actionItems: 2, openQuestions: 0, trackedActionItems: 1, followupsCreated: 1, heldForReview: 1 },
    heldForReview: "Held as suggested: your role does not have the meeting_items.review permission, so someone who does must confirm them.",
    reviewWhere: "Intelligence console, Meeting Items tab.",
  }));
  assert.equal(lines[0], "Filed to project 24-118: 1 decision, 2 action items.");
  assert.ok(lines.some((l) => /1 Setty action item is now tracked/.test(l)));
  assert.ok(lines.some((l) => /1 follow-up was added/.test(l)));
  assert.ok(lines.some((l) => /Held as suggested/.test(l) && /Meeting Items tab/.test(l)));
  assert.match(MR.filingSummary({ alreadyFiled: true })[0], /already filed/);
});

test("withRetry retries a failure and a dropped connection, and stops when told not to", async () => {
  const noWait = () => Promise.resolve();
  let calls = 0;
  const flaky = await MR.withRetry(() => { calls++; if (calls === 1) throw new Error("offline"); return calls < 3 ? { ok: false, retry: true } : { ok: true, text: "hi" }; }, { wait: noWait });
  assert.deepEqual([flaky.ok, calls], [true, 3]);
  calls = 0;
  const refused = await MR.withRetry(() => { calls++; return { ok: false, retry: false, error: "bad key" }; }, { wait: noWait });
  assert.deepEqual([refused.error, calls], ["bad key", 1]);
  calls = 0;
  const dead = await MR.withRetry(() => { calls++; throw new Error("offline"); }, { wait: noWait, tries: 2 });
  assert.deepEqual([dead.ok, dead.network, calls], [false, true, 2]);
});

// A stand-in for the browser's MediaRecorder: hands over one chunk on stop.
function fakeRecorderClass(log) {
  return class FakeRecorder {
    static isTypeSupported(t) { return t === "audio/webm"; }
    constructor(stream, opts) { this.opts = opts; this.state = "inactive"; this.mimeType = opts.mimeType; this.id = log.length; log.push({ id: this.id, opts, events: [] }); }
    start() { this.state = "recording"; log[this.id].events.push("start"); }
    stop() {
      this.state = "inactive"; log[this.id].events.push("stop");
      queueMicrotask(() => { this.ondataavailable({ data: new Blob(["x".repeat(this.bytes ?? 2000)]) }); this.onstop(); });
    }
  };
}

test("the segmenter cuts the recording into whole pieces, starting the next before ending the last", async () => {
  const log = [], pieces = [], order = [];
  let fire = null;
  const Rec = fakeRecorderClass(log);
  const start = Rec.prototype.start, stop = Rec.prototype.stop;
  Rec.prototype.start = function () { order.push("start" + this.id); start.call(this); };
  Rec.prototype.stop = function () { order.push("stop" + this.id); stop.call(this); };
  const seg = MR.createSegmenter({
    MediaRecorder: Rec, stream: {}, segmentMs: 1000, onPiece: (p) => pieces.push(p),
    setTimeout: (f) => { fire = f; return 1; }, clearTimeout: () => { fire = null; },
  });
  assert.equal(seg.mimeType, "audio/webm");
  seg.start();
  assert.equal(seg.isRecording(), true);
  fire();                                   // four minutes pass
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(order, ["start0", "start1", "stop0"]);
  assert.deepEqual(pieces.map((p) => p.n), [1]);
  await seg.stop();                         // resolves only after the last piece is handed over
  assert.deepEqual(pieces.map((p) => p.n), [1, 2]);
  assert.equal(pieces[1].type, "audio/webm");
  assert.equal(seg.isRecording(), false);
  assert.equal(fire, null);
  assert.equal(log[0].opts.audioBitsPerSecond, 32000);
});

test("pause ends the piece, resume starts a new one, and an empty piece is not sent", async () => {
  const log = [], pieces = [];
  const Rec = fakeRecorderClass(log);
  const seg = MR.createSegmenter({ MediaRecorder: Rec, stream: {}, onPiece: (p) => pieces.push(p), setTimeout: () => 1, clearTimeout: () => {} });
  seg.start(); seg.pause();
  assert.equal(seg.isRecording(), false);
  await new Promise((r) => setTimeout(r, 0));
  seg.start();
  Rec.prototype.bytes = 10;                 // the last recorder produces next to nothing
  await seg.stop();
  assert.deepEqual(pieces.map((p) => p.n), [1]);
  assert.equal(seg.pieceCount(), 2);
});

test("a recorder that cannot start is reported, not thrown", () => {
  const errors = [];
  const Rec = class { static isTypeSupported() { return true; } constructor() { throw new Error("NotSupportedError"); } };
  const seg = MR.createSegmenter({ MediaRecorder: Rec, stream: {}, onError: (e) => errors.push(e.message), setTimeout: () => 1, clearTimeout: () => {} });
  seg.start();
  assert.equal(seg.isRecording(), false);
  assert.deepEqual(errors, ["NotSupportedError"]);
});

test("the PMS page loads the module and files through the connector", () => {
  const html = read("./SettyPMS.html");
  assert.equal((html.match(/<script src="meetingRecorder\.js"><\/script>/g) || []).length, 1);
  assert.match(html, /<MeetingRecorderPanel project=\{project\} \/>/);
  const at = html.indexOf("function MeetingRecorderPanel(");
  const panel = html.slice(at, html.indexOf("// ─── ONENOTE PAGE IMPORT", at));
  assert.ok(at > 0 && panel.length > 1000);
  assert.match(panel, /\/functions\/v1\/meeting-notes/);
  assert.match(panel, /\/functions\/v1\/pms-mcp\/meeting\/file/);
  // The audio and the transcript stay in memory: no browser storage, no project save.
  assert.doesNotMatch(panel, /localStorage|sessionStorage|indexedDB|onChange\(/);
  // The person is told to tell the room before recording starts.
  assert.match(panel, /Tell everyone in the meeting/);
  // CLAUDE.md rule 3: no object-rest in parameters.
  assert.doesNotMatch(panel, /\(\{[^)]*\.\.\.[^)]*\}\)\s*=>|function \w+\(\{[^)]*\.\.\./);
});
