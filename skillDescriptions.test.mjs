// A skill's `description` may be at most 1,024 characters: Claude's skill
// upload refuses a longer one (three were refused on 2026-12-30). The limit
// counts the text as YAML reads it, so a folded block (`description: >`)
// counts its line breaks as one space each and not its indentation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILLS = join(fileURLToPath(new URL(".", import.meta.url)), ".claude", "skills");
const MAX_DESCRIPTION = 1024;
const MAX_NAME = 64;

// Reads `name` and `description` from the front matter: a value on the key's
// own line, or a `>` / `|` block of indented lines under it.
function frontMatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return null;
  const out = {};
  const lines = m[1].split("\n");
  for (let i = 0; i < lines.length; i++) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let value = kv[2];
    if (/^[>|][+-]?$/.test(value)) {
      const block = [];
      while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === "")) {
        block.push(lines[++i].trim());
      }
      value = block.join(" ");
    }
    out[kv[1]] = value.trim().replace(/^(["'])([\s\S]*)\1$/, "$2");
  }
  return out;
}

const skills = readdirSync(SKILLS, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

test("there are skills to check", () => {
  assert.ok(skills.length >= 8, `found ${skills.length}`);
});

test("the reader handles a folded block and a one-line value", () => {
  assert.equal(frontMatter("---\nname: a\ndescription: >\n  one\n  two\n---\n").description, "one two");
  assert.equal(frontMatter("---\nname: a\ndescription: one two\n---\n").description, "one two");
});

for (const dir of skills) {
  test(`${dir}: name and description fit the upload limits`, () => {
    const text = readFileSync(join(SKILLS, dir, "SKILL.md"), "utf8");
    const fm = frontMatter(text);
    assert.ok(fm, "SKILL.md starts with front matter");
    assert.equal(fm.name, dir, "name matches its folder");
    assert.ok(fm.name.length <= MAX_NAME);
    assert.ok(fm.description, "has a description");
    assert.ok(
      fm.description.length <= MAX_DESCRIPTION,
      `description is ${fm.description.length} characters; the upload limit is ${MAX_DESCRIPTION}. Shorten it.`,
    );
  });
}
