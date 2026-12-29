// The project card shows the construction cost on record, and only then.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { latestConstructionCost } from "./constructionCost.js";

const page = readFileSync(new URL("./SettyPMS.html", import.meta.url), "utf8");
const at = page.indexOf("function cardAddServices(");
const card = page.slice(at, page.indexOf("// ─── INVOICE PROMPT MODAL", at));

test("the project card reads the cost on record, not the SF estimate", () => {
  assert.match(card, /ConstructionCost\.latestConstructionCost\(project\)\.value/);
  assert.match(card, /cardCost > 0 && \(/);
  assert.match(card, /data-card-construction-cost/);
  assert.doesNotMatch(card, /calcConstructionCost/);
});

test("no figure on record means nothing to show", () => {
  assert.equal(latestConstructionCost({ squareFootage: 50000, buildingCategory: "Office" }).value, null);
  assert.equal(latestConstructionCost({ manualConstructionCost: 2500000 }).value, 2500000);
  assert.equal(latestConstructionCost({ manualConstructionCost: 1, constructionCostLog: [{ value: 3000000, at: "2026-05-01" }] }).value, 3000000);
});

test("the project card counts approved and open add services, not declined ones", () => {
  const src = card.slice(0, card.indexOf("function ProjectCard("));
  const cardAddServices = new Function("window", src + "; return cardAddServices;")({});
  const r = cardAddServices({ changeOrders: [
    { approved: true, fee: 1000 }, { approved: true, fee: "2500.5" },
    { sentToClient: true, fee: 400 }, { fee: 0 },
    { declined: { at: "2026-01-01" }, fee: 9999 }, null,
  ] });
  assert.deepEqual(r, { approved: { n: 2, fee: 3500.5 }, open: { n: 2, fee: 400 } });
  assert.deepEqual(cardAddServices({}), { approved: { n: 0, fee: 0 }, open: { n: 0, fee: 0 } });
  assert.match(card, /data-card-add-services/);
});
