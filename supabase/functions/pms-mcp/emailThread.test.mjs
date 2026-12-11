// Tests for emailThread.ts: a filed email body split into its messages.
//
//   node --test supabase/functions/pms-mcp/emailThread.test.mjs
//
// The fixture copies the STRUCTURE of the case that prompted this (an internal
// forward on SAPX216001.01 whose fourth quoted message held the client's fee
// acceptance, plus an "[EXTERNAL]" flattened preview line), with invented
// names and wording.

import { test } from "node:test";
import assert from "node:assert/strict";
import { splitThread, ownTextAndQuotes, cleanMessageText } from "./emailThread.ts";

const SIG = "Pat Lee |  Director \npat.lee@setty.com\nP: 555-000-0000 \n \n\n \n";
const BODY =
  "It is a fan replacement, we pull the old design and update it.\n \n" + SIG +
  "From: Chris Park <Chris.Park@setty.com> \nSent: Tuesday, January 20, 2026 4:29 PM\nTo: Pat Lee <pat.lee@setty.com>\nSubject: Re: Fan Replacement\n\n \n" +
  "Remind me what this project is?\n\nThanks,\n\n" +
  "From: Pat Lee <pat.lee@setty.com>\nSent: Tuesday, January 20, 2026 4:26 PM\nTo: Chris Park <Chris.Park@setty.com>\nSubject: FW: Fan Replacement \n \n\n" +
  "Chris-\nFYI we are waiting on the contract.\n \n" + SIG +
  "From: Robin Client <ClientR@client.edu> \nSent: Friday, January 9, 2026 4:01 PM\nTo: Pat Lee <pat.lee@setty.com>\nSubject: RE: Fan Replacement\n\n \n" +
  "Thank you, Pat.  We accept this fee.  We will process an amendment.\n \nThanks,\nRobin\n \n\n \n" +
  "From: Pat Lee <pat.lee@setty.com> \nSent: Friday, January 9, 2026 11:30 AM\nTo: Robin Client <ClientR@client.edu>\nSubject: [EXTERNAL] RE: Fan Replacement\n\n \n" +
  "Robin, Here you go. Pat Lee | Director pat. lee@ setty. com P: 555-000-0000 From: Robin Client <ClientR@ client. edu> Sent: Wednesday, December 10, 2025 11: 26 AM To: Pat\n\n \n\n" +
  "Robin,\nHere you go.\n \n" + SIG +
  "From: Robin Client <ClientR@client.edu> \nSent: Wednesday, December 10, 2025 11:26 AM\nTo: Pat Lee <pat.lee@setty.com>\nSubject: RE: Fan Replacement\n\n \n" +
  "My comments are attached.\n";

const TOP = { from: "Pat Lee", fromAddress: "pat.lee@setty.com", date: "2026-01-20T21:36:00Z", subject: "RE: Fan Replacement" };

test("each quoted message gets its own author, newest first", () => {
  const { messages, notListed } = splitThread(BODY, TOP);
  assert.equal(notListed, 0);
  assert.deepEqual(messages.map((m) => [m.position, m.from]), [
    [0, "Pat Lee"], [1, "Chris Park"], [2, "Pat Lee"], [3, "Robin Client"], [4, "Pat Lee"], [5, "Robin Client"],
  ]);
  assert.match(messages[0].text, /^It is a fan replacement/);
  assert.doesNotMatch(messages[0].text, /Remind me/);
});

test("the client's acceptance is credited to the client, not the filer", () => {
  const { messages } = splitThread(BODY, TOP);
  const holder = messages.filter((m) => /We accept this fee/.test(m.text ?? ""));
  assert.equal(holder.length, 1);
  assert.equal(holder[0].from, "Robin Client");
  assert.equal(holder[0].fromAddress, "clientr@client.edu");
  assert.equal(holder[0].sent, "Friday, January 9, 2026 4:01 PM");
});

test("the flattened [EXTERNAL] preview is dropped and adds no fake message", () => {
  const { messages } = splitThread(BODY, TOP);
  assert.equal(messages.length, 6);
  assert.doesNotMatch(messages[4].text, /Sent: Wednesday/);
  assert.match(messages[4].text, /^Robin,\nHere you go\./);
});

test("per-message cap and total budget: later messages keep only their header", () => {
  const { messages } = splitThread(BODY, TOP, { perMessage: 20, total: 50 });
  assert.equal(messages[0].truncated, true);
  assert.equal(messages[0].text.length, 22); // 20 + " …"
  assert.ok(messages.some((m) => m.textOmitted && m.text === undefined && m.from));
  assert.equal(messages.length, 6, "headers of omitted messages are still listed");
});

test("maxMessages caps the list and reports the rest", () => {
  const { messages, notListed } = splitThread(BODY, TOP, { maxMessages: 2 });
  assert.equal(messages.length, 2);
  assert.equal(notListed, 4);
});

test("an email with no quoted chain is one message", () => {
  const { messages } = splitThread("Just a note.\n\nThanks", TOP);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].text, "Just a note.\n\nThanks");
});

test("ownTextAndQuotes: own words plus who is quoted, no chain", () => {
  const r = ownTextAndQuotes(BODY);
  assert.match(r.text, /^It is a fan replacement/);
  assert.doesNotMatch(r.text, /accept this fee/);
  assert.equal(r.quotes.length, 5);
  assert.deepEqual(r.quotes[2], { from: "Robin Client", sent: "Friday, January 9, 2026 4:01 PM" });
});

test("cleanMessageText collapses blank runs and trailing spaces", () => {
  assert.equal(cleanMessageText("a  \n \n\n \n\nb\r\n"), "a\n\nb");
});
