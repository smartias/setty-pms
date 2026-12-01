# Retired edge functions

Three functions that were deployed by hand from the Supabase dashboard and are
no longer used. Their source is kept here so they can be deleted from the
project without losing it. Nothing in this folder is built or deployed:
`supabase/config.toml` does not list them, and the GitHub integration only
handles the functions it lists.

| Function | What it was | Last deployed | Called by |
|---|---|---|---|
| `pms-backfill` | One-time job (June 2026): decompressed `body_html_compressed` into `body_text` for filed emails. | 2026-06-18, v13 | nothing |
| `graph-status` | Diagnostic: checked the connector's app-only Graph sign-in could list the SharePoint site's libraries. Gated by a fixed key in the URL. | 2026-09-06, v14 | nothing |
| `pdf-render-test` | Probe (June 2026): checked PDFium (WASM) could render a PDF page to PNG inside an edge function. Gated by a fixed key in the URL; fetched any PDF URL it was given. | 2026-06-18, v13 | nothing |

Checked 2026-12-01: no page, workflow, cron job or function in either repo
calls them, and the edge logs show no calls in the last day.

The fixed URL keys in `graph-status` and `pdf-render-test` are replaced with
`<redacted>` below. While those two stay deployed, anyone holding the old key
can call them (`graph-status` lists the site's library names; `pdf-render-test`
fetches a URL from the server), which is the main reason to delete them.

To delete one: Supabase dashboard, Edge Functions, the function, Delete. Or
`supabase functions delete <name> --project-ref khxmgjilwhdguuepbhne`.
