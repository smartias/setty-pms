// Which of a filed email's attachments are actually in its SharePoint folder.
//
// The Outlook pane records an email's attachment NAMES in pms_project_emails
// and uploads the files to the email's folder (sp_folder_url). The two can
// disagree: on SAPX216001.01 (2026-12-04) the row named "1223 TX-1_BID
// Submission Drawings_Comments 12-4-26.pdf" and the folder existed but was
// empty, so the comment log was flagged as "not taken in" with nothing to
// open. read_email now lists the folder and says which attachments are there
// (with the itemId read_document takes) and which are not.
//
// Pure, so the test pins it (emailAttachments.test.mjs).

// One name, however SharePoint or the pane spelled it: case folded,
// separators and the characters SharePoint replaces ("#%*:<>?/\|) folded to
// a space. The extension is kept: "log.pdf" and "log.xlsx" are two files.
export function attachmentKey(name: unknown): string {
  return String(name ?? "").toLowerCase().replace(/["#%*:<>?/\\|]+/g, " ").replace(/[\s_\-]+/g, " ").trim();
}

export type FiledChild = { id: string; name: string; size?: number; driveId: string };
export type FiledAttachment = { name: string; itemId: string; size?: number };

/**
 * Match the row's attachment names against the folder's files.
 *   filed     attachments found in the folder, with a read_document itemId
 *   notFiled  attachments the row names that the folder does not hold
 */
export function matchFiledAttachments(names: unknown, children: FiledChild[]): { filed: FiledAttachment[]; notFiled: string[] } {
  const list: string[] = Array.isArray(names) ? names.map(String).filter((n) => n.trim())
    : (typeof names === "string" && names.trim() ? [names] : []);
  const byKey = new Map<string, FiledChild>();
  for (const c of children || []) { const k = attachmentKey(c.name); if (k && !byKey.has(k)) byKey.set(k, c); }
  const filed: FiledAttachment[] = [], notFiled: string[] = [];
  for (const n of list) {
    const c = byKey.get(attachmentKey(n));
    if (c) filed.push({ name: c.name, itemId: c.driveId + "|" + c.id, ...(typeof c.size === "number" ? { size: c.size } : {}) });
    else notFiled.push(n);
  }
  return { filed, notFiled };
}

// What read_email says about the files. null when there is nothing to say.
export function attachmentsFiledNote(o: { names: number; filed: number; notFiled: string[]; hasFolder: boolean; folderError?: string | null }): string | null {
  if (!o.names) return null;
  if (!o.hasFolder) return "This email has no SharePoint folder on record, so its attachments were not filed by the Outlook pane. Ask the person who filed it to save the attachment into the project's Emails folder (or attach the file to the chat).";
  if (o.folderError) return `The email's SharePoint folder could not be listed (${o.folderError}). Try list_project_documents with folderUrl: spFolderUrl.`;
  if (!o.notFiled.length) return "All attachments are filed: open one with read_document {itemId} or view_drawing.";
  return `ATTACHMENT NOT FILED: ${o.notFiled.map((n) => `"${n}"`).join(", ")} ${o.notFiled.length === 1 ? "is" : "are"} named on the email but not in its SharePoint folder` +
    (o.filed ? "" : " (the folder holds none of the attachments)") +
    ". The upload from the Outlook pane did not complete. Do not work from the email body alone: ask the person who filed it to open the email in Outlook and save it to the project again, or to drop the file into the folder at spFolderUrl, then call read_email again.";
}
