// Loads the browser modules of BIM2KnowledgeGraph into Node without a bundler.
// Each module is an IIFE that attaches itself to window.KG, so a plain vm
// context with a `window` object is enough for everything except the UI.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SAMPLES = path.join(ROOT, "samples");

const CORE = [
  "schema.js", "ifcowl-classes.js", "vocab.js", "step-parser.js", "geometry.js", "model.js", "enrich.js", "contacts.js",
  "analytics.js", "health.js", "views.js", "profiles.js", "rdf.js", "shapes.js", "sparql.js", "exporters.js", "compare.js", "mlexport.js", "nlq.js",
];

export function loadKG(files = CORE) {
  const window = {};
  const ctx = vm.createContext({ window, console, performance, setTimeout, clearTimeout, TextEncoder, TextDecoder, URL, crypto: globalThis.crypto, structuredClone });
  for (const f of files) {
    const p = path.join(ROOT, "assets/js/studio", f);
    if (!fs.existsSync(p)) continue;
    vm.runInContext(fs.readFileSync(p, "utf8"), ctx, { filename: p });
  }
  return window.KG;
}

export async function buildModel(KG, file, opts = {}) {
  const buf = fs.readFileSync(path.isAbsolute(file) ? file : path.join(SAMPLES, file));
  const text = buf.toString("utf8");
  const t0 = performance.now();
  const step = new KG.Step.StepFile(text);
  await step.index();
  const t1 = performance.now();
  const hash = KG.Prov ? await KG.Prov.sha256Hex(new Uint8Array(buf)) : undefined;
  const model = await KG.Model.buildFromIFC(step, { fileName: path.basename(file), fileSize: buf.length, sourceHash: hash, ...opts });
  const t2 = performance.now();
  return { model, step, text, bytes: buf, timing: { indexMs: t1 - t0, buildMs: t2 - t1 } };
}
