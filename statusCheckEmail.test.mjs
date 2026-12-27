// statusCheckEmail.js: the proposal status check-in the Marketing Suite opens,
// and that it is the PMS's own wording.
//
//   node --test statusCheckEmail.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = f => readFileSync(new URL("./" + f, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SRC = read("statusCheckEmail.js");
const pms = read("SettyPMS.html");
const page = read("SettyMarketing.html");
const sql = read("supabase/migrations/20261227120000_pms_mark_status_check.sql");

const sandbox = { Date, encodeURIComponent, parseInt, Math, String };
vm.runInNewContext(read("greetingName.js"), sandbox);
vm.runInNewContext(SRC + "\nthis.build = buildStatusCheckEmail; this.mailto = buildStatusCheckMailto; this.ver = STATUS_CHECK_EMAIL_VERSION;", sandbox);

test("the two functions are the PMS's, character for character", () => {
  const copied = SRC.slice(SRC.indexOf("// ---- copied from SettyPMS.html ----\n") + "// ---- copied from SettyPMS.html ----\n".length).trimEnd();
  assert.ok(copied.startsWith("function buildStatusCheckEmail(project) {"));
  assert.ok(copied.includes("function buildStatusCheckMailto(project) {"));
  assert.ok(pms.includes(copied), "statusCheckEmail.js and SettyPMS.html differ: change the wording in both");
});

test("one named contact is greeted by first name; the draft is addressed", () => {
  const mail = sandbox.build({ name: "School Boiler Plant", projectNumber: "P-2601", proposalDueDate: "",
    projectContacts: { proposal: [{ name: "Owner, Dana", email: "dana@example.org" }] } });
  assert.equal(mail.subject, "Following up on School Boiler Plant (P-2601)");
  assert.ok(mail.text.startsWith("Hi Dana,"));
  assert.equal(mail.toEmails.join(","), "dana@example.org");
  const url = sandbox.mailto({ name: "School Boiler Plant", projectContacts: { proposal: [{ name: "Dana", email: "dana@example.org" }] } });
  assert.ok(url.startsWith("mailto:dana@example.org?subject=Following%20up%20on%20School%20Boiler%20Plant&body=Hi%20Dana%2C%0D%0A"));
});

test("no contact still opens a draft", () => {
  const mail = sandbox.build({ name: "X", projectContacts: {} });
  assert.ok(mail.noContact);
  assert.ok(mail.text.startsWith("Hello,"));
  assert.ok(sandbox.mailto({ name: "X" }).startsWith("mailto:?subject="));
});

test("the page loads the scripts in order and shows the contact, not the PM", () => {
  const g = page.indexOf('<script src="greetingName.js"></script>');
  const s = page.indexOf('<script src="statusCheckEmail.js?v=' + sandbox.ver + '"></script>');
  assert.ok(g > 0 && s > g, "greetingName.js, then statusCheckEmail.js");
  assert.ok(page.indexOf('src="errorReport.js"') < g);
  assert.ok(page.includes('<th scope="col">Proposal contact</th>'));
  assert.ok(!page.includes('<th scope="col">PM</th>'));
  assert.ok(page.includes("pocs:project->projectContacts->proposal,statusSent:project->>statusCheckSentAt"));
  assert.ok(!/function buildStatusCheck/.test(page), "the page keeps no copy of its own");
});

test("the button is for submitted proposals, opens a draft, then records it and says when it could not", () => {
  const cell = page.slice(page.indexOf("function contactCell(p){"), page.indexOf("async function emailStatusCheck(id){"));
  assert.ok(cell.includes('if (p.status !== "Proposal Submitted") return names;'));
  const fn = page.slice(page.indexOf("async function emailStatusCheck(id){"), page.indexOf("function dueCell(p){"));
  assert.ok(fn.indexOf("window.location.href = buildStatusCheckMailto(") < fn.indexOf('"/rest/v1/rpc/pms_mark_status_check"'));
  assert.ok(fn.includes("The draft opened, but the PMS did not record it"));
  assert.ok(fn.includes("window.settyReportError?.("));
});

test("the database function runs with the caller's rights and bumps the version", () => {
  assert.match(sql, /security invoker/);
  assert.doesNotMatch(sql.replace(/--.*$/gm, ""), /security definer/);
  assert.match(sql, /jsonb_set\(p\.project, '\{statusCheckSentAt\}', to_jsonb\(v_day\)\)/);
  assert.match(sql, /version = p\.version \+ 1/);
  assert.match(sql, /if v_n = 0 then\s+raise exception/);
  assert.match(sql, /revoke all on function public\.pms_mark_status_check\(text\) from public, anon;/);
});
