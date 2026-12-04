// Tests for emailAttachments.ts (which attachments of a filed email are in its folder).
//
//   node --test supabase/functions/pms-mcp/emailAttachments.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { attachmentKey, matchFiledAttachments, attachmentsFiledNote } from "./emailAttachments.ts";

const here = dirname(fileURLToPath(import.meta.url));
const LOG = "1223 TX-1_BID Submission Drawings_Comments 12-4-26.pdf";

test("names match across case, separators and the characters SharePoint replaces", () => {
  assert.equal(attachmentKey("RE: Bid #2_Comments.PDF"), attachmentKey("RE_ Bid _2 comments.pdf"));
  assert.notEqual(attachmentKey("log.pdf"), attachmentKey("log.xlsx"));
});

test("an empty folder: every attachment is not filed (SAPX216001.01, 2026-12-04)", () => {
  const r = matchFiledAttachments([LOG], []);
  assert.deepEqual(r, { filed: [], notFiled: [LOG] });
  const note = attachmentsFiledNote({ names: 1, filed: 0, notFiled: r.notFiled, hasFolder: true });
  assert.match(note, /ATTACHMENT NOT FILED/);
  assert.match(note, /holds none of the attachments/);
  assert.ok(note.includes(LOG));
});

test("a filed attachment comes back with the itemId read_document takes", () => {
  const kids = [{ id: "01ABC", name: LOG.toLowerCase(), size: 9_400_000, driveId: "b!drive" }, { id: "01MSG", name: "email.msg", driveId: "b!drive" }];
  const r = matchFiledAttachments([LOG, "Narrative.docx"], kids);
  assert.deepEqual(r.filed, [{ name: LOG.toLowerCase(), itemId: "b!drive|01ABC", size: 9_400_000 }]);
  assert.deepEqual(r.notFiled, ["Narrative.docx"]);
  assert.doesNotMatch(attachmentsFiledNote({ names: 2, filed: 1, notFiled: r.notFiled, hasFolder: true }), /holds none/);
});

test("attachment_names stored as one string, or missing", () => {
  assert.deepEqual(matchFiledAttachments(LOG, []).notFiled, [LOG]);
  assert.deepEqual(matchFiledAttachments(null, []), { filed: [], notFiled: [] });
});

test("the note for each case", () => {
  assert.equal(attachmentsFiledNote({ names: 0, filed: 0, notFiled: [], hasFolder: true }), null);
  assert.match(attachmentsFiledNote({ names: 1, filed: 0, notFiled: [LOG], hasFolder: false }), /no SharePoint folder on record/);
  assert.match(attachmentsFiledNote({ names: 1, filed: 0, notFiled: [], hasFolder: true, folderError: "Graph 403" }), /could not be listed \(Graph 403\)/);
  assert.match(attachmentsFiledNote({ names: 1, filed: 1, notFiled: [], hasFolder: true }), /All attachments are filed/);
});

test("read_email lists the folder, and the not-ingested alert points at it", () => {
  const src = readFileSync(join(here, "index.ts"), "utf8");
  assert.ok(src.includes("matchFiledAttachments(r.attachment_names, children)"), "read_email matches names to the folder");
  assert.ok(src.includes("spFolderUrl: e.sp_folder_url"), "a not-ingested hit carries the email's folder");
  assert.ok(src.includes("attachmentsNotFiled"), "read_email reports unfiled attachments");
});
