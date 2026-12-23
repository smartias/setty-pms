// find_document's read side of pms_documents: building the PostgREST query,
// deciding whether the table is fresh enough to trust, and shaping a row back
// into the file object the existing scorer ranks. Pure (no fetch, no Deno), so
// documentSearch.test.mjs covers it directly; the I/O stays in index.ts.
//
// Ranking is NOT done here. index.ts still scores candidates with
// scoreDocument() exactly as before; this module only narrows the candidate set
// in SQL (hard filters on stored attributes, plus a token prefilter that is a
// strict superset of what the scorer could match) and maps rows.

// Past this age the table is treated as stale and the live walk answers instead.
// The sync rotates through every scope roughly daily; three days tolerates a
// missed night without serving a tree that old.
export const DOCS_TABLE_MAX_AGE_MS = 3 * 24 * 3600 * 1000;
// Rows pulled per query. PostgREST pages at 1000, so this is five round trips at
// worst; past it the answer says so rather than ranking a silent sample.
export const DOCS_TABLE_MAX_ROWS = 5000;

export type SyncState = { last_completed_at?: string | null; complete?: boolean | null; file_count?: number | null } | null | undefined;

export function tableIsFresh(state: SyncState, nowMs: number): boolean {
  if (!state?.last_completed_at) return false;
  const at = Date.parse(state.last_completed_at);
  return Number.isFinite(at) && nowMs - at < DOCS_TABLE_MAX_AGE_MS;
}

// Tokens come from norm(), which keeps characters like "#", "%" and ",". Those
// are not safe inside a PostgREST or=() filter, and ilike would treat "%" and
// "_" as wildcards. Keeping letters and digits only yields a pattern that matches
// a superset of what the scorer's includes() can match: the scorer compares
// against a string whose separators became spaces, and a separator-free token can
// only sit inside one run of letters and digits of the raw name.
export function safeTokens(tokens: string[]): string[] {
  const out = new Set<string>();
  for (const t of tokens) {
    const c = String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (c) out.add(c);
  }
  return [...out];
}

export type DocQuery = {
  projectPrefix: string;
  tokens: string[];
  docType?: string | null;       // canonical, already normalised
  discipline?: string | null;    // canonical code, already normalised
  // Also return rows the index has NOT labelled with the type / discipline
  // asked for (label is null). See unlabelledFor.
  keepUnlabelled?: boolean;
  offset?: number;
  limit?: number;
};

const SELECT =
  "item_id,scope,library,folder_path,name,ext,web_url,modified_at," +
  "area,doc_type,discipline,design_phase,set_name,sheet_no,derived_from";

export function buildDocumentsQuery(q: DocQuery): string {
  const parts = [
    `select=${SELECT}`,
    `project_prefix=eq.${encodeURIComponent(q.projectPrefix.toLowerCase().trim())}`,
  ];
  // Each entry is one OR-group; the groups are ANDed. One group can go out as
  // a plain `or=`, several need `and=(or(..),or(..))`.
  const groups: string[] = [];
  const label = (col: string, v: string) => {
    if (q.keepUnlabelled) groups.push(`${col}.eq.${encodeURIComponent('"' + v.replace(/["\\]/g, "") + '"')},${col}.is.null`);
    else parts.push(`${col}=eq.${encodeURIComponent(v)}`);
  };
  if (q.docType) label("doc_type", q.docType);
  if (q.discipline) label("discipline", q.discipline);
  const toks = safeTokens(q.tokens);
  if (toks.length) {
    // `scope` only carries searchable words for library rows (the client or project
    // folder name). On a project row it is the project number, and matching it
    // would pull in the whole project for a query that merely names it.
    groups.push(toks.flatMap((t) => [
      `name.ilike.*${t}*`, `folder_path.ilike.*${t}*`, `and(scope.like.lib:*,scope.ilike.*${t}*)`,
    ]).join(","));
  }
  if (groups.length === 1) parts.push(`or=(${groups[0]})`);
  else if (groups.length > 1) parts.push(`and=(${groups.map((g) => `or(${g})`).join(",")})`);
  // Deterministic paging: item_id is unique, so offset pages never overlap.
  parts.push("order=item_id");
  parts.push(`limit=${q.limit ?? 1000}`);
  parts.push(`offset=${q.offset ?? 0}`);
  return "pms_documents_v?" + parts.join("&");
}

// Which of the labels a caller filtered on this row does NOT carry. About half
// of indexed files have no doc_type and four in ten no discipline (2026-12-01),
// because both are read off folder and file names. As a strict filter that hid
// those files without a word; find_document now keeps them, after the labelled
// matches, and says which label is missing.
export function unlabelledFor(
  row: { doc_type?: string | null; discipline?: string | null } | null | undefined,
  want: { docType?: string | null; discipline?: string | null },
): string[] {
  if (!row) return [];
  const out: string[] = [];
  if (want.docType && !row.doc_type) out.push("docType");
  if (want.discipline && !row.discipline) out.push("discipline");
  return out;
}

// A library row's folder_path is relative to its TOP folder, which is named for
// the client or project and only survives in `scope` ("lib:Proposals/<folder>").
// Put it back, so the scorer sees the same words a person would.
export function fullFolderPath(row: { scope?: string | null; folder_path?: string | null }): string {
  const rel = String(row.folder_path || "");
  const scope = String(row.scope || "");
  if (!scope.startsWith("lib:")) return rel || "/";
  const top = scope.slice(scope.indexOf("/") + 1);
  return !rel || rel === "/" ? top : `${top}/${rel}`;
}

export type TableFile = {
  itemId: string; name: string; library: string; folderPath: string;
  webUrl: string | null; modified: string | null; size: number; ext: string;
};
export function rowToFile(row: any): TableFile {
  return {
    itemId: String(row.item_id),
    name: String(row.name || ""),
    library: String(row.library || ""),
    folderPath: fullFolderPath(row),
    webUrl: row.web_url ?? null,
    modified: row.modified_at ?? null,
    size: 0,
    ext: String(row.ext || "").toLowerCase(),
  };
}

// A project can keep its files under ANOTHER number on the network drive
// (project.driveNumber, e.g. a package filed in the .00 project's folder).
// The number to look under as well, lower case, or null when the project
// names none or names its own.
export function otherDriveNumber(p: { projectNumber?: string | null; driveNumber?: string | null } | null | undefined): string | null {
  const own = String(p?.projectNumber || "").toLowerCase().trim();
  const dn = String(p?.driveNumber || "").toLowerCase().trim();
  return dn && dn !== own ? dn : null;
}

// The same number, but only when NO live project carries it: the drive folder
// belongs to no PMS record of its own (the base ".00" job was never a record,
// only its ".01" add-service is). Then this project is the one that indexes
// the folder and answers for it. An archived record does not count as an
// owner: the file index skips archived projects.
export function unownedDriveNumber(
  p: { projectNumber?: string | null; driveNumber?: string | null } | null | undefined,
  all: Array<{ projectNumber?: string | null; archived?: boolean }>,
): string | null {
  const dn = otherDriveNumber(p);
  if (!dn) return null;
  const owned = (all || []).some((x) => !x?.archived && String(x?.projectNumber || "").toLowerCase().trim() === dn);
  return owned ? null : dn;
}

// The files that other number adds to a search: DRIVE files only (az: ids).
// Its SharePoint files belong to that project alone, and a file already in the
// list is not repeated.
export function driveFilesToAdd<T extends { itemId: string }>(have: T[], extra: T[]): T[] {
  const seen = new Set((have || []).map((f) => String(f.itemId)));
  const out: T[] = [];
  for (const f of extra || []) {
    const id = String(f?.itemId || "");
    if (!id.startsWith("az:") || seen.has(id)) continue;
    seen.add(id); out.push(f);
  }
  return out;
}

// A folder an admin linked to a record in drive discovery (azureLinkedFolder):
// which record a number means, and whether a linked folder may be read as
// that record's own.
// The live record with this number, compared without case: callers pass the
// number lower-cased (the file index's scope) and records store it as typed.
// A comparison by exact text found nothing, so no link was ever followed.
export function liveRecordForNumber<T extends { projectNumber?: string | null; archived?: boolean }>(num: string, all: T[]): T | null {
  const want = String(num || "").toLowerCase().trim();
  if (!want) return null;
  return (all || []).find((x) => !x?.archived && String(x?.projectNumber || "").toLowerCase().trim() === want) ?? null;
}
// A linked folder is read as the record's own unless its name starts with the
// number of ANOTHER live record: that record indexes the folder itself, and
// one folder indexed by two records flips between them (rows are keyed by
// file). Such a project points at the folder with project.driveNumber instead.
export function linkedFolderIsFree(
  folderName: string, ownNumber: string,
  all: Array<{ projectNumber?: string | null; archived?: boolean }>,
): boolean {
  const name = String(folderName || "").toLowerCase().trim();
  const own = String(ownNumber || "").toLowerCase().trim();
  if (!name) return false;
  return !(all || []).some((x) => {
    const n = String(x?.projectNumber || "").toLowerCase().trim();
    return !x?.archived && n && n !== own && name.startsWith(n);
  });
}
