// What to tell a person when a PMS tool finds nothing (the user, 2026-12-31:
// "giving people feedback and direction if the PMS fails them").
//
// An empty answer with no next step reads as a broken connector. In the 60
// days before that date, people other than the PMS's builder got an empty
// answer about 900 times, most of them with no reason attached:
// list_project_documents 124, search_knowledge 93, search_rfis_submittals 78,
// search_emails 60, search_drawings 39. The tool wrapper adds ONE field,
// `ifNothingFound`, to an empty or not-found answer that carries no direction
// of its own. Each text says what the PMS holds for that tool (so "empty" is
// read correctly), what to try, and where else the thing may be. Keep them
// short: a chat re-reads every answer. Never say a thing does not exist; say
// the PMS has nothing on file.
const FILES =
  "Empty here does not mean the project has no files. Try, in this order: call again with no subfolder or fewer words; " +
  "check the spelling of a sheet or spec number. If still nothing, the files may be only on the office network drive " +
  "(open them with a connector that reads the office drives if this chat has one, or ask the user to upload them), or the " +
  "project's folder link may not be set on its Overview tab in the PMS. Tell the user which of these you tried and what is still unknown.";
const KNOWLEDGE =
  "Nothing on file is a normal answer here, not a failure: this holds only what the firm has saved. Tell the user nothing is on " +
  "file for this, then answer from the project's own documents or general engineering knowledge and say plainly that is what you did.";

export const MISS_DIRECTIONS: Record<string, string> = {
  list_project_documents: FILES,
  find_document: FILES,
  search_drawings: FILES,
  search_emails:
    "The PMS holds only emails someone FILED to this project with the Outlook add-in; an email still in a mailbox is not here. " +
    "Try fewer words or no date range. If it is still missing, tell the user it has not been filed and that they can file it from " +
    "Outlook (Setty PMS pane), or search their mailbox directly if this chat has a mail connector.",
  search_rfis_submittals:
    "The PMS log holds only items someone logged or the portal sync added. Try again with no query to list everything, and check " +
    "the type (RFI or submittal). If the project keeps its log elsewhere (Procore, Newforma, a spreadsheet), the item is there; its " +
    "files may still be in the project's RFI or Submittals folders (list_project_documents). Tell the user the item is not in the PMS log; it may still be on the portal or the drive.",
  search_notes:
    "This reads the project's Notes tab and its OneNote sections. Meeting minutes saved as files are found with find_document or " +
    "list_project_documents, and discussion by email with search_emails. Say which you checked.",
  list_milestones:
    "No milestone matches. Try without filters. If there are still none, the project's schedule was never entered on its Schedule tab: " +
    "tell the user that, and that dates may be in the proposal or the project's emails.",
  find_contact:
    "The directory holds only people someone added. Try the last name alone, or the firm with search_companies. A person may also be " +
    "only in the project's own directory (get_project) or in filed emails (search_emails).",
  search_companies:
    "The directory holds only firms someone added. Try one distinctive word of the name; a firm may also appear only on a project " +
    "(search_projects by firm name).",
  search_knowledge: KNOWLEDGE,
  browse_knowledgebase: KNOWLEDGE,
  search_engineering_standards: KNOWLEDGE,
  search_agency_preferences: KNOWLEDGE,
  search_review_feedback: KNOWLEDGE,
};

// Fields that already tell the caller what to do next; an answer carrying one
// is left alone.
const HAS_DIRECTION = ["nextStep", "otherTools", "withoutARecord", "driveFolderNote", "ifNothingFound", "closestNumbers", "closeMatches", "notSetUpInPms"];

// tool: the tool's name. payload: the parsed answer. empty: the wrapper's own
// verdict (outcome "empty", or a not-found error). Returns the text to add, or
// null to leave the answer as it is.
export function missDirectionFor(tool: string, payload: unknown, empty: boolean): string | null {
  if (!empty || !payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const text = MISS_DIRECTIONS[tool];
  if (!text) return null;
  const p = payload as Record<string, unknown>;
  if (HAS_DIRECTION.some((k) => p[k] !== undefined && p[k] !== null && p[k] !== "")) return null;
  return text;
}

// Said only on a miss, and only to a signed-in person with no PMS activity
// (the user's choice, 2026-12-31: on a hit these people are being served, so
// nothing is said). It is addressed to Claude, which passes it on once.
// Keep it accurate: the office drives do NOT hold everything. Files kept only
// in SharePoint, filed emails, the RFI and submittal logs and saved reviews
// are in the PMS alone, so the note never says "all the files".
export const NOT_A_PMS_USER_NOTE =
  "This person does not appear to use the PMS itself (no PMS page or Outlook add-in activity in the last 60 days). " +
  "Once in this conversation, after your answer, tell them in these words: \"It looks like you don't use the PMS itself. " +
  "If you mainly want to open project files, direct access to the office drives may suit you better: you can turn the PMS " +
  "connector off for your chats, or tell me not to use it, and the office drive connector will still reach the files on the " +
  "network drives. What it will not have is what lives only in the PMS: the RFI and submittal logs, filed emails, saved " +
  "reviews, and files kept only in SharePoint.\" Say it once; do not repeat it.";

// empty: the answer found nothing. usesPms: true, false, or null when it could
// not be checked (the service key, no email, a failed lookup): null says nothing.
export function notAPmsUserNote(empty: boolean, usesPms: boolean | null): string | null {
  return empty && usesPms === false ? NOT_A_PMS_USER_NOTE : null;
}
