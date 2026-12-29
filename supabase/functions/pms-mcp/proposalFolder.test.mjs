import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { looksLikeProposal, looksLikeRequest, proposalFolderOut, proposalFolderPointer, PROPOSAL_FOLDER_MAX } from "./proposalFolder.ts";

test("a request is recognised by its file name, a proposal is not", () => {
  for (const n of ["RFP 26-50 Historic Assessment Fire House 3.pdf", "NYCDDC_RFP_Final.pdf", "Request for Proposals.docx", "Mini-Bid 12.pdf", "Scope of Work.pdf"]) assert.ok(looksLikeRequest(n), n);
  for (const n of ["Fire Station 3 Proposal 2026-08-24.pdf", "hs489.pdf", "Surfplan.pdf", "", null]) assert.ok(!looksLikeRequest(n), String(n));
});

test("the listing puts the request first and never cuts it off", () => {
  const kids = Array.from({ length: PROPOSAL_FOLDER_MAX + 5 }, (_, i) => ({ id: "f" + i, name: "Calc " + i + ".pdf", file: {} }));
  kids.push({ id: "r", name: "RFP.pdf", file: {} });
  const o = proposalFolderOut({ id: "x", driveId: "d", name: "2026 — A" }, kids);
  assert.equal(o.folderId, "d|x");
  assert.deepEqual([o.items[0].itemId, o.items[0].likelyRequest, o.items.length, o.count, o.truncated], ["d|r", true, PROPOSAL_FOLDER_MAX, PROPOSAL_FOLDER_MAX + 6, true]);
  assert.match(proposalFolderOut({ id: "x", driveId: "d" }, []).note, /empty/);
});

test("get_project points at the folder only when there is a link", () => {
  assert.deepEqual(proposalFolderPointer({ proposalFolderUrl: "" }), {});
  assert.equal(proposalFolderPointer({ proposalFolderUrl: "https://setty.sharepoint.com/x" }).proposalFolder.url, "https://setty.sharepoint.com/x");
});

test("the linked folder passes the same visibility gate as any SharePoint item", () => {
  const src = readFileSync(new URL("./index.ts", import.meta.url), "utf8");
  const fn = src.match(/async function linkedProposalFolder[\s\S]*?\n}\n/)[0];
  assert.ok(fn.indexOf("sharePointItemVisible(") > 0 && fn.indexOf("sharePointItemVisible(") < fn.indexOf("listChildren("));
  assert.ok(fn.includes("getProjectById("));
  assert.equal(src.split("...(await proposalFolderFields())").length - 1, 3);
});

test("site photos never push a document off the list", () => {
  const kids = Array.from({ length: 200 }, (_, i) => ({ id: "p" + i, name: i + "_iOS.JPG", file: {} }));
  kids.push({ id: "z", name: "Our Proposal.docx", file: {} }, { id: "s", name: "Photos.jpg", folder: {} });
  const o = proposalFolderOut({ id: "x", driveId: "d" }, kids);
  assert.deepEqual(o.items.slice(0, 2).map((i) => i.itemId), ["d|z", "d|s"]);
  assert.deepEqual([o.items.length, o.photoCount, o.count, o.truncated], [7, 200, 202, true]);
});

test("our proposal is listed in a folder of many documents, and the rest is announced", () => {
  const kids = Array.from({ length: 98 }, (_, i) => ({ id: "d" + i, name: "P-0997_" + i + ".pdf", file: {} }));
  kids.push({ id: "f", name: "Zoning", folder: {} }, { id: "s", name: "UAlbany_Proposal_2026.docx", file: {} }, { id: "r", name: "RFP.pdf", file: {} });
  const o = proposalFolderOut({ id: "x", driveId: "d" }, kids);
  assert.deepEqual(o.items.slice(0, 4).map((i) => i.itemId), ["d|r", "d|s", "d|f", "d|d0"]);
  assert.equal(o.documentsNotListed, 101 - PROPOSAL_FOLDER_MAX);
  assert.match(o.note, /41 more document\(s\)[^]*folderId/);
  assert.equal(proposalFolderOut({ id: "x", driveId: "d" }, kids.slice(0, 5)).documentsNotListed, undefined);
  assert.ok(looksLikeProposal("Fee Letter.pdf") && !looksLikeProposal("Coffee Bar.pdf"));
});
