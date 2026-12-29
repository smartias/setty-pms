// A project's Proposal folder, as the PMS record links it (2026-12-29).
//
// The Proposals library names folders by project NAME ("2026 — Fire Station 3"),
// so nothing found by project number ever reaches the RFP, the fee request or
// our own proposal. The record carries the link (project.proposalFolderUrl; the
// Scope tab sets it on an awarded project). list_project_documents lists that
// folder next to the project's own files. Pure; see proposalFolder.test.mjs.

// The request we answered (RFP, RFQ, RFEI, solicitation, scope of work ...),
// by file name. A hint for where to look first, never proof.
const REQUEST_RE = /(^|[^a-z])(rfp|rfq|rfei|rfqp|rfs|mini[ -]?bid|solicitation|request for (proposals?|qualifications?|services?)|invitation to bid|scope of (work|services)|task order request|fee request)(?=$|[^a-z])/i;
export function looksLikeRequest(name: string | null | undefined): boolean {
  // "_" counts as a letter to people, not to this rule: "NYCDDC_RFP_Final.pdf".
  return REQUEST_RE.test(String(name ?? "").replace(/_/g, " "));
}

// Our own proposal or fee letter, by file name. Only decides what is listed
// first: a contractor's proposal form matches too, and that does no harm.
const PROPOSAL_RE = /(^|[^a-z])(proposals?|fees?|cover letter)(?=$|[^a-z])/i;
export function looksLikeProposal(name: string | null | undefined): boolean {
  return PROPOSAL_RE.test(String(name ?? "").replace(/_/g, " "));
}

export const PROPOSAL_FOLDER_MAX = 60;
export const PROPOSAL_PHOTOS_MAX = 5;
const PHOTO_RE = /\.(jpe?g|png|heic|heif|gif|webp|bmp|mp4|mov)$/i;

// What a listing carries for the folder. `children` are Graph driveItems.
export function proposalFolderOut(folder: { id: string; driveId: string; name?: string; webUrl?: string }, children: any[], truncated = false) {
  const all = (children || []).map((it: any) => ({
    itemId: folder.driveId + "|" + it.id, name: it.name, type: it.folder ? "folder" : "file",
    size: it.size, modified: it.lastModifiedDateTime,
    ...(looksLikeRequest(it.name) ? { likelyRequest: true } : {}),
  }));
  // The request first, then anything named like a proposal or fee, then
  // subfolders, then the other documents. Site photos come
  // last and only a few of them: one real folder held about 200, which pushed
  // our own proposal off the list.
  const isPhoto = (i: any) => i.type === "file" && PHOTO_RE.test(String(i.name ?? ""));
  const photos = all.filter((i) => !i.likelyRequest && isPhoto(i));
  const rank = (i: any) => i.likelyRequest ? 0 : i.type === "file" && looksLikeProposal(i.name) ? 1 : i.type === "folder" ? 2 : 3;
  const docs = all.filter((i) => i.likelyRequest || !isPhoto(i)).sort((a, b) => rank(a) - rank(b));
  const items = [...docs, ...photos.slice(0, PROPOSAL_PHOTOS_MAX)].slice(0, PROPOSAL_FOLDER_MAX);
  const docsLeft = Math.max(0, docs.length - PROPOSAL_FOLDER_MAX);
  return {
    folderId: folder.driveId + "|" + folder.id, name: folder.name ?? null, webUrl: folder.webUrl ?? null,
    count: all.length, ...(photos.length ? { photoCount: photos.length } : {}), items,
    ...(truncated || all.length > items.length ? { truncated: true } : {}),
    ...(docsLeft ? { documentsNotListed: docsLeft } : {}),
    note: "The project's Proposal folder, linked on its PMS record. Look HERE for the RFP / RFQ the job answers and for Setty's own proposal and fee letter. " +
      "likelyRequest is a guess from the file name: open the file with read_document. A subfolder opens by passing its itemId as folderId." +
      (docsLeft ? ` ${docsLeft} more document(s) in this folder are NOT listed here: call list_project_documents with folderId set to this folderId to see every file before saying something is not in it.` : "") +
      (all.length ? "" : " The folder is empty."),
  };
}

// On get_project: say where the request is without a SharePoint call.
export function proposalFolderPointer(p: any): Record<string, unknown> {
  const url = String(p?.proposalFolderUrl ?? "").trim();
  if (!/^https:\/\//i.test(url)) return {};
  return { proposalFolder: { url, note: "The RFP / RFQ and Setty's proposal are filed here. list_project_documents with this project lists the files as proposalFolder; read_document opens them." } };
}
