// termContractShape.ts: the parts of a Term Contracts entry (pms_meta,
// `termContracts`) that list_term_contracts hands to a chat.
//
// An entry's Points of Contact (`contacts`) are edited on the PMS Term
// Contracts page (POCSection) and start as the pursuit's contacts when an
// awarded pursuit is moved there. Each is { id, name, title, email, phone }.
// Tests: termContractShape.test.mjs.

const text = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v)).trim();

export type TermContractContact = { name: string; title?: string; email?: string; phone?: string };

// The entry's contacts as the tool returns them: name first, then only the
// fields that hold something. A row with no name and no email is left out
// (the form cannot save one, but the list is hand-editable JSON). The page's
// own row ids are not returned: a chat has no use for them.
export function termContractContacts(entry: any): TermContractContact[] {
  const list = Array.isArray(entry?.contacts) ? entry.contacts : [];
  const out: TermContractContact[] = [];
  for (const c of list) {
    if (!c || typeof c !== "object") continue;
    const name = text(c.name), email = text(c.email);
    if (!name && !email) continue;
    const title = text(c.title), phone = text(c.phone);
    out.push({
      name: name || email,
      ...(title ? { title } : {}),
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
    });
  }
  return out;
}

// Who the contract is with. `client` is the firm Setty's contract is with; the
// entry's settyRole says whether that is the agency itself ("prime") or another
// prime Setty works under ("sub", with the agency in its own field). Entries
// saved before 2026-12-29 have no role: prime and agency are then not claimed.
export function termContractParties(entry: any): { settyRole: string | null; client: string | null; prime: string | null; agency: string | null } {
  const role = entry?.settyRole === "prime" || entry?.settyRole === "sub" ? entry.settyRole : null;
  const client = text(entry?.client) || null, agency = text(entry?.agency) || null;
  return {
    settyRole: role,
    client,
    prime: role === "sub" ? client : role === "prime" ? "Setty" : null,
    agency: role === "sub" ? agency : role === "prime" ? client : null,
  };
}

// The text list_term_contracts' `query` is matched against: the contract's own
// name, client, agency, number and description, plus its contacts' names and emails,
// so "which contract is Andrew Brennan on" finds it.
export function termContractSearchText(entry: any): string {
  const contacts = termContractContacts(entry).flatMap((c) => [c.name, c.email]);
  return [entry?.name, entry?.client, entry?.agency, entry?.contractNumber, entry?.description, ...contacts]
    .map(text).filter(Boolean).join(" ").toLowerCase();
}
