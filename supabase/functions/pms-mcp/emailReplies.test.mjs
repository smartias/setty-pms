// Who is waiting on whom in a project's filed email log (emailReplies.ts).
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  addressesIn, isInternalAddress, nameTokens, nameMatches, addressesForName, involves,
  replyStatus, unansweredBlock, participantOrFilter, nameIlikePatterns, REPLIES_NOTE,
} from "./emailReplies.ts";

const NOW = Date.parse("2026-12-08T16:00:00Z");
let n = 0;
const mail = (date, from_name, from_address, to, cc = "", subject = "RE: Backcharges") =>
  ({ record_id: "r" + (++n), email_date: date, from_name, from_address, to_addresses: to, cc_addresses: cc, subject });

// Counsel answers in September, then goes quiet while Setty follows up four
// times; the insurer's adjuster asks Setty for a status update today.
const LOG = [
  mail("2026-09-08T15:06:00Z", "Pat Setty", "pat@setty.com", "counsel@lawfirm.com"),
  mail("2026-09-08T18:06:00Z", "Dana J. O'Connor", "counsel@lawfirm.com", "pat@setty.com", "adjuster@insurer.com, sam@setty.com"),
  mail("2026-10-09T14:27:00Z", "Kim Setty", "kim@setty.com", "counsel@lawfirm.com, pat@setty.com"),
  mail("2026-11-05T15:00:00Z", "Kim Setty", "kim@setty.com", "pat@setty.com, counsel@lawfirm.com"),
  mail("2026-11-17T14:51:00Z", "Pat Setty", "pat@setty.com", "counsel@lawfirm.com"),
  mail("2026-11-19T20:25:00Z", "Sam Setty", "sam@setty.com", "adjuster@insurer.com, counsel@lawfirm.com"),
  mail("2026-11-25T14:47:00Z", "Out Person", "away@setty.com", "sam@setty.com", "", "Automatic reply: Site visit"),
  mail("2026-12-08T15:47:00Z", "Lee, Adjuster", "adjuster@insurer.com", "counsel@lawfirm.com, pat@setty.com", "sam@setty.com", "RE: File status"),
];

test("addresses come out of any header format, lowercased and unique", () => {
  assert.deepEqual(addressesIn("Kevin <KJO@BonLaw.com>; kjo@bonlaw.com, rohit.setty@setty.com"), ["kjo@bonlaw.com", "rohit.setty@setty.com"]);
  assert.deepEqual(addressesIn(null), []);
  assert.ok(isInternalAddress("digest@pms.setty.com"));
  assert.ok(!isInternalAddress("someone@notsetty.com"));
});

test("a name matches with middle initials, either order and curly apostrophes", () => {
  const t = nameTokens("Kevin O’Neill");
  assert.deepEqual(t, ["kevin", "o'neill"]);
  assert.ok(nameMatches("Kevin J. O'Neill", t));
  assert.ok(nameMatches("O'Neill, Kevin", t));
  assert.ok(!nameMatches("Kevin Miller", t), "another Kevin is not him");
  assert.ok(!nameMatches("anyone", []));
});

test("a name resolves to the addresses the person writes from", () => {
  assert.deepEqual(addressesForName(LOG, "Dana O'Connor"), ["counsel@lawfirm.com"]);
  assert.deepEqual(addressesForName(LOG, "Nobody Here"), []);
});

test("involves: from, To or cc", () => {
  assert.ok(involves(LOG[0], ["counsel@lawfirm.com"]));
  assert.ok(involves(LOG[1], ["sam@setty.com"]), "cc counts");
  assert.ok(!involves(LOG[6], ["counsel@lawfirm.com"]));
  assert.ok(!involves(LOG[0], []));
});

test("counsel's silence after the last reply is reported, oldest gap first", () => {
  const s = replyStatus(LOG, { now: NOW });
  const counsel = s.waitingOnThem.find((w) => w.address === "counsel@lawfirm.com");
  assert.ok(counsel, "counsel is waited on");
  assert.equal(counsel.name, "Dana J. O'Connor");
  assert.equal(counsel.lastHeardFrom, "2026-09-08T18:06:00.000Z");
  assert.equal(counsel.unansweredSince, "2026-10-09T14:27:00Z");
  assert.equal(counsel.emailsSent, 4, "Oct 9, Nov 5, Nov 17, Nov 19 (the Sept 8 email before the reply is answered)");
  assert.equal(counsel.daysWaiting, 60);
  assert.equal(counsel.emails[0].date, "2026-11-19T20:25:00Z", "newest first");
});

test("someone who wrote after Setty's email is not waited on", () => {
  const s = replyStatus(LOG, { now: NOW });
  assert.ok(!s.waitingOnThem.some((w) => w.address === "adjuster@insurer.com"), "the adjuster wrote today");
});

test("an email to Setty with no Setty email since is waiting on us; automatic replies are ignored", () => {
  const s = replyStatus(LOG, { now: NOW });
  assert.deepEqual(s.waitingOnUs.map((w) => w.address), ["adjuster@insurer.com"]);
  assert.equal(s.waitingOnUs[0].daysWaiting, 0);
  assert.equal(s.waitingOnUs[0].emails[0].subject, "RE: File status");
  assert.ok(!JSON.stringify(s).includes("Automatic reply"));
});

test("Setty's reply clears waiting-on-us, even on cc", () => {
  const answered = [...LOG, mail("2026-12-08T15:55:00Z", "Sam Setty", "sam@setty.com", "pat@setty.com", "adjuster@insurer.com")];
  assert.deepEqual(replyStatus(answered, { now: NOW }).waitingOnUs, []);
});

test("an email only cc'ing someone does not ask them anything", () => {
  const rows = [mail("2026-11-01T10:00:00Z", "Pat Setty", "pat@setty.com", "kim@setty.com", "outsider@client.com")];
  assert.deepEqual(replyStatus(rows, { now: NOW }).waitingOnThem, []);
});

test("too recent to chase and long-dead threads are left out", () => {
  const recent = [mail("2026-12-07T10:00:00Z", "Pat Setty", "pat@setty.com", "new@client.com")];
  assert.deepEqual(replyStatus(recent, { now: NOW }).waitingOnThem, []);
  assert.equal(replyStatus(recent, { now: NOW, minDaysWaiting: 0 }).waitingOnThem.length, 1);
  const dead = [mail("2025-01-07T10:00:00Z", "Pat Setty", "pat@setty.com", "old@client.com")];
  assert.deepEqual(replyStatus(dead, { now: NOW }).waitingOnThem, []);
});

test("only: one person's status", () => {
  const s = replyStatus(LOG, { now: NOW, only: ["Counsel@LawFirm.com"] });
  assert.deepEqual(s.waitingOnThem.map((w) => w.address), ["counsel@lawfirm.com"]);
  assert.deepEqual(s.waitingOnUs, []);
});

test("rows without a date are skipped, not crashed on", () => {
  assert.deepEqual(replyStatus([{ from_address: "a@b.com", to_addresses: "pat@setty.com" }], { now: NOW }), { waitingOnThem: [], waitingOnUs: [] });
});

test("the block is null when nobody waits and always carries the caveat otherwise", () => {
  assert.equal(unansweredBlock({ waitingOnThem: [], waitingOnUs: [] }), null);
  const b = unansweredBlock(replyStatus(LOG, { now: NOW }));
  assert.equal(b.note, REPLIES_NOTE);
  assert.match(REPLIES_NOTE, /check the mailbox/);
});

test("PostgREST filters stay inside their syntax", () => {
  assert.equal(participantOrFilter(["KJO@bonlaw.com"]),
    "(from_address.ilike.*kjo@bonlaw.com*,to_addresses.ilike.*kjo@bonlaw.com*,cc_addresses.ilike.*kjo@bonlaw.com*)");
  assert.equal(participantOrFilter(["not an address"]), null);
  assert.equal(participantOrFilter(["a,b)@x.com"]), "(from_address.ilike.*ab@x.com*,to_addresses.ilike.*ab@x.com*,cc_addresses.ilike.*ab@x.com*)");
  assert.deepEqual(nameIlikePatterns("Kevin O’Neill"), ["*kevin*", "*o*neill*"]);
});

test("the connector wires it into the briefing, the email summary and search_emails", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  assert.match(src, /from "\.\/emailReplies\.ts"/);
  assert.match(src, /participant: z\.string\(\)\.optional\(\)/);
  const uses = src.match(/unansweredEmails\(/g) ?? [];
  assert.ok(uses.length >= 3, "defined once and used by project_briefing and summarize_project_emails");
});
