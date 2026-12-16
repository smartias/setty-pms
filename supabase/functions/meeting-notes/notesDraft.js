// notesDraft.js: the pure rules behind the meeting-notes function (the PMS
// Notes tab's "Record meeting"). No Deno or network here, so
// meetingNotes.test.mjs (repo root) drives it directly.
//
// Three jobs:
//   1. turn one Azure fast-transcription answer into transcript lines;
//   2. build the instructions and the request text for the draft;
//   3. read the model's answer back into a draft the PMS can show and file.
//
// The draft's items use the same three types and the same field names as
// file_meeting_minutes (pms-mcp/meetingMinutes.ts), because the PMS sends an
// approved draft straight to that filing path.

export const ITEM_TYPES = ["decision", "action_item", "open_question"];
export const MEETING_KINDS = ["client", "internal", "site"];

// What one request may carry. A four-minute piece of speech at the recorder's
// bitrate is about 1 MB; the ceiling is far above that and far below anything
// worth abusing the key with.
export const MAX_AUDIO_BYTES = 12 * 1024 * 1024;
// About six hours of talk. Longer than any meeting; short enough to refuse a
// pasted book.
export const MAX_TRANSCRIPT_CHARS = 600_000;
export const MAX_ITEMS = 60;          // file_meeting_minutes' own limit
export const ITEM_TEXT_MAX = 1000;    // and its per-item limit
export const MINUTES_MAX = 40_000;    // and its minutes limit
export const MAX_PHRASES = 60;

// Audio the browsers' MediaRecorder produces, and the file name Azure sees.
// Azure reads the container from the bytes; the name only has to be plausible.
const AUDIO_EXT = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/mpeg": "mp3", "audio/wav": "wav" };
export function audioFileName(contentType) {
  const base = String(contentType || "").split(";")[0].trim().toLowerCase();
  return AUDIO_EXT[base] ? `segment.${AUDIO_EXT[base]}` : null;
}

// Names and terms that help recognition (the project's name, the people on
// its team). Short, de-duplicated, capped.
export function cleanPhrases(input) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(input) ? input : []) {
    const s = String(raw ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    const key = s.toLowerCase();
    if (s.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length >= MAX_PHRASES) break;
  }
  return out;
}

/**
 * The `definition` part of the Azure request.
 * @param {{ phrases?: string[], maxSpeakers?: number }} [opts]
 */
export function speechDefinition({ phrases = [], maxSpeakers = 8 } = {}) {
  const def = {
    locales: ["en-US"],
    diarization: { enabled: true, maxSpeakers: Math.max(2, Math.min(Number(maxSpeakers) || 8, 35)) },
  };
  const list = cleanPhrases(phrases);
  if (list.length) def.phraseList = { phrases: list };
  return def;
}

/**
 * One Azure answer as transcript text. With speaker labels the consecutive
 * phrases of one speaker are joined: "S1: ... \n S2: ...". Speaker numbers are
 * Azure's, and they restart with every piece of audio, which is why the draft
 * instructions say not to trust them across pieces.
 */
export function transcriptFromSpeech(answer) {
  const phrases = Array.isArray(answer?.phrases) ? answer.phrases : [];
  const labelled = phrases.filter((p) => typeof p?.text === "string" && p.text.trim());
  if (labelled.length && labelled.some((p) => Number.isFinite(p.speaker))) {
    const lines = [];
    let last = null;
    for (const p of labelled) {
      const who = Number.isFinite(p.speaker) ? `S${p.speaker}` : "S?";
      const text = p.text.trim();
      if (who === last) lines[lines.length - 1] += " " + text;
      else { lines.push(`${who}: ${text}`); last = who; }
    }
    return lines.join("\n");
  }
  const combined = Array.isArray(answer?.combinedPhrases) ? answer.combinedPhrases : [];
  const whole = combined.map((c) => String(c?.text ?? "").trim()).filter(Boolean).join("\n");
  return whole || labelled.map((p) => p.text.trim()).join(" ");
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(s) {
  if (typeof s !== "string" || !ISO_DATE.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Check a draft request. Returns { ok, problems, request } with tidy values. */
export function cleanDraftRequest(body) {
  const problems = [];
  const transcript = typeof body?.transcript === "string" ? body.transcript.trim() : "";
  if (!transcript) problems.push("The transcript is empty: nothing was heard.");
  if (transcript.length > MAX_TRANSCRIPT_CHARS) problems.push(`The transcript is ${transcript.length} characters; the limit is ${MAX_TRANSCRIPT_CHARS}.`);
  const meetingDate = String(body?.meetingDate ?? "");
  if (!isIsoDate(meetingDate)) problems.push("meetingDate must be a real date written YYYY-MM-DD.");
  const meetingType = MEETING_KINDS.includes(body?.meetingType) ? body.meetingType : "client";
  const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  return {
    ok: problems.length === 0,
    problems,
    request: {
      transcript, meetingDate, meetingType,
      title: line(body?.title, 120),
      projectNumber: line(body?.project?.number, 40),
      projectName: line(body?.project?.name, 200),
      recorder: line(body?.recorder, 120),
      staff: cleanPhrases(body?.staff),
      team: cleanPhrases(body?.team),
    },
  };
}

// The instructions. Stable text only (nothing per meeting), so it can be cached.
export function draftSystemPrompt() {
  return `You write meeting notes for Setty & Associates, an MEP/FP consulting engineering firm. A person recorded a meeting on one of their projects; you are given the machine transcript and must write the notes that person will read, correct and file. You are not shown to anyone else.

The transcript is imperfect. It came from speech recognition of a room or a call: words are misheard (especially names, firms, equipment tags, drawing and specification numbers), people talk over each other, and it arrives in pieces of a few minutes. Lines may start with a speaker label such as "S1:". Those labels only tell voices apart inside one piece; the numbering restarts at every "--- piece N ---" marker, so S1 in one piece is not S1 in the next. Never write a speaker label in the notes. Name a person only when the conversation itself makes clear who is speaking or who is meant.

What to write:
- title: what the meeting was, in a few words ("Design coordination meeting with the architect", "OAC meeting", "Site walk, mechanical rooms"). If the person gave a title, keep it.
- attendees: only people or firms the transcript shows were present, as "Name (Firm)" when the firm is clear. Do not pad the list.
- minutes: a summary of the discussion grouped by topic, as plain text. One short heading line per topic, then a few short sentences or "- " bullet lines under it. Say what was discussed and where it ended up. Leave out small talk, scheduling chatter and repetition. No Markdown symbols other than the "- " bullets. Do not repeat the items below here.
- items: every decision, action item and open question.
  - "decision": something the meeting settled.
  - "action_item": something a specific party must do.
  - "open_question": something left unresolved that needs an answer.
  Each item's text must stand alone: someone who was not there should understand it without the rest of the notes.

Rules that matter more than completeness:
- Never invent. An owner, a date, a number or a decision that was not said is left out. An action item with no clear owner gets owner null; do not guess from who was talking.
- dueDate only when a date was actually stated or agreed. Turn "Friday" or "end of next week" into a calendar date using the meeting date you are given, and only when the day is unambiguous. Otherwise null.
- owner is a person's name as said, or the responsible firm or party ("Architect", "Owner", "Contractor", "Setty"). When the person who recorded the meeting took the item on themselves, use their name.
- When a name or a number sounds misheard and you cannot tell what was meant, say so in "unclear" instead of writing a guess into an item.
- unclear: a short list of things the person should check against their own memory: garbled names, numbers you were not sure of, a stretch where the audio made no sense. Empty when there is nothing.
- If the transcript holds no real meeting content (silence, a test, unrelated talk), return an empty items list, minutes that say so in one sentence, and explain in "unclear".

Respond with ONLY this JSON object, no commentary and no code fences:
{
  "schemaVersion": 1,
  "kind": "meeting-notes-draft",
  "title": "",
  "attendees": ["Name (Firm)"],
  "minutes": "plain text",
  "items": [
    { "type": "decision" | "action_item" | "open_question", "text": "", "owner": "name or party" | null, "dueDate": "YYYY-MM-DD" | null }
  ],
  "unclear": [""]
}`;
}

const KIND_WORDS = {
  client: "a meeting with outside parties (client, architect, owner or contractor)",
  internal: "an internal Setty meeting",
  site: "a site visit",
};

// The per-meeting text: facts first, the transcript last.
export function draftUserContent(r) {
  const facts = [
    `Project: ${[r.projectNumber, r.projectName].filter(Boolean).join(" ") || "(not given)"}`,
    `Meeting date: ${r.meetingDate}`,
    `Kind of meeting: ${KIND_WORDS[r.meetingType] || KIND_WORDS.client}`,
  ];
  if (r.title) facts.push(`Title the person gave: ${r.title}`);
  if (r.recorder) facts.push(`Recorded by: ${r.recorder} (Setty)`);
  if (r.team?.length) facts.push(`People on this project's team (spelling reference; being listed does not mean they attended): ${r.team.join(", ")}`);
  if (r.staff?.length) facts.push(`Setty staff names (spelling reference only): ${r.staff.join(", ")}`);
  return `${facts.join("\n")}\n\nTranscript:\n${r.transcript}`;
}

/**
 * Read the model's answer. Tolerant of a fenced block around the JSON; strict
 * about what comes out: only the three item types, real dates, text within the
 * filing limits. Anything dropped is reported in `dropped` so the person is
 * told rather than quietly shown less.
 */
export function parseDraft(raw) {
  const stripped = String(raw ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = stripped.indexOf("{");
  const end = stripped.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("The draft came back without any notes in it.");
  let d;
  try { d = JSON.parse(stripped.slice(start, end + 1)); }
  catch { throw new Error("The draft came back garbled and could not be read."); }
  if (d?.kind !== "meeting-notes-draft") throw new Error("The draft came back in an unexpected form.");
  const line = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
  const strings = (v, max, cap) => (Array.isArray(v) ? v : [])
    .filter((x) => typeof x === "string" && x.trim()).map((x) => line(x, max)).slice(0, cap);
  let dropped = 0;
  const items = [];
  for (const it of Array.isArray(d.items) ? d.items : []) {
    const text = line(it?.text, ITEM_TEXT_MAX);
    if (!it || !ITEM_TYPES.includes(it.type) || !text) { dropped++; continue; }
    if (items.length >= MAX_ITEMS) { dropped++; continue; }
    items.push({
      type: it.type,
      text,
      owner: line(it.owner, 120) || null,
      dueDate: isIsoDate(it.dueDate) ? it.dueDate : null,
    });
  }
  return {
    title: line(d.title, 120),
    attendees: strings(d.attendees, 120, 60),
    minutes: String(d.minutes ?? "").replace(/\r\n/g, "\n").trim().slice(0, MINUTES_MAX),
    items,
    unclear: strings(d.unclear, 300, 20),
    dropped,
  };
}
