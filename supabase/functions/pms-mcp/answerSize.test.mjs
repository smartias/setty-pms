// The answer-size numbers on pms_mcp_telemetry (answerSize.ts).
//   node --test supabase/functions/pms-mcp/answerSize.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(join(here, "answerSize.ts"), "utf8");
const index = readFileSync(join(here, "index.ts"), "utf8");
const migration = readFileSync(join(here, "../../migrations/20261231110000_telemetry_answer_size.sql"), "utf8");

// The file is plain enough to run once its type notes are taken off.
const js = src
  .replace(/export type [^\n]+\n/g, "")
  .replace(/ as const/g, "")
  .replace(/\((res): any\)/, "($1)")
  .replace(/\): AnswerSize \{/, ") {")
  .replace(/\(row: Record<string, unknown>\): Record<string, unknown> \{/, "(row) {")
  .replace(/const out: Record<string, unknown> =/, "const out =")
  .replace(/\(status: number, body: string\): boolean \{/, "(status, body) {");
const mod = await import("data:text/javascript," + encodeURIComponent(js));
const { answerSize, withoutAnswerSize, isUnknownSizeColumn, ANSWER_SIZE_COLUMNS } = mod;

test("text is counted in characters, pictures are counted and not measured", () => {
  assert.deepEqual(answerSize({ content: [{ type: "text", text: "abcde" }] }), { chars: 5, images: 0 });
  assert.deepEqual(
    answerSize({ content: [{ type: "text", text: "ab" }, { type: "image", data: "x".repeat(9000) }, { type: "image", data: "y" }, { type: "text", text: "c" }] }),
    { chars: 3, images: 2 });
});

test("an answer with no content is unknown, not zero", () => {
  assert.deepEqual(answerSize(undefined), { chars: null, images: null });
  assert.deepEqual(answerSize({}), { chars: null, images: null });
});

test("a database without the columns still gets the row", () => {
  const row = { tool: "x", outcome: "hit", result_chars: 10, result_images: 0 };
  assert.deepEqual(withoutAnswerSize(row), { tool: "x", outcome: "hit" });
  assert.equal(row.result_chars, 10, "the original row is not changed");
  assert.equal(isUnknownSizeColumn(400, "Could not find the 'result_chars' column of 'pms_mcp_telemetry' in the schema cache"), true);
  assert.equal(isUnknownSizeColumn(400, "new row violates check constraint"), false);
  assert.equal(isUnknownSizeColumn(500, "result_chars"), false);
});

test("the wrapper measures what is sent and writes both columns, and the migration adds them", () => {
  for (const c of ANSWER_SIZE_COLUMNS) {
    assert.ok(new RegExp(`add column if not exists ${c} integer`).test(migration), `migration adds ${c}`);
    assert.ok(index.includes(`${c}: size.`), `the telemetry row carries ${c}`);
  }
  const measured = index.indexOf("size = answerSize(res);");
  assert.ok(measured > 0, "the wrapper measures the answer");
  assert.ok(measured > index.indexOf("red.redactionNote ="), "measured after fee redaction");
  assert.ok(/isUnknownSizeColumn\(r\.status, t\)[\s\S]{0,120}post\(withoutAnswerSize\(row\)\)/.test(index), "a refused row is sent again without the new columns");
});

test("no text of an answer is stored", () => {
  assert.ok(!/result_text|result_body|answer_text/.test(migration + index));
});
