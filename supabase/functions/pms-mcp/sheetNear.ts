// The sheets to offer when a sheet number is not in the drawing index.
// Until 2026-12-31 a miss listed the first twelve sheets of the project in
// index order, which for "M-501" on a job that starts with the architect's set
// was twelve A-sheets. Nearest first: the same number under another prefix
// ("M501" for "M-501.00"), the same discipline letters, then numbers that
// share their leading digits. Offered only; the caller picks.
const up = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9.]/g, "");
const letters = (s: string) => (s.match(/^[A-Z]+/) || [""])[0];
const digits = (s: string) => s.replace(/^[A-Z]+/, "").replace(/\..*$/, "").replace(/\D/g, "").replace(/^0+/, "");

export function nearSheets(all: unknown[], asked: unknown, max = 12): string[] {
  const a = up(asked), al = letters(a), ad = digits(a);
  const seen = new Set<string>();
  const scored: { s: string; score: number; i: number }[] = [];
  (Array.isArray(all) ? all : []).forEach((raw, i) => {
    const s = String(raw ?? "").trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    const u = up(s), l = letters(u), d = digits(u);
    let score = 0;
    if (ad && d === ad) score += 4;
    else if (ad && d && (d.startsWith(ad) || ad.startsWith(d))) score += 2;
    else if (ad.length >= 2 && d.slice(0, 2) === ad.slice(0, 2)) score += 1;
    if (al && l === al) score += 3;
    else if (al && l && l[0] === al[0]) score += 1;
    scored.push({ s, score, i });
  });
  const near = scored.filter((x) => x.score > 0).sort((x, y) => y.score - x.score || x.i - y.i);
  // Nothing alike at all: the first few, so the caller still sees how this
  // project numbers its sheets.
  return (near.length ? near : scored).slice(0, max).map((x) => x.s);
}
