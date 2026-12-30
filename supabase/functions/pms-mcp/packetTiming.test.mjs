import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { timedDeps } from "./packetTiming.ts";

const here = new URL(".", import.meta.url);

test("each step logs a start and an end with its time and memory, and its result passes through", async () => {
  const lines = []; let t = 0;
  const deps = timedDeps({
    listFiles: async () => { t += 120; return { files: [1] }; },
    sheetTokens: (x) => { t += 5; return [x]; },
    limit: 3,
  }, { log: (s) => lines.push(s), now: () => t, mem: () => 140 });
  assert.deepEqual(await deps.listFiles(), { files: [1] });
  assert.deepEqual(deps.sheetTokens("M-101"), ["M-101"]);
  assert.equal(deps.limit, 3);
  assert.deepEqual(lines, [
    "[ca-packet] start listFiles 140MB", "[ca-packet] end listFiles 120ms 140MB",
    "[ca-packet] start sheetTokens 140MB", "[ca-packet] end sheetTokens 5ms 140MB",
  ]);
});

test("a failed step is marked and its error still reaches the caller", async () => {
  const lines = [];
  const deps = timedDeps({
    thread: async () => { throw new Error("search down"); },
    sync: () => { throw new Error("bad"); },
  }, { log: (s) => lines.push(s), now: () => 0 });
  await assert.rejects(() => deps.thread("q"), /search down/);
  assert.throws(() => deps.sync(), /bad/);
  assert.deepEqual(lines, ["[ca-packet] start thread", "[ca-packet] FAILED thread 0ms", "[ca-packet] start sync", "[ca-packet] FAILED sync 0ms"]);
});

test("a step's arguments and results never reach the log, and a broken logger costs nothing", async () => {
  const lines = [];
  const deps = timedDeps({ fileText: async (f) => "secret text of " + f.name }, { log: (s) => lines.push(s), now: () => 0, mem: () => { throw new Error("no"); } });
  await deps.fileText({ name: "Owner letter.pdf" });
  assert.doesNotMatch(lines.join("\n"), /Owner letter|secret/);
  const quiet = timedDeps({ a: async () => 1 }, { log: () => { throw new Error("log full"); } });
  assert.equal(await quiet.a(), 1);
});

test("the packet runs through the timer, and its meaning search leaves the worker", () => {
  const src = readFileSync(new URL("./index.ts", here), "utf8");
  assert.match(src, /buildCaReviewPacket\(timedDeps\(\{/, "the packet's steps are timed");
  const thread = src.slice(src.indexOf("thread: async (query) =>"), src.indexOf("openItemsLogRows: async"));
  assert.match(thread, /embedTextForPacket\(query\)/, "the packet does not run the model in its own worker");
  assert.doesNotMatch(thread, /await embedText\(/);
  const config = readFileSync(new URL("../../config.toml", here), "utf8");
  assert.match(config, /\[functions\.pms-embed\]\nverify_jwt = false/, "the embedding function is deployed with the others");
  const fn = readFileSync(new URL("../pms-embed/index.ts", here), "utf8");
  assert.match(fn, /SUPABASE_SERVICE_ROLE_KEY/, "only the connector's own key may call it");
  const model = /CA_EMBED_MODEL = "([^"]+)"/.exec(readFileSync(new URL("./caItems.ts", here), "utf8"))[1];
  assert.ok(fn.includes(`const MODEL = "${model}"`), "both functions name the same model, or stored vectors stop matching");
});
