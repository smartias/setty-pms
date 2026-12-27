// Company names in the Global Directory (pms_clients). A company can carry a
// legal name (client.legalName) and a list of other names people use for it
// (client.aka, e.g. "SCA" for the School Construction Authority). The PMS
// edits both in the directory form; these helpers let the connector's company
// and contact lookups find a firm by any of them. Mirrors companySquash /
// companyOtherNames in SettyPMS.html.
const LEGAL_SUFFIXES = /\b(incorporated|corporation|company|limited|pllc|llc|llp|lp|inc|corp|co|ltd|pc|dpc|pa|plc)\b/g;

// "Perkins & Will, Inc." and "Perkins+Will" both become "perkinsandwill".
export function companySquash(name) {
  return String(name || "").toLowerCase()
    .replace(/[&+]/g, " and ")
    .replace(/\b([a-z])\.(?=[a-z]\.|\s|,|$)/g, "$1")
    .replace(LEGAL_SUFFIXES, " ")
    .replace(/[^a-z0-9]+/g, "");
}

// The legal name and AKAs that differ from the company's own name, no repeats.
export function companyOtherNames(c) {
  const out = [];
  const own = companySquash(c && c.name);
  const add = (v) => {
    const t = String(v || "").trim();
    if (t && companySquash(t) !== own && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t);
  };
  if (c) { add(c.legalName); (Array.isArray(c.aka) ? c.aka : []).forEach(add); }
  return out;
}

// How well a query fits a company: 3 = its name or another name exactly
// (spelling aside), 2 = one starts with it, 1 = one contains it, 0 = no match.
export function companyQueryRank(c, query) {
  const q = String(query || "").toLowerCase().trim();
  if (!q || !c) return 0;
  const names = [c.name, ...companyOtherNames(c)].map((v) => String(v || "").toLowerCase().trim()).filter(Boolean);
  const qs = companySquash(q);
  if (names.some((v) => v === q || (qs && companySquash(v) === qs))) return 3;
  if (names.some((v) => v.startsWith(q))) return 2;
  return names.some((v) => v.includes(q)) ? 1 : 0;
}

// The other name a query matched when the company's own name did not contain it.
export function companyMatchedAlias(c, query) {
  const q = String(query || "").toLowerCase().trim();
  if (!q || !c || String(c.name || "").toLowerCase().includes(q)) return "";
  const qs = companySquash(q);
  return companyOtherNames(c).find((a) => a.toLowerCase().includes(q) || (qs && companySquash(a) === qs)) || "";
}

// Every lowercase key a project's prime / client text could use for this firm.
export function companyNameKeys(c) {
  const keys = new Set();
  for (const v of [c && c.name, ...companyOtherNames(c)]) {
    const t = String(v || "").toLowerCase().trim();
    if (t) { keys.add(t); const s = companySquash(t); if (s) keys.add("~" + s); }
  }
  return [...keys];
}

// The directory company a name refers to: exact, then spelling aside, then one
// of its other names. null when none.
export function findCompanyByName(clients, name) {
  const n = String(name || "").toLowerCase().trim();
  if (!n) return null;
  const list = (clients || []).filter((c) => c && c.name);
  const ns = companySquash(n);
  return list.find((c) => String(c.name).toLowerCase().trim() === n)
    || list.find((c) => ns && companySquash(c.name) === ns)
    || list.find((c) => ns && companyOtherNames(c).some((a) => companySquash(a) === ns))
    || null;
}
