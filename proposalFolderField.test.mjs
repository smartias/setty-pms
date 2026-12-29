// The Proposal folder link on the Scope tab of an awarded project.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const named = new Function(page.match(/function proposalFoldersNamed[\s\S]*?\n}\n/)[0] + "; return proposalFoldersNamed;")();

test("an existing folder is matched by the whole project name, any year, newest first", () => {
  const f = n => ({ name: n, folder: {} });
  const all = [f("2025 — Fire Station 3"), f("2026 — Fire Station 3"), f("2026 — Fire Station 30"), f("2026 - Fire Station 3 Annex"), { name: "2026 — Fire Station 3" }];
  assert.deepEqual(named(all, "Fire Station #3").map(x => x.name), ["2026 — Fire Station 3", "2025 — Fire Station 3"]);
  assert.deepEqual(named(all, ""), []);
  assert.deepEqual(named([f("2026 — Q&A Hall")], "Q and A Hall").length, 1);
});

test("the Scope tab shows it on awarded projects, and Create looks before it creates", () => {
  assert.match(page, /tab === "Scope" && !isPipeline\(project\) && \(\s*<Field label="Proposal Folder/);
  const c = page.match(/function ProposalFolderField[\s\S]*?\n}\n/)[0];
  assert.ok(c.indexOf("await findProposalFolder(project)") < c.indexOf("await createProposalFolder(project)"));
});
