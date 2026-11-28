// Snapshot of the ORIGINAL converter output (commit a872527, run before any modification).
// Result stored in tests/baseline-v1.json; run-tests.mjs compares extraction counts against it.
import { loadKG, buildModel } from "./harness.mjs";
import fs from "node:fs";
const KG = loadKG(["schema.js","step-parser.js","model.js","analytics.js","health.js","views.js","exporters.js"]);
const out = {};
for (const f of ["sample-building.ifc","BEMDemoOffice-SB.ifc","LargeBuilding.ifc","SeoulExchangeTower.ifc"]) {
  const { model, timing } = await buildModel(KG, f);
  const pred = Object.fromEntries([...model.catalog.predCount].sort());
  const kinds = Object.fromEntries([...model.catalog.kindCount].sort());
  const h = KG.Health.run(model);
  const ttl = KG.Export.toTurtle(model, null);
  out[f] = { counts: model.meta.counts, pred, kinds, unresolved: model.meta.unresolved, health: h.score, ttlBytes: ttl.length, timing };
  console.log(f, JSON.stringify(model.meta.counts), "adj", pred.adjacentTo||0, "access", pred.accessTo||0, "feeds", pred.feeds||0);
}
fs.writeFileSync(process.argv[2], JSON.stringify(out, null, 1));
