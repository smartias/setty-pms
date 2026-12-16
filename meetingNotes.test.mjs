// The meeting-notes edge function (the Notes tab's "Record meeting"): the pure
// rules in notesDraft.js, and source checks on the function around them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ITEM_TYPES, MEETING_KINDS, MAX_AUDIO_BYTES, MAX_TRANSCRIPT_CHARS, MAX_ITEMS, ITEM_TEXT_MAX, MINUTES_MAX,
  audioFileName, cleanPhrases, speechDefinition, transcriptFromSpeech, cleanDraftRequest,
  draftSystemPrompt, draftUserContent, parseDraft,
} from "./supabase/functions/meeting-notes/notesDraft.js";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("audioFileName accepts what MediaRecorder produces and nothing else", () => {
  assert.equal(audioFileName("audio/webm;codecs=opus"), "segment.webm");
  assert.equal(audioFileName("AUDIO/MP4"), "segment.m4a");
  assert.equal(audioFileName("audio/ogg; codecs=opus"), "segment.ogg");
  assert.equal(audioFileName("video/webm"), null);
  assert.equal(audioFileName("application/pdf"), null);
  assert.equal(audioFileName(""), null);
});

test("cleanPhrases trims, de-duplicates without case and caps the list", () => {
  assert.deepEqual(cleanPhrases(["  Dattner  Architects ", "dattner architects", "x", null, 7, "AHU-1"]), ["Dattner Architects", "AHU-1"]);
  assert.equal(cleanPhrases(Array.from({ length: 200 }, (_, i) => "name " + i)).length, 60);
  assert.deepEqual(cleanPhrases("not a list"), []);
});

test("speechDefinition asks for English with speakers told apart", () => {
  const d = speechDefinition({ phrases: ["Setty"] });
  assert.deepEqual(d.locales, ["en-US"]);
  assert.deepEqual(d.diarization, { enabled: true, maxSpeakers: 8 });
  assert.deepEqual(d.phraseList, { phrases: ["Setty"] });
  assert.equal("phraseList" in speechDefinition(), false);
  assert.equal(speechDefinition({ maxSpeakers: 500 }).diarization.maxSpeakers, 35);
});

test("transcriptFromSpeech joins one speaker's consecutive phrases", () => {
  const text = transcriptFromSpeech({
    combinedPhrases: [{ text: "ignored when speakers are known" }],
    phrases: [
      { speaker: 1, text: "The boiler moves to the roof." },
      { speaker: 1, text: "Structural needs the loads." },
      { speaker: 2, text: "By Friday." },
      { speaker: 1, text: " " },
    ],
  });
  assert.equal(text, "S1: The boiler moves to the roof. Structural needs the loads.\nS2: By Friday.");
});

test("transcriptFromSpeech falls back to the combined text, and to nothing", () => {
  assert.equal(transcriptFromSpeech({ combinedPhrases: [{ text: " Hello there. " }], phrases: [{ text: "Hello there." }] }), "Hello there.");
  assert.equal(transcriptFromSpeech({ phrases: [{ text: "Only this." }] }), "Only this.");
  assert.equal(transcriptFromSpeech({}), "");
  assert.equal(transcriptFromSpeech(null), "");
});

test("cleanDraftRequest refuses an empty or oversized transcript and a bad date", () => {
  assert.equal(cleanDraftRequest({ transcript: "  ", meetingDate: "2026-12-16" }).ok, false);
  assert.equal(cleanDraftRequest({ transcript: "x".repeat(MAX_TRANSCRIPT_CHARS + 1), meetingDate: "2026-12-16" }).ok, false);
  assert.equal(cleanDraftRequest({ transcript: "hello", meetingDate: "2026-02-30" }).ok, false);
  assert.equal(cleanDraftRequest({ transcript: "hello", meetingDate: "12/16/2026" }).ok, false);
  assert.equal(cleanDraftRequest(null).ok, false);
});

test("cleanDraftRequest tidies what it passes on", () => {
  const { ok, request } = cleanDraftRequest({
    transcript: " S1: hello ", meetingDate: "2026-12-16", meetingType: "banquet", title: "  OAC \n meeting  ",
    project: { number: " 24-118 ", name: "Library" }, recorder: "Pat Doe", team: ["Pat Doe", "pat doe"], staff: "nope",
  });
  assert.equal(ok, true);
  assert.equal(request.transcript, "S1: hello");
  assert.equal(request.meetingType, "client");
  assert.equal(request.title, "OAC meeting");
  assert.equal(request.projectNumber, "24-118");
  assert.deepEqual(request.team, ["Pat Doe"]);
  assert.deepEqual(request.staff, []);
});

test("the instructions forbid invention and carry nothing about one meeting", () => {
  const sys = draftSystemPrompt();
  assert.match(sys, /Never invent/);
  assert.match(sys, /Never write a speaker label/);
  assert.match(sys, /"kind": "meeting-notes-draft"/);
  for (const t of ITEM_TYPES) assert.ok(sys.includes(`"${t}"`), t);
  // Stable text: the same every call, so it can be cached.
  assert.equal(sys, draftSystemPrompt());
  assert.doesNotMatch(sys, /\d{4}-\d{2}-\d{2}/);
});

test("draftUserContent puts the facts first and the transcript last", () => {
  const { request } = cleanDraftRequest({ transcript: "S1: hello", meetingDate: "2026-12-16", meetingType: "site", project: { number: "24-118", name: "Library" }, recorder: "Pat Doe", team: ["Sam Roe"] });
  const text = draftUserContent(request);
  assert.match(text, /^Project: 24-118 Library\nMeeting date: 2026-12-16\nKind of meeting: a site visit/);
  assert.match(text, /Recorded by: Pat Doe \(Setty\)/);
  assert.match(text, /being listed does not mean they attended\): Sam Roe/);
  assert.ok(text.endsWith("Transcript:\nS1: hello"));
});

test("parseDraft reads a fenced answer and keeps only fileable items", () => {
  const raw = "```json\n" + JSON.stringify({
    schemaVersion: 1, kind: "meeting-notes-draft", title: " Coordination  meeting ", attendees: ["A (X)", "", 5],
    minutes: "Boiler\r\n- moves to the roof",
    items: [
      { type: "decision", text: "Boiler moves to the roof", owner: null, dueDate: null },
      { type: "action_item", text: "Send loads", owner: " Architect ", dueDate: "2026-12-18" },
      { type: "action_item", text: "Revise M-401", owner: "", dueDate: "next Friday" },
      { type: "risk", text: "not a type we file" },
      { type: "decision", text: "   " },
      null,
    ],
    unclear: ["A name near the end was garbled"],
  }) + "\n```";
  const d = parseDraft(raw);
  assert.equal(d.title, "Coordination meeting");
  assert.deepEqual(d.attendees, ["A (X)"]);
  assert.equal(d.minutes, "Boiler\n- moves to the roof");
  assert.deepEqual(d.items, [
    { type: "decision", text: "Boiler moves to the roof", owner: null, dueDate: null },
    { type: "action_item", text: "Send loads", owner: "Architect", dueDate: "2026-12-18" },
    { type: "action_item", text: "Revise M-401", owner: null, dueDate: null },
  ]);
  assert.equal(d.dropped, 3);
  assert.deepEqual(d.unclear, ["A name near the end was garbled"]);
});

test("parseDraft holds the draft to the filing limits", () => {
  const items = Array.from({ length: MAX_ITEMS + 5 }, (_, i) => ({ type: "decision", text: "d" + i + " " + "x".repeat(ITEM_TEXT_MAX + 50) }));
  const d = parseDraft(JSON.stringify({ kind: "meeting-notes-draft", title: "t".repeat(300), minutes: "m".repeat(MINUTES_MAX + 10), items }));
  assert.equal(d.items.length, MAX_ITEMS);
  assert.equal(d.dropped, 5);
  assert.ok(d.items.every((it) => it.text.length <= ITEM_TEXT_MAX));
  assert.equal(d.title.length, 120);
  assert.equal(d.minutes.length, MINUTES_MAX);
});

test("parseDraft says so in plain words when the answer is not a draft", () => {
  assert.throws(() => parseDraft("I could not do that."), /without any notes/);
  assert.throws(() => parseDraft("{ not json }"), /garbled/);
  assert.throws(() => parseDraft('{"kind":"something-else"}'), /unexpected form/);
});

test("the limits match the filing tool's", () => {
  const mm = read("./supabase/functions/pms-mcp/meetingMinutes.ts");
  const tool = read("./supabase/functions/pms-mcp/index.ts");
  assert.match(mm, new RegExp(`MINUTES_MAX_ITEMS = ${MAX_ITEMS}\\b`));
  assert.match(tool, new RegExp(`minutes: z\\.string\\(\\)\\.max\\(${MINUTES_MAX}\\)`));
  assert.match(mm, /MEETING_ITEM_TYPES = \["decision", "action_item", "open_question"\]/);
  assert.deepEqual(ITEM_TYPES, ["decision", "action_item", "open_question"]);
  assert.deepEqual(MEETING_KINDS, ["client", "internal", "site"]);
  assert.ok(MAX_AUDIO_BYTES <= 25 * 1024 * 1024);
});

test("the function checks its caller, keeps its keys apart and logs no content", () => {
  const fn = read("./supabase/functions/meeting-notes/index.ts");
  // Every POST is checked before anything else happens.
  assert.ok(fn.indexOf("callerMayRecord(req)") < fn.indexOf('type.startsWith("multipart/form-data")'));
  assert.match(fn, /p_cap: "projects\.edit"/);
  // Its own Anthropic secret: the connector reads ANTHROPIC_API_KEY and must not find this one.
  assert.match(fn, /Deno\.env\.get\("MEETING_NOTES_ANTHROPIC_API_KEY"\)/);
  assert.doesNotMatch(fn, /Deno\.env\.get\("ANTHROPIC_API_KEY"\)/);
  // The key and the audio only ever go to an Azure Speech address.
  assert.match(fn, /cognitiveservices\\\.azure\\\.com/);
  // Nothing said in a meeting reaches the logs.
  for (const line of fn.split("\n").filter((l) => /console\.(log|warn|error)/.test(l))) {
    assert.doesNotMatch(line, /\b(transcript|draft|text|answer|body|phrases)\b/i, line.trim());
  }
  // No storage client: the function cannot save anything.
  assert.doesNotMatch(fn, /supabase-js|createClient|rest\/v1\/(?!rpc\/pms_has_cap)/);
});

test("the function is declared for deploy with its own caller check", () => {
  const toml = read("./supabase/config.toml");
  assert.match(toml, /\[functions\.meeting-notes\]\nverify_jwt = false/);
});
