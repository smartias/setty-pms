// termContractShape.ts: what list_term_contracts returns of an entry's contacts.
//
//   node --test supabase/functions/pms-mcp/termContractShape.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { termContractContacts, termContractParties, termContractSearchText } from "./termContractShape.ts";

const index = readFileSync(new URL("./index.ts", import.meta.url), "utf8");

test("contacts come back with only the fields that hold something", () => {
  const out = termContractContacts({ contacts: [
    { id: "a", name: " Ann Lee ", title: "Director", email: "ann@city.example", phone: "555-0101" },
    { id: "b", name: "Bo Diaz", title: "", email: "", phone: "" },
    { id: "c", name: "", email: "ap@city.example" },
  ] });
  assert.deepEqual(out, [
    { name: "Ann Lee", title: "Director", email: "ann@city.example", phone: "555-0101" },
    { name: "Bo Diaz" },
    { name: "ap@city.example", email: "ap@city.example" },
  ]);
});

test("an entry saved before contacts existed, or a broken list, gives none", () => {
  assert.deepEqual(termContractContacts({ name: "Old master" }), []);
  assert.deepEqual(termContractContacts({ contacts: "oops" }), []);
  assert.deepEqual(termContractContacts({ contacts: [null, "x", {}, { name: "  ", email: "" }] }), []);
  assert.deepEqual(termContractContacts(null), []);
});

test("the query text covers the contract and its contacts", () => {
  const hay = termContractSearchText({
    name: "PhilaPort On Call", client: "Philadelphia Regional Port Authority", contractNumber: "C-9",
    description: "MEP", contacts: [{ name: "Andrew Brennan", email: "ABrennan@philaport.example", phone: "555" }],
  });
  for (const q of ["philaport on call", "regional port", "c-9", "andrew brennan", "abrennan@"]) assert.ok(hay.includes(q), q);
  assert.ok(!hay.includes("555"), "phone numbers are not searched");
  assert.equal(termContractSearchText({}), "");
});

test("prime and agency are named only when the role is recorded", () => {
  assert.deepEqual(termContractParties({ settyRole: "sub", client: "Arch", agency: "City" }),
    { settyRole: "sub", client: "Arch", prime: "Arch", agency: "City" });
  assert.deepEqual(termContractParties({ settyRole: "prime", client: "City" }),
    { settyRole: "prime", client: "City", prime: "Setty", agency: "City" });
  assert.deepEqual(termContractParties({ client: "Arch" }),
    { settyRole: null, client: "Arch", prime: null, agency: null });
  assert.ok(termContractSearchText({ client: "Arch", agency: "City Schools" }).includes("city schools"));
  assert.match(index, /\.\.\.termContractParties\(t\)/);
});

test("list_term_contracts returns the contacts and searches through the helper", () => {
  const at = index.indexOf('mcp.tool("list_term_contracts"');
  const tool = index.slice(at, index.indexOf("\nmcp.tool(", at + 10) > 0 ? index.indexOf("\nmcp.tool(", at + 10) : at + 6000);
  assert.match(tool, /contacts: termContractContacts\(t\)/);
  assert.match(tool, /termContractSearchText\(t\)\.includes\(q\)/);
  assert.match(tool, /points of contact/i, "the description says contacts are returned");
});
