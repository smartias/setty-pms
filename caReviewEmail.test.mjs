// caReviewEmail.js: the reviewer's assignment email (one builder for the PMS
// and the Tracker) and the layout of a Claude review's long texts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = f => readFileSync(new URL(f, import.meta.url), "utf8");
const src = read("./caReviewEmail.js");
const root = {};
new Function("window", src)(root);
const E = root.CaReviewEmail;
const pms = read("./SettyPMS.html"), tracker = read("./RFISubmittalSync_Preview.html");

const NOTES = "Related items checked: Submittal 260553-153-1.\n\nDECISIONS FOR YOU\n1. SPEC VERSION. The packet supplied another version.\n2. Roof stands (260529-02): two shown,\nfour listed.\n\nVERIFIED\n- Label size 4 x 6 in against 3-1/2 x 5 in minimum: meets.\n- UL 969 is not stated.\n\nAction Notes:\n1) Submit the study.";

test("long text is read back into headings, numbered items, bullets and lead-ins", () => {
  const b = E.textBlocks(NOTES);
  assert.deepEqual(b.map(x => x.type), ["p", "h", "li", "li", "h", "li", "li", "h", "li"]);
  assert.equal(b[0].lead, "Related items checked:");
  assert.equal(b[1].text, "DECISIONS FOR YOU");
  assert.deepEqual([b[2].marker, b[2].lead, b[2].text], ["1.", "SPEC VERSION.", "The packet supplied another version."]);
  assert.equal(b[3].lead, "Roof stands (260529-02):");
  assert.equal(b[3].text, "two shown,\nfour listed.", "a wrapped line stays with its item");
  assert.equal(b[5].marker, "\u2022");
  assert.equal(b[5].lead, "", "a long clause ending in a colon is not a lead-in");
  assert.equal(b[7].text, "Action Notes:");
  assert.equal(b[8].marker, "1.");
});

test("no word is dropped or reordered, and everything is escaped", () => {
  const words = t => t.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\u2022/g, " ").split(/\s+/).filter(Boolean).join(" ");
  const plain = NOTES.replace(/^- /gm, "").replace(/^(\d)\) /gm, "$1. ").split(/\s+/).filter(Boolean).join(" ");
  assert.equal(words(E.textHtml(NOTES)), plain);
  const evil = E.textHtml("1. <img src=x onerror=alert(1)>: a & b\nPLAIN <b>");
  assert.ok(!/<img|<b>P|onerror=alert\(1\)>/.test(evil.replace(/&lt;img src=x onerror=alert\(1\)&gt;/g, "")));
  assert.match(evil, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(evil, /a &amp; b/);
  assert.equal(E.textHtml(""), ""); assert.equal(E.textHtml(null), "");
});

const AI = { reviewedAgainstSet: "Bid Set", suggestedStamp: "Revise and Resubmit", suggestedResponse: "1. Labels: not accepted.", internalNotes: "VERIFIED\n- size meets.",
  reviewerQuestions: ["Is Revise and Resubmit right?", " "] };
const BASE = { number: "260553-143-1", subject: "Identification <tags>", projectName: "Courthouse", projectNumber: "SAPX1", discipline: "Electrical", from: "GC Co",
  dueText: "Dec 30", receivedText: "Dec 21", deepLink: "https://pms.example/#x", spFolderUrl: "https://sp.example/f", ai: AI, pmName: "Pat", issueWhere: "Procore",
  links: [{ label: "E-602", kind: "sheet", url: "https://sp.example/e602" }, { label: "26 05 53", kind: "spec", path: "N:\\spec.pdf" }] };

test("the assignment email carries the questions, the stamp, the review and the steps, in that order", () => {
  const m = E.assignEmail({ ...BASE, isRFI: false });
  assert.equal(m.subject, "Submittal Assignment: 260553-143-1 \u2014 Identification <tags> \u00b7 Courthouse");
  const at = s => { const i = m.html.indexOf(s); assert.ok(i >= 0, "missing: " + s); return i; };
  const order = ["Assigned to you for review", "Submittal 260553-143-1 &middot; Identification &lt;tags&gt;", "Due back to the contractor Dec 30", "Open in the PMS", "SharePoint folder",
    "Suggested stamp: <b>Revise and Resubmit</b>", "Questions for you", "Is Revise and Resubmit right?", "Suggested review comments", "<b>Labels:</b> not accepted.",
    "Internal notes", "size meets.", "References", "https://sp.example/e602", "Spec 26 05 53 (office drive: N:\\spec.pdf)", "How to answer", "this job uses Procore", "Tell Pat today"].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(!m.html.includes("Contractor's question"), "a submittal has no question block");
  const r = E.assignEmail({ ...BASE, isRFI: true, number: "RFI-12", question: "Where does it go?- T701 Det. 1" });
  assert.match(r.subject, /^RFI Assignment: RFI-12 /);
  assert.ok(r.html.includes("RFI-12 &middot;") && !r.html.includes("RFI RFI-12"));
  assert.match(r.html, /Contractor's question/);
  assert.ok(!r.html.includes("Suggested stamp"), "an RFI has no stamp");
});

test("an email that leaves Setty carries neither the questions nor the internal notes", () => {
  const out = E.aiSection({ ai: AI, isRFI: false, internal: false, links: [] });
  assert.ok(!out.includes("Questions for you") && !out.includes("Internal notes") && !out.includes("size meets."));
  assert.ok(out.includes("not accepted."));
  assert.equal(E.aiSection({ ai: null }), "");
});

test("both pages load the file at its version and build the email with it", () => {
  const v = /CA_REVIEW_EMAIL_VERSION = "([^"]+)"/.exec(src)[1];
  for (const [name, page] of [["SettyPMS.html", pms], ["Tracker", tracker]]) {
    assert.ok(page.includes('<script src="caReviewEmail.js?v=' + v + '"></script>'), name + " must load caReviewEmail.js?v=" + v);
    assert.match(page, /CaReviewEmail\.assignEmail\(\{/, name + " must build the assignment email with the shared builder");
    assert.match(page, /CaReviewEmail\.textHtml\(/, name + " must lay the review text out with the shared formatter");
  }
  assert.ok(!pms.includes("Assigned to you for review"), "the PMS must not keep its own copy of the email");
  // The Tracker asks Microsoft for a token silently and falls back to the plain email.
  assert.match(tracker, /acquireTokenSilent\(\{ scopes:\["Mail\.ReadWrite"\], account \}\)/);
  assert.ok(!/acquireTokenPopup|loginPopup|loginRedirect/.test(tracker), "the Tracker never opens a Microsoft sign-in window");
  assert.match(tracker, /\}\)\.catch\(err=>\{[\s\S]{0,400}plain\(\);/);
});
