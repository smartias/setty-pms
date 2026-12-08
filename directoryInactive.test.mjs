// Project Directory: which project entries show "Inactive" because the person
// is marked inactive in the global directory (Clients tab).
//
//   node --test directoryInactive.test.mjs
import { strict as assert } from "node:assert";
import test from "node:test";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const a = html.indexOf("const dirNorm = ");
const b = html.indexOf("// All companies on the project");
assert.ok(a > 0 && b > a, "could not slice the directory inactive helpers out of SettyPMS.html");
const src = html.slice(a, b) + "\nexport { buildGlobalContactIndex, globalContactInactive };";
const { buildGlobalContactIndex, globalContactInactive } =
  await import("data:text/javascript;base64," + Buffer.from(src, "utf8").toString("base64"));

const index = buildGlobalContactIndex([
  { name: "Acme Architects", contacts: [
    { name: "Jane Doe", email: "JDoe@acme.com", inactive: true, inactiveAt: "2026-11-02T10:00:00Z", inactiveBy: "Sara" },
    { name: "Bob Ray", email: "bob@acme.com" },
    { name: "John Smith", email: "", inactive: true },
  ] },
  { name: "Other Firm", contacts: [
    { name: "John Smith", email: "" },
    { name: "Pat Two", email: "pat@x.com", inactive: true },
  ] },
  { name: "Pat New Firm", contacts: [{ name: "Pat Two", email: "pat@x.com" }] },
  null,
]);

test("an email match on an inactive global contact is inactive", () => {
  const r = globalContactInactive({ name: "J. Doe", email: " jdoe@ACME.com " }, index);
  assert.deepEqual(r, { inactiveAt: "2026-11-02T10:00:00Z", inactiveBy: "Sara" });
});
test("active or unknown people are not inactive", () => {
  assert.equal(globalContactInactive({ name: "Bob Ray", email: "bob@acme.com" }, index), null);
  assert.equal(globalContactInactive({ name: "Nobody", email: "no@one.com" }, index), null);
});
test("an entry with an email does not fall back to the name", () => {
  assert.equal(globalContactInactive({ name: "Jane Doe", email: "jane@newjob.com" }, index), null);
});
test("with no email, the name and company must match", () => {
  assert.ok(globalContactInactive({ name: "john  smith", company: "Acme Architects" }, index));
  assert.equal(globalContactInactive({ name: "John Smith", company: "Other Firm" }, index), null);
  // No company on the entry: both John Smiths match and one is active.
  assert.equal(globalContactInactive({ name: "John Smith" }, index), null);
});
test("an active duplicate record keeps the person active", () => {
  assert.equal(globalContactInactive({ name: "Pat Two", email: "pat@x.com" }, index), null);
});
test("empty inputs", () => {
  assert.equal(globalContactInactive({ name: "", email: "" }, index), null);
  assert.equal(globalContactInactive(null, index), null);
  assert.equal(globalContactInactive({ email: "jdoe@acme.com" }, buildGlobalContactIndex(undefined)), null);
});
