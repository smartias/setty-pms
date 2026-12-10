// Tests for inlineReplies.ts: sentences typed into the quoted copy of an
// earlier email, found by comparing with the filed original.
//
//   node --test supabase/functions/pms-mcp/inlineReplies.test.mjs
//
// The fixtures copy the STRUCTURE of the real case that prompted this (a reply
// announced as "responses in red below" on 2026-12-08 whose stored HTML had no
// colour, so the answers read as the quoted sender's), with invented wording.
// Text is laid out the way the Outlook pane's stripHtmlToText leaves it.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  quotedHeaders, quotedSections, ownText, parseSentDate, insertedSentences,
  pickOriginal, findInlineReplies,
} from "./inlineReplies.ts";

const ORIGINAL = [
  "Pat,",
  " ",
  "Do we really need a separate pump room? There is no space left in the basement.",
  " ",
  "The owner wants the chiller relocated to the roof. This applies to CH-1 only.",
  " ",
  "Thanks,",
  " ",
  "Alex Rivera Sr. Project Manager • example.com • t +1 212 555 0100",
  " ",
  "From: Pat Lee <pat.lee@setty.com>",
  "Sent: Monday, November 23, 2026 12:47 PM",
  "To: Alex Rivera <alex.rivera@example.com>",
  "Subject: Re: Kickoff - Follow Up Questions",
  "",
  "Hi Alex, two more questions for mechanical.",
].join("\n");

// The reply: own text, then the original quoted with two answers typed into it,
// plus a banner the receiving mail system added.
const REPLY = [
  "Hi Alex,",
  "",
  "Responses are in red below.",
  "",
  "Sam Ortiz, PE | Senior Mechanical Engineer",
  "sam.ortiz@setty.com",
  "",
  "From: Alex Rivera <alex.rivera@example.com>",
  "Sent: Thursday, December 3, 2026 6:09 PM",
  "To: Pat Lee <pat.lee@setty.com>",
  "Cc: Sam Ortiz <sam.ortiz@setty.com>",
  "Subject: RE: Kickoff - Follow Up Questions",
  "",
  "EXTERNAL: This email originated from outside the organization. Do not click links or open attachments unless you recognise the sender.",
  "Pat,",
  " ",
  "Do we really need a separate pump room? There is no space left in the basement. A separate room is not required; the pumps can sit in the mechanical space with clearances.",
  " ",
  "The owner wants the chiller relocated to the roof. This applies to CH-1 only. Our preference is a 150-ton unit since the load is close to the existing capacity.",
  " ",
  "Thanks,",
  " ",
  "Alex Rivera Sr. Project Manager • example.com • t +1 212 555 0100",
  " ",
  "From: Pat Lee < pat.lee@setty.com >",
  "Sent: Monday, November 23, 2026 12:47 PM",
  "To: Alex Rivera < alex.rivera@example.com >",
  "Subject: Re: Kickoff - Follow Up Questions",
  "",
  "Hi Alex, two more questions for mechanical.",
].join("\n");

const ORIGINAL_ROW = {
  record_id: "orig", from_name: "Alex Rivera", from_address: "alex.rivera@example.com",
  email_date: "2026-12-03T23:09:15Z", subject: "RE: Kickoff - Follow Up Questions", body: ORIGINAL,
};

test("reads Outlook's quoted headers, with and without padded addresses", () => {
  const h = quotedHeaders(REPLY);
  assert.equal(h.length, 2);
  assert.deepEqual([h[0].fromName, h[0].fromAddress, h[0].subject],
    ["Alex Rivera", "alex.rivera@example.com", "RE: Kickoff - Follow Up Questions"]);
  assert.equal(h[1].fromAddress, "pat.lee@setty.com");
  assert.equal(h[0].sent.getFullYear(), 2026);
  assert.equal(h[0].sent.getMonth(), 11);
  assert.equal(h[0].sent.getDate(), 3);
});

test("a From line with no address still counts (Outlook drops it for some senders)", () => {
  const h = quotedHeaders("Hi\n\nFrom: Alex Rivera\nSent: Thursday, November 19, 2026 3:17 PM\nTo: Pat\nSubject: RE: x\n\nbody");
  assert.equal(h.length, 1);
  assert.equal(h[0].fromName, "Alex Rivera");
  assert.equal(h[0].fromAddress, "");
});

test("parseSentDate reads the weekday form and refuses nonsense", () => {
  assert.equal(parseSentDate("Thursday, December 3, 2026 6:09 PM").getDate(), 3);
  assert.equal(parseSentDate("not a date"), null);
  assert.equal(parseSentDate(""), null);
});

test("ownText stops at the first quoted header", () => {
  assert.match(ownText(ORIGINAL), /This applies to CH-1 only\./);
  assert.doesNotMatch(ownText(ORIGINAL), /two more questions/);
});

test("finds exactly the sentences typed into the quote, and nothing the original said", () => {
  const sec = quotedSections(REPLY)[0];
  assert.deepEqual(insertedSentences(sec.text, ownText(ORIGINAL)), [
    "A separate room is not required; the pumps can sit in the mechanical space with clearances.",
    "Our preference is a 150-ton unit since the load is close to the existing capacity.",
  ]);
});

test("mail-system banners, signatures and short sign-offs are never reported", () => {
  const sec = quotedSections(REPLY)[0];
  const got = insertedSentences(sec.text, "nothing in common at all");
  assert.ok(!got.some((s) => /originated from outside|example\.com|^Thanks/i.test(s)), got.join(" | "));
});

test("rewrapped or re-punctuated original text is not mistaken for a reply", () => {
  const quoted = "The owner wants the chiller\nrelocated to the roof.  This applies to CH-1 only!";
  assert.deepEqual(insertedSentences(quoted, ownText(ORIGINAL)), []);
});

test("pickOriginal matches sender, subject and a Sent time with no time zone", () => {
  const h = quotedHeaders(REPLY)[0];
  assert.equal(pickOriginal(h, [ORIGINAL_ROW])?.record_id, "orig");
  // another sender, or a different thread, or days away: no match
  assert.equal(pickOriginal(h, [{ ...ORIGINAL_ROW, from_address: "someone@example.com" }]), null);
  assert.equal(pickOriginal(h, [{ ...ORIGINAL_ROW, subject: "Budget review" }]), null);
  assert.equal(pickOriginal(h, [{ ...ORIGINAL_ROW, email_date: "2026-12-07T23:09:15Z" }]), null);
  // the nearest in time wins
  const near = { ...ORIGINAL_ROW, record_id: "near", email_date: "2026-12-03T18:10:00Z" };
  assert.equal(pickOriginal(h, [ORIGINAL_ROW, near])?.record_id, "near");
});

test("findInlineReplies attributes the typed sentences to the person who sent the reply", () => {
  const originals = new Map([[1, ORIGINAL_ROW], [2, null]]);
  const { replies, notChecked } = findInlineReplies(
    { from_name: "Sam Ortiz", from_address: "sam.ortiz@setty.com", body: REPLY }, originals);
  assert.equal(replies.length, 1);
  assert.equal(replies[0].by, "Sam Ortiz");
  assert.equal(replies[0].insertedInto.from, "Alex Rivera");
  assert.equal(replies[0].insertedInto.level, 1);
  assert.equal(replies[0].sentences.length, 2);
  assert.match(replies[0].sentences[1], /^Our preference is a 150-ton unit/);
  assert.deepEqual(notChecked, ["Pat Lee, Monday, November 23, 2026 12:47 PM"]);
});

test("a deeper quote is attributed to the sender of the message above it", () => {
  const forwarded = [
    "Pat, see Sam's answers below.",
    "",
    "From: Sam Ortiz <sam.ortiz@setty.com>",
    "Sent: Tuesday, December 8, 2026 12:28 PM",
    "To: Alex Rivera <alex.rivera@example.com>",
    "Subject: Re: Kickoff - Follow Up Questions",
    "",
    REPLY.slice(0, REPLY.indexOf("From: Alex Rivera")).trim(),
    "",
    REPLY.slice(REPLY.indexOf("From: Alex Rivera")),
  ].join("\n");
  const { replies } = findInlineReplies(
    { from_name: "Pat Lee", from_address: "pat.lee@setty.com", body: forwarded },
    new Map([[1, null], [2, ORIGINAL_ROW]]));
  assert.equal(replies.length, 1);
  assert.equal(replies[0].by, "Sam Ortiz");
  assert.equal(replies[0].insertedInto.level, 2);
});

test("an email with no quoted history reports nothing", () => {
  assert.deepEqual(findInlineReplies({ from_name: "A", body: "Just a note.\nThanks" }, new Map()),
    { replies: [], notChecked: [] });
});
