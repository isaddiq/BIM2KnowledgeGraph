// Turns tests/out/benchmarks.json (written by npm test) into docs/BENCHMARKS.md.
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./harness.mjs";
const b = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/out/benchmarks.json"), "utf8"));
const f = (x, d = 0) => (x == null ? "–" : Number(x).toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
const L = [];
L.push("# Benchmarks", "", `Measured by \`npm test\` (tests/run-tests.mjs) on ${b.at.slice(0, 10)} with Node ${b.node} on ${b.platform}. Single run per item, wall-clock milliseconds, not averaged; peak JS heap during the suite ${f(b.peakHeapMB, 0)} MB. Browser timings differ; the Tools workspace has an in-browser benchmark. Graph layout time is not measured (it runs in the browser's force simulation).`, "");
L.push("## Conversion", "", "| Model | File size | STEP instances | Graph nodes | Graph edges (explicit / derived) | Index ms | Build ms |", "|---|---:|---:|---:|---:|---:|---:|");
for (const r of b.runs) L.push(`| ${r.file} | ${f(r.bytes / 1e6, 2)} MB | ${f(r.entities)} | ${f(r.nodes)} | ${f(r.edges)} (${f(r.explicit)} / ${f(r.derived)}) | ${f(r.indexMs)} | ${f(r.buildMs)} |`);
L.push("", "## RDF by graph profile", "", "All ontology profiles on; statement provenance and named graphs on. Serialisation times per format.", "", "| Model | Profile | Quads | Dataset ms | Turtle ms | JSON-LD ms | RDF/XML ms | N-Quads ms | Turtle size |", "|---|---|---:|---:|---:|---:|---:|---:|---:|");
for (const r of b.runs) for (const [p, x] of Object.entries(r.profiles)) L.push(`| ${r.file} | ${p} | ${f(x.quads)} | ${f(x.datasetMs)} | ${f(x.formats.ttl.ms)} | ${f(x.formats.jsonld.ms)} | ${f(x.formats.rdfxml.ms)} | ${f(x.formats.nq.ms)} | ${f(x.formats.ttl.bytes / 1e6, 2)} MB |`);
L.push("", "## SPARQL (Oxigraph, full-fidelity store)", "", "| Model | Store quads | Store build + load ms | Slowest template | ms |", "|---|---:|---:|---|---:|");
for (const r of b.runs) {
  const t = Object.entries(r.sparql).filter(([k, v]) => typeof v === "object").sort((a, c) => c[1].ms - a[1].ms)[0];
  L.push(`| ${r.file} | ${f(r.sparql.storeQuads)} | ${f(r.sparql.loadMs)} | ${t ? t[0] : "–"} | ${t ? f(t[1].ms, 1) : "–"} |`);
}
const adj = b.runs.filter((r) => r.adjacency);
if (adj.length) {
  L.push("", "## Space adjacency rules (reference: CorrespondingBoundary)", "", "| Model | Boundary pairs | Geometric test P / R | “Shares any element” rule P / R (original converter) |", "|---|---:|---|---|");
  for (const r of adj) L.push(`| ${r.file} | ${f(r.adjacency.pairs)} | ${f(r.adjacency.geometric.precision, 3)} / ${f(r.adjacency.geometric.recall, 3)} | ${f(r.adjacency.sharedElement.precision, 3)} / ${f(r.adjacency.sharedElement.recall, 3)} |`);
}
const con = b.runs.filter((r) => r.contacts);
if (con.length) {
  L.push("", "## Geometric contacts (web-ifc triangles, tolerance 2 mm)", "", "| Model | Products | Bounding-box candidate pairs | Intersects | Touches | Rejected by exact test | ms |", "|---|---:|---:|---:|---:|---:|---:|");
  for (const r of con) L.push(`| ${r.file} | ${f(r.contacts.products)} | ${f(r.contacts.candidatePairs)} | ${f(r.contacts.intersects)} | ${f(r.contacts.touches)} | ${f(r.contacts.broadPhaseOnly)} | ${f(r.contacts.ms)} |`);
}
fs.writeFileSync(path.join(ROOT, "docs/BENCHMARKS.md"), L.join("\n") + "\n");
console.log("wrote docs/BENCHMARKS.md");
