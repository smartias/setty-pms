// Links from the Monday email straight to an RFI or submittal in the PMS
// (Sara, 2026-12-30). The page opens "#project:<id>:rfi:<number>" on that
// project with the item's window up (SettyPMS.html, initial-view parsing).
// Pure: digestLinks.test.mjs (repo root) checks it.

export function caItemUrl(pmsUrl: string, projectId: unknown, type: "rfi" | "submittal", number: unknown): string | undefined {
  const id = String(projectId ?? "").trim(), n = String(number ?? "").trim();
  if (!id || !n || /[\s"'<>#]/.test(id)) return undefined;
  return `${pmsUrl}#project:${id}:${type}:${encodeURIComponent(n)}`;
}
