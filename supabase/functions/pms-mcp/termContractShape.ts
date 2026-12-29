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

// The text list_term_contracts' `query` is matched against: the contract's own
// name, client, number and description, plus its contacts' names and emails,
// so "which contract is Andrew Brennan on" finds it.
export function termContractSearchText(entry: any): string {
  const contacts = termContractContacts(entry).flatMap((c) => [c.name, c.email]);
  return [entry?.name, entry?.client, entry?.contractNumber, entry?.description, ...contacts]
    .map(text).filter(Boolean).join(" ").toLowerCase();
}
