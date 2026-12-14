// coverLetter.js: the proposal's own cover letter and signer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const SRC = readFileSync(new URL("./coverLetter.js", import.meta.url), "utf8");
const sandbox = {};
vm.runInNewContext(SRC, sandbox);
const C = sandbox.CoverLetter;
const plain = (x) => JSON.parse(JSON.stringify(x));

const STAFF = [
  { id: "1", name: "Pat Example", email: "Pat.Example@setty.com", role: "Director" },
  { id: "2", name: "Old Hand", email: "old@setty.com", role: "PM", inactive: true },
];

test("defaultSigner takes name and role from the staff entry for the email", () => {
  assert.deepEqual(plain(C.defaultSigner(STAFF, " pat.example@SETTY.com ")),
    { fromEmail: "pat.example@setty.com", signerName: "Pat Example", signerTitle: "Director" });
});

test("defaultSigner leaves name blank for an unknown or inactive person", () => {
  assert.deepEqual(plain(C.defaultSigner(STAFF, "old@setty.com")), { fromEmail: "old@setty.com", signerName: "", signerTitle: "" });
  assert.deepEqual(plain(C.defaultSigner(STAFF, "")), { fromEmail: "", signerName: "", signerTitle: "" });
});

test("letterSigner prefers the proposal's signer, else the entity's", () => {
  const ent = { signerName: "CEO Name", signerTitle: "CEO" };
  assert.deepEqual(plain(C.letterSigner({}, ent)), { name: "CEO Name", title: "CEO" });
  assert.deepEqual(plain(C.letterSigner({ coverLetter: { signerName: "  " } }, ent)), { name: "CEO Name", title: "CEO" });
  assert.deepEqual(plain(C.letterSigner({ coverLetter: { signerName: "Pat Example", signerTitle: "Director" } }, ent)),
    { name: "Pat Example", title: "Director" });
});

test("letterParagraphs strips fence, salutation, markdown and the sign-off", () => {
  const pasted = "```\nDear Mr. Lee:\n\nThe **restroom** building at Gateway\nneeds a quiet plant.\n\n## Our team\nWe did Bay Park.\n\nSincerely,\n\nPat Example\nDirector\n```";
  assert.deepEqual(plain(C.letterParagraphs(pasted)), ["The restroom building at Gateway needs a quiet plant.", "Our team We did Bay Park."]);
});

test("letterParagraphs handles a salutation fused to the first paragraph and CRLF", () => {
  assert.deepEqual(plain(C.letterParagraphs("Dear Ms. Ruiz,\r\nThank you for the invitation.\r\n\r\nSecond.")),
    ["Thank you for the invitation.", "Second."]);
  assert.deepEqual(plain(C.letterParagraphs("")), []);
});

test("letterParagraphs keeps a paragraph that merely starts with 'Thank you'", () => {
  assert.deepEqual(plain(C.letterParagraphs("One.\n\nThank you for considering Setty for this work.")),
    ["One.", "Thank you for considering Setty for this work."]);
});

test("cleanLetterText joins paragraphs with a blank line", () => {
  assert.equal(C.cleanLetterText("Dear X:\n\nA\nb\n\n\n\nC\n\nBest regards,\nPat"), "A b\n\nC");
});

test("buildLetterPrompt names signer, facts and the paste-back contract", () => {
  const p = C.buildLetterPrompt({ label: "26034 Gateway", searchHint: "26034", client: "Acme Architects", contact: "Jo Lee",
    disciplines: "Mechanical, Electrical", signerName: "Pat Example", signerTitle: "Director", current: "Old text." });
  assert.match(p, /signed by Pat Example, Director/);
  assert.match(p, /find_document for "26034"/);
  assert.match(p, /Client \(the letter is addressed to them\): Acme Architects, attention Jo Lee/);
  assert.match(p, /Disciplines in this proposal: Mechanical, Electrical/);
  assert.match(p, /never invent a project/);
  assert.match(p, /Scope tab, Cover Letter/);
  assert.match(p, /My current draft, to improve rather than replace:\nOld text\./);
  assert.doesNotMatch(p, /\u2014/, "no em dash in the prompt itself");
});

test("briefDescription drops headings and run-in titles and ends on a whole sentence", () => {
  const html = "<h3>Project Understanding</h3><p>The city will build a new 620 square foot restroom. It is vandal resistant.</p><p><strong>Approach</strong></p><p>Setty will design &amp; coordinate the work in phases over the coming year.</p>";
  assert.equal(C.briefDescription(html), "The city will build a new 620 square foot restroom. It is vandal resistant. Setty will design & coordinate the work in phases over the coming year.");
  assert.equal(C.briefDescription(html, 90), "The city will build a new 620 square foot restroom. It is vandal resistant.");
  assert.equal(C.briefDescription("<p>" + "word ".repeat(40) + "</p>", 50), "word ".repeat(10).trim() + "\u2026");
  assert.equal(C.briefDescription(""), "");
});

test("rememberSigner / recallSigner keep a person's name and title per email", () => {
  const store = new Map();
  const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, v) };
  const dir = { fromEmail: "pat@setty.com", signerName: "Pat Example", signerTitle: "Director" };
  assert.deepEqual(plain(C.recallSigner(storage, dir)), dir, "nothing remembered: the directory's");
  C.rememberSigner(storage, { fromEmail: "PAT@setty.com", signerName: "Pat Example, P.E.", signerTitle: "Director of New York Operations" });
  assert.deepEqual(plain(C.recallSigner(storage, dir)),
    { fromEmail: "pat@setty.com", signerName: "Pat Example, P.E.", signerTitle: "Director of New York Operations" });
  assert.deepEqual(plain(C.recallSigner(storage, { fromEmail: "other@setty.com", signerName: "O", signerTitle: "PM" })),
    { fromEmail: "other@setty.com", signerName: "O", signerTitle: "PM" }, "another person is unaffected");
  C.rememberSigner(storage, { fromEmail: "", signerName: "X" });
  C.rememberSigner(null, dir);
  assert.equal(store.size, 1, "no email or no storage: nothing stored");
});
