// currentSet.ts — the transmittal-register FOLD, extracted so it is defined once.
//
// "What is the current set?" is answered by folding pms_filing_log rows tagged
// operation = 'transmittal-generated' into one entry per sheet at its most recent
// issuance. That fold is subtle (issue-date precedence, first-sighting-wins,
// discipline-from-prefix, non-drawing rejection) and it must give the SAME answer
// in two places: the MCP connector (index.ts, Deno) and the "Current Set" panel in
// SettyPMS.html (browser). This module is the single source for the connector.
//
// The browser cannot import a Deno .ts, so a mirror lives in ../../../currentSetFold.js
// and composeCurrentSet.test.mjs imports BOTH and asserts identical output on the real
// register fixtures — the same drift guard setty-docx.js uses. Any change here must
// be mirrored there or that test fails (run it by hand; there is no CI).

// When was this set ISSUED, as opposed to when the record was filed?
//
// created_at is a filing timestamp. It equals the issue date only when the set
// was logged the day it went out. Saving an OLD folder through the transmittal
// tool stamps today, and that is exactly how Tabler ended up reporting a
// year-superseded Bulletin #1 as current.
//
// Precedence, most to least trustworthy:
//   1. files.issuedAt   — someone stated the issue date explicitly.
//   2. the set folder's leading date — what the set is called.
//   3. created_at       — last resort, may be a filing timestamp.
export function registerIssueDate(row: any): string {
  const explicit = row?.files?.issuedAt;
  if (explicit) return String(explicit).slice(0, 10);
  const named = /^\s*(\d{4})[-_](\d{2})[-_](\d{2})/.exec(String(row?.files?.milestoneName || ""));
  if (named) return `${named[1]}-${named[2]}-${named[3]}`;
  // created_at is UTC; slicing it directly stamps an evening-ET filing with the
  // NEXT day's date, which can outrank a genuinely newer same-day set. The firm
  // operates in Eastern time, so the filing DAY is the ET calendar day.
  const d = new Date(String(row?.created_at || ""));
  if (!isNaN(d.getTime())) return d.toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return String(row?.created_at || "").slice(0, 10);
}
// Which of the three it used, so a caller can judge the answer.
export function registerIssueDateSource(row: any): string {
  if (row?.files?.issuedAt) return "stated issue date";
  if (/^\s*\d{4}[-_]\d{2}[-_]\d{2}/.test(String(row?.files?.milestoneName || ""))) return "set folder name";
  return "filing timestamp (may not be the issue date)";
}

export const sheetsOf = (row: any): any[] => Array.isArray(row?.files?.sheets) ? row.files.sheets : [];

// Prepare raw register rows for the fold: drop the marked-superseded trail rows
// (a corrected set leaves its old record behind rather than deleting it), then
// order NEWEST-ISSUE-FIRST so the first sighting of a sheet number is current.
// This mirrors what transmittalRows() does in index.ts before calling the fold.
export function prepareRegisterRows(rows: any[]): any[] {
  return (Array.isArray(rows) ? rows : [])
    .filter((r: any) => r?.files?.superseded !== true)
    // Same-issue-date rows tiebreak on created_at then id, so the fold is
    // deterministic regardless of the fetch order a caller happened to use —
    // first-sighting-wins makes ordering outcome-affecting, and the connector
    // and the panel previously fetched with different orderings.
    .sort((a: any, b: any) =>
      registerIssueDate(b).localeCompare(registerIssueDate(a)) ||
      String(b?.created_at || "").localeCompare(String(a?.created_at || "")) ||
      String(b?.id || "").localeCompare(String(a?.id || "")));
}

// A real sheet number is a discipline prefix and a number: "E221", "M-507",
// "FP301A". The register also holds filename-parsed backfill rows that recorded
// a building SERIES instead ("STTQ-01"), which names no single sheet: both the
// E and the M sheet of a bulletin land on that one key. Folding those in would
// collapse two disciplines onto one row and overstate coverage, so they are
// counted out separately where the caller can see them.
// The optional `.NN` tail is a DOB-NOW filing suffix (e.g. P101.00, PD101.01).
export const SHEET_NO_RE = /^([A-Z]{1,3})[-_ ]?(\d{2,4}[A-Z]?(?:\.\d{1,2})?)$/;

export function canonicalSheet(sheet: any): { sheetNo: string; key: string; discipline: string } | null {
  const raw = String(sheet?.sheetNo || "").toUpperCase().replace(/\s+/g, "");
  const m = SHEET_NO_RE.exec(raw);
  if (!m) return null;
  // The prefix is the only reliable statement of discipline. The register's own
  // `discipline` field is free text that has held "Electrical", "STTQ" and
  // "General" on the same project, depending on which era wrote the row.
  //
  // `key` is the sheet's IDENTITY and strips the DOB-NOW filing suffix: P101,
  // P101.00 and P101.01 are the same physical sheet across filings, and keeping
  // the suffix in the fold key meant a re-filing never superseded its
  // predecessor — both showed as "current". `sheetNo` keeps the suffix for
  // display, so the filing designation is never lost.
  return { sheetNo: m[1] + m[2], key: m[1] + m[2].replace(/\.\d{1,2}$/, ""), discipline: m[1] };
}


// ── Renamed sheets ───────────────────────────────────────────────────────────
// The fold knows a sheet only by its number, so a sheet that was RENUMBERED
// between issuances (ED110 became EM100 on Skyport, 2026-12) looks like a new
// sheet, and its old number stays "current" forever beside it. A person can say
// what replaced what; the answer is recorded in the register in either of two
// places, and read from every row:
//   - files.renames: [{ from: "ED110", to: "EM100" }]   on a register row
//   - sheets[].replaces: "ED110" (or ["ED110", ...])     on the new sheet's entry
// The old sheet drops out of the current set only when the new one is current
// too and was issued later; the pair is reported under `renamed`. Pairs nobody
// has confirmed are only SUGGESTED (`possibleRenames`), never applied.
export function explicitRenames(rows: any[]): Array<{ from: string; to: string }> {
  const out: Array<{ from: string; to: string }> = [];
  const seen = new Set<string>();
  const add = (f: any, t: any) => {
    const a = canonicalSheet({ sheetNo: f }), b = canonicalSheet({ sheetNo: t });
    if (!a || !b || a.key === b.key) return;
    const k = a.key + ">" + b.key;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ from: a.key, to: b.key });
  };
  for (const row of (Array.isArray(rows) ? rows : [])) {
    const list = row?.files?.renames;
    if (Array.isArray(list)) for (const r of list) add(r?.from, r?.to);
    for (const s of sheetsOf(row)) {
      const rep = s?.replaces;
      for (const f of (Array.isArray(rep) ? rep : rep ? [rep] : [])) add(f, s?.sheetNo);
    }
  }
  return out;
}

// Where would a person's "ED110 was renumbered to EM100" be written, and is it
// allowed? One answer for the connector tool and the Current Set panel's
// buttons, so they cannot disagree. Pure: it returns what to PATCH, the caller
// writes it. `rows` are the register rows (newest first) the caller treats as
// issued sets. A pair is written on the newest row that lists the NEW number.
// Refused: not sheet numbers, the same sheet, an old number never issued, a new
// number not issued yet, or an old sheet that is the NEWER of the two (a rename
// points from older to newer, so that is almost certainly a reversed pair).
// undo removes the pair from every row's files.renames (a `replaces` field on a
// sheet entry is not touched).
export function planRenames(rows: any[], pairs: any[], by: string, at: string, undo = false) {
  const results: any[] = [];
  const patches = new Map<string, { id: any; renames: any[] }>();
  const reg = Array.isArray(rows) ? rows : [];
  const listOf = (r: any) => patches.get(String(r.id))?.renames ?? (Array.isArray(r?.files?.renames) ? r.files.renames : []);
  const rowWith = (key: string) => reg.find((r) => sheetsOf(r).some((s: any) => canonicalSheet(s)?.key === key));
  for (const pair of (Array.isArray(pairs) ? pairs : [])) {
    const a = canonicalSheet({ sheetNo: pair?.from }), b = canonicalSheet({ sheetNo: pair?.to });
    const label = `${pair?.from} -> ${pair?.to}`;
    const isPair = (x: any) => canonicalSheet({ sheetNo: x?.from })?.key === a?.key && canonicalSheet({ sheetNo: x?.to })?.key === b?.key;
    if (!a || !b) { results.push({ pair: label, done: false, why: "Not a sheet number (a discipline prefix and a number, like ED110 or EM-100)." }); continue; }
    if (a.key === b.key) { results.push({ pair: label, done: false, why: "Both numbers are the same sheet." }); continue; }
    if (undo) {
      let found = false;
      for (const r of reg) {
        const list = listOf(r);
        const kept = list.filter((x: any) => !isPair(x));
        if (kept.length !== list.length) { found = true; patches.set(String(r.id), { id: r.id, renames: kept }); }
      }
      results.push(found ? { pair: label, done: true, undone: true }
        : { pair: label, done: false, why: "No recorded rename for that pair (one written on a sheet entry's 'replaces' field cannot be removed here)." });
      continue;
    }
    const oldRow = rowWith(a.key), newRow = rowWith(b.key);
    if (!oldRow) { results.push({ pair: label, done: false, why: `${a.sheetNo} was never issued in a recorded set, so there is nothing to replace.` }); continue; }
    if (!newRow) { results.push({ pair: label, done: false, why: `${b.sheetNo} has not been issued in a recorded set yet. Record the rename after the set that introduces it is logged.` }); continue; }
    if (registerIssueDate(oldRow) > registerIssueDate(newRow)) {
      results.push({ pair: label, done: false, why: `${a.sheetNo} was issued ${registerIssueDate(oldRow)}, after ${b.sheetNo} (${registerIssueDate(newRow)}). A rename points from an older sheet to a newer one: is the pair reversed?` });
      continue;
    }
    const list = listOf(newRow);
    if (list.some(isPair)) { results.push({ pair: label, done: true, alreadyRecorded: true }); continue; }
    patches.set(String(newRow.id), { id: newRow.id, renames: [...list, { from: a.sheetNo, to: b.sheetNo, by, at }] });
    results.push({ pair: label, done: true, recordedOn: newRow.files?.milestoneName ?? null });
  }
  return { results, patches: [...patches.values()] };
}

// Titles are compared as letters and digits only. Short or generic ones
// ("PLANS") say nothing, so they never produce a suggestion.
const titleKey = (t: any) => String(t ?? "").toUpperCase().replace(/[^A-Z0-9]+/g, "");
const MIN_TITLE_KEY = 8;


// Specification sections. A set usually goes out with its specs, and the
// transmittal tool records each section as a register row entry with
// kind:"spec" and the CSI MasterFormat number in sheetNo — "16010" (1995,
// five digits) or "23 05 00" / "230500" (2004+, three pairs, optional ".NN"
// suffix). They are folded like sheets (first sighting wins) but kept APART:
// a section is not a sheet, so it never lands in the discipline groups, the
// sheet counts, or the "unusable" list, and "16010" can never collide with a
// sheet key. An explicit kind:"drawing" wins over the number pattern, so a
// row someone corrected by hand is respected.
export function canonicalSpec(sheet: any): { section: string; key: string; division: number | null } | null {
  const kind = String(sheet?.kind || "").toLowerCase();
  if (kind === "drawing") return null;
  const raw = String(sheet?.sheetNo || "").trim().replace(/\s+/g, " ");
  const compact = raw.replace(/[ _]/g, "");
  let m = /^(\d{2})(\d{2})(\d{2})(?:\.(\d{2}))?$/.exec(compact);
  if (m) {
    return { section: `${m[1]} ${m[2]} ${m[3]}` + (m[4] ? "." + m[4] : ""), key: "SPEC:" + compact, division: Number(m[1]) };
  }
  m = /^(\d{5})$/.exec(compact);
  if (m) return { section: m[1], key: "SPEC:" + m[1], division: Number(m[1].slice(0, 2)) };
  // Recorded as a spec but the number is not a CSI shape: still a spec, keyed
  // on the text it carries, so it is listed rather than lost.
  if (kind === "spec" && raw) return { section: raw, key: "SPEC:" + raw.toUpperCase(), division: null };
  return null;
}
// Sections sort by their digits; "23 05 00.13" after "23 05 00".
export const specRank = (section: any): number => Number(String(section || "").replace(/[^0-9]/g, "").padEnd(8, "0")) || 0;

// pms_filing_log.sp_folder_url is stored DECODED (a set named "Addendum #2"
// carries a literal '#', and milestone folders are named "50% CD"/"100% CD").
// A raw href truncates at the '#', and encoding spaces BEFORE '%' turns
// "100% CD" into the invalid escape "100%%20CD" — so '%' must go first. Graph
// webUrls arrive pre-encoded and must NOT pass through this.
export const encodeSpUrl = (u: any): string | null =>
  u ? String(u).replace(/%/g, "%25").replace(/ /g, "%20").replace(/#/g, "%23") : null;

// Conventional AEC set order, not alphabetical: a PM scanning a set expects
// mechanical before electrical. Anything unrecognised sorts last, alphabetically.
export const DISCIPLINE_ORDER = ["G", "M", "MS", "P", "FP", "FA", "E", "ES", "T", "TS", "EN"];
export const DISCIPLINE_NAME: Record<string, string> = {
  G: "General", M: "Mechanical", MS: "Mechanical Site", P: "Plumbing",
  FP: "Fire Protection", FA: "Fire Alarm", E: "Electrical", ES: "Electrical Site",
  T: "Technology", TS: "Technology Security", EN: "Energy",
};
export const disciplineRank = (d: string) => {
  const i = DISCIPLINE_ORDER.indexOf(d);
  return i === -1 ? DISCIPLINE_ORDER.length : i;
};
// Sheets sort NUMERICALLY within a discipline. A plain string sort puts E1000
// before E221, which reads as a renumbered set to anyone scanning the list.
export const sheetRank = (no: string) => {
  const m = SHEET_NO_RE.exec(no);
  return m ? Number(String(m[2]).replace(/[A-Z]$/, "")) : 0;
};

// What did a set CHANGE? Each of the set's sheets against the fold of
// everything issued BEFORE it: never seen -> new; seen at a different revision
// label -> revised; seen at the same label -> reissued. Labels are compared for
// EQUALITY only — revision schemes change mid-project (A/B/C then 2,3,6,13), so
// ordering labels is meaningless but "did it move?" is not. priorRows must be
// prepared (superseded dropped, newest-issue-first) and must NOT contain the
// set being diffed. Series keys that name no single sheet ("STTQ-01") cannot be
// diffed and are counted out where the caller can see them.
export function setDelta(setSheets: any[], priorRows: any[]) {
  const prevBySheet = new Map<string, any>();
  const prevBySection = new Map<string, any>();
  for (const row of (Array.isArray(priorRows) ? priorRows : [])) {
    for (const s of sheetsOf(row)) {
      const sp = canonicalSpec(s);
      if (sp) {
        if (!prevBySection.has(sp.key)) prevBySection.set(sp.key, { revision: s?.revision ?? null, issuedIn: row?.files?.milestoneName || null });
        continue;
      }
      const c = canonicalSheet(s);
      if (c && !prevBySheet.has(c.key)) {
        prevBySheet.set(c.key, { revision: s?.revision ?? null, issuedIn: row?.files?.milestoneName || null });
      }
    }
  }
  const newSheets: string[] = [];
  const revised: any[] = [];
  const reissued: string[] = [];
  // Specification sections diffed the same way, reported apart.
  const newSections: string[] = [];
  const revisedSections: any[] = [];
  const reissuedSections: string[] = [];
  let unkeyable = 0;
  const seen = new Set<string>();
  for (const s of (Array.isArray(setSheets) ? setSheets : [])) {
    const sp = canonicalSpec(s);
    if (sp) {
      if (seen.has(sp.key)) continue;
      seen.add(sp.key);
      const prev = prevBySection.get(sp.key);
      if (!prev) newSections.push(sp.section);
      else if (String(prev.revision ?? "") !== String(s?.revision ?? "")) {
        revisedSections.push({ section: sp.section, from: prev.revision ?? null, to: s?.revision ?? null, previouslyIn: prev.issuedIn });
      } else reissuedSections.push(sp.section);
      continue;
    }
    const c = canonicalSheet(s);
    if (!c) { unkeyable++; continue; }
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    const prev = prevBySheet.get(c.key);
    if (!prev) newSheets.push(c.sheetNo);
    else if (String(prev.revision ?? "") !== String(s?.revision ?? "")) {
      revised.push({ sheet: c.sheetNo, from: prev.revision ?? null, to: s?.revision ?? null, previouslyIn: prev.issuedIn });
    } else reissued.push(c.sheetNo);
  }
  return {
    newSheets, revised, reissued, unkeyable, priorSheetsKnown: prevBySheet.size,
    specs: { newSections, revised: revisedSections, reissued: reissuedSections, priorSectionsKnown: prevBySection.size },
  };
}

// Fold register rows (NEWEST-ISSUE-FIRST — call prepareRegisterRows first) into
// one entry per sheet at its most recent issuance, grouped by discipline. The
// first sighting of a sheet number wins; every later sighting is superseded.
// Do NOT re-sort by revision LABEL: the scheme changes mid-project (A/B/C, then
// 2, 3, 6, 13), so a label sort returns the superseded sheet.
export function composeCurrentSet(rows: any[]) {
  const current = new Map<string, any>();
  const specCurrent = new Map<string, any>();
  const unusable: any[] = [];
  const sourceSets = new Map<string, any>();
  let supersededCount = 0;
  let supersededSpecCount = 0;

  for (const row of rows) {
    const issueDate = registerIssueDate(row);
    const setName = row?.files?.milestoneName || null;
    const transmittalNumber = row?.files?.transmittalNumber || null;
    for (const s of sheetsOf(row)) {
      // A specification section folds on its own key and never touches the
      // sheet groups. It still counts toward the set it came from.
      const sp = canonicalSpec(s);
      if (sp) {
        if (specCurrent.has(sp.key)) { supersededSpecCount++; continue; }
        specCurrent.set(sp.key, {
          section: sp.section,
          division: sp.division,
          // For a spec the register's discipline is set by the transmittal tool
          // from the CSI division, so unlike a sheet's it is worth carrying.
          discipline: String(s?.discipline || "").trim() || null,
          title: String(s?.title || "").replace(/\s+/g, " ").trim() || null,
          revision: s?.revision ?? null,
          revisionDate: s?.revisionDate ?? null,
          filename: s?.filename ?? null,
          issuedIn: setName,
          transmittalNumber,
          issueDate,
          backfilled: row?.files?.backfilled === true,
          folderUrl: encodeSpUrl(row?.sp_folder_url),
          webUrl: s?.webUrl ?? null,
        });
        const key = `${issueDate}|${setName ?? ""}`;
        let ss = sourceSets.get(key);
        if (!ss) {
          ss = { setName, issueDate, transmittalNumbers: new Set<string>(), currentSheets: 0, currentSpecs: 0 };
          sourceSets.set(key, ss);
        }
        ss.currentSpecs++;
        if (transmittalNumber) ss.transmittalNumbers.add(transmittalNumber);
        continue;
      }
      const c = canonicalSheet(s);
      if (!c) {
        unusable.push({
          recordedAs: s?.sheetNo ?? null,
          filename: s?.filename ?? null,
          fromSet: setName,
          transmittalNumber,
        });
        continue;
      }
      if (current.has(c.key)) { supersededCount++; continue; }
      current.set(c.key, {
        sheetNo: c.sheetNo,
        discipline: c.discipline,
        title: String(s?.title || "").replace(/\s+/g, " ").trim() || null,
        revision: s?.revision ?? null,
        revisionDate: s?.revisionDate ?? null,
        issuedIn: setName,
        transmittalNumber,
        issueDate,
        // A backfilled row is a set reconstructed after the fact, not a live
        // send. It is still authoritative, but the difference matters to anyone
        // auditing where a sheet's current revision came from.
        backfilled: row?.files?.backfilled === true,
        folderUrl: encodeSpUrl(row?.sp_folder_url),
        // Phase 2: the file's own Graph webUrl when the register captured it
        // (new sends and backfilled rows). Null falls back to the set folder.
        webUrl: s?.webUrl ?? null,
      });
      const key = `${issueDate}|${setName ?? ""}`;
      let ss = sourceSets.get(key);
      if (!ss) {
        ss = { setName, issueDate, transmittalNumbers: new Set<string>(), currentSheets: 0, currentSpecs: 0 };
        sourceSets.set(key, ss);
      }
      ss.currentSheets++;
      if (transmittalNumber) ss.transmittalNumbers.add(transmittalNumber);
    }
  }

  // Confirmed renames: the old number leaves the current set when its
  // replacement is current and was issued later (or in a later set the same day).
  const renames = explicitRenames(rows);
  const renamed: any[] = [];
  for (const r of renames) {
    const old = current.get(r.from), nu = current.get(r.to);
    if (!old || !nu) continue;
    if (String(old.issueDate) > String(nu.issueDate)) continue;
    if (old.issueDate === nu.issueDate && old.issuedIn === nu.issuedIn) continue; // one set holds both: deliberate
    current.delete(r.from);
    const ss = sourceSets.get(`${old.issueDate}|${old.issuedIn ?? ""}`);
    if (ss && ss.currentSheets > 0) ss.currentSheets--;
    renamed.push({
      from: old.sheetNo, to: nu.sheetNo, fromTitle: old.title, toTitle: nu.title,
      fromLastIssuedIn: old.issuedIn, replacedIn: nu.issuedIn, replacedOn: nu.issueDate,
    });
  }

  // Suggestions: a sheet that first appeared in its latest issuance, and an
  // older current sheet in the same discipline family (same first letter) that
  // carries the same title. Never applied; a person confirms.
  const firstSeen = new Map<string, string>();
  for (const row of rows) {
    const d = registerIssueDate(row);
    for (const s of sheetsOf(row)) {
      const c = canonicalSheet(s);
      if (!c) continue;
      const have = firstSeen.get(c.key);
      if (have === undefined || d < have) firstSeen.set(c.key, d);
    }
  }
  const named = new Set<string>();
  for (const r of renames) { named.add(r.from); named.add(r.to); }
  const keyOf = (sheetNo: string) => canonicalSheet({ sheetNo })?.key ?? sheetNo;
  const possibleRenames: any[] = [];
  const now = [...current.values()];
  for (const n of now) {
    const nk = keyOf(n.sheetNo);
    const tk = titleKey(n.title);
    if (named.has(nk) || tk.length < MIN_TITLE_KEY || firstSeen.get(nk) !== n.issueDate) continue;
    for (const o of now) {
      const ok = keyOf(o.sheetNo);
      if (ok === nk || named.has(ok) || !(String(o.issueDate) < String(n.issueDate))) continue;
      if (o.discipline[0] !== n.discipline[0] || titleKey(o.title) !== tk) continue;
      possibleRenames.push({
        from: o.sheetNo, to: n.sheetNo, fromTitle: o.title, toTitle: n.title,
        fromLastIssuedIn: o.issuedIn, toIssuedIn: n.issuedIn,
        because: "same title, new number, old sheet not reissued",
      });
    }
  }
  possibleRenames.sort((a, b) => String(a.to).localeCompare(String(b.to)) || String(a.from).localeCompare(String(b.from)));

  const all = [...current.values()].sort((a, b) =>
    disciplineRank(a.discipline) - disciplineRank(b.discipline) ||
    a.discipline.localeCompare(b.discipline) ||
    sheetRank(a.sheetNo) - sheetRank(b.sheetNo) ||
    a.sheetNo.localeCompare(b.sheetNo));

  const disciplines: any[] = [];
  for (const s of all) {
    let d = disciplines[disciplines.length - 1];
    if (!d || d.discipline !== s.discipline) {
      d = {
        discipline: s.discipline,
        name: DISCIPLINE_NAME[s.discipline] || s.discipline,
        sheetCount: 0,
        sheets: [],
      };
      disciplines.push(d);
    }
    d.sheetCount++;
    // The grouping already states the discipline, so it is left off each sheet:
    // repeating it 190 times is pure response weight.
    const sheet = { ...s };
    delete sheet.discipline;
    d.sheets.push(sheet);
  }

  const specifications = [...specCurrent.values()].sort((a, b) =>
    specRank(a.section) - specRank(b.section) || String(a.section).localeCompare(String(b.section)));

  return {
    disciplines,
    sheetCount: all.length,
    supersededCount,
    // Sheets a person said were renumbered (see explicitRenames): the old number
    // is left out of `disciplines`. `possibleRenames` are unconfirmed suggestions.
    renamed,
    renamedCount: renamed.length,
    possibleRenames,
    // Specification sections at their most recent issuance, in section order.
    specifications,
    specCount: specifications.length,
    supersededSpecCount,
    sourceSets: [...sourceSets.values()]
      .sort((a, b) => String(b.issueDate).localeCompare(String(a.issueDate)))
      .map((s) => ({ ...s, transmittalNumbers: [...s.transmittalNumbers].sort() })),
    unusable,
  };
}
