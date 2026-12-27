// Claude's read of an email's attachments (save_email_read, pms_email_reads).
// The connector cannot write to SharePoint in production, so the read is kept
// in the database and the Outlook pane files it beside the attachments as
// "Claude read - <date>.md". Pure rules, tested in emailRead.test.mjs.

export const EMAIL_READ_MAX = 60000;      // the table's own limit
export const EMAIL_READ_MIN = 80;         // shorter than this is not a read
export const EMAIL_READS_PER_EMAIL = 10;  // kept for one email
export const EMAIL_READS_SHOWN = 3;       // returned by read_email
export const EMAIL_READ_SHOWN_CHARS = 6000;

export type CleanEmailRead = { ok: true; body: string } | { ok: false; error: string };

// The Markdown as it is stored: line endings normalised, control characters
// out, trimmed. Refuses an empty or token read and one over the limit (said
// plainly, never cut: a read cut in the middle reads as complete).
export function cleanEmailRead(markdown: unknown): CleanEmailRead {
  const body = String(markdown ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (body.length < EMAIL_READ_MIN) return { ok: false, error: "The read is empty or too short to be one. Read the attachments first, then save what they say." };
  if (body.length > EMAIL_READ_MAX) return { ok: false, error: `The read is ${body.length} characters; the limit is ${EMAIL_READ_MAX}. Shorten it (quote less, keep each point and its page).` };
  return { ok: true, body };
}

type ReadRow = { id?: string; body?: string; created_at?: string; created_by?: string; filed_at?: string | null; file_name?: string };

// What read_email says about the reads already saved for an email: newest
// first, the newest few with their text (cut, and marked when cut).
export function emailReadsForReply(rows: ReadRow[] | null | undefined): Record<string, unknown> {
  const list = (rows || []).filter((r) => r && String(r.body || "").trim())
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  if (!list.length) return {};
  return {
    claudeReads: list.slice(0, EMAIL_READS_SHOWN).map((r) => {
      const body = String(r.body || "");
      const cut = body.length > EMAIL_READ_SHOWN_CHARS;
      return {
        savedAt: r.created_at, savedBy: r.created_by || "",
        filedInSharePoint: r.filed_at ? (r.file_name || true) : false,
        read: cut ? body.slice(0, EMAIL_READ_SHOWN_CHARS) : body,
        ...(cut ? { cut: `first ${EMAIL_READ_SHOWN_CHARS} of ${body.length} characters` } : {}),
      };
    }),
    ...(list.length > EMAIL_READS_SHOWN ? { olderClaudeReads: list.length - EMAIL_READS_SHOWN } : {}),
    claudeReadsNote: "Earlier reads of this email's attachments, saved by a Claude chat (save_email_read). Read the attachments yourself; use these to say what is new.",
  };
}
