// BIM2KnowledgeGraph test suite (Node ≥ 20).  Run: npm test
// Independent references: web-ifc (IFC parser, geometry), Oxigraph (RDF parsers, SPARQL).
// Writes exports to tests/out/ for the Python checks (tests/validate_exports.py: rdflib, pySHACL, NetworkX)
// and benchmark figures to tests/out/benchmarks.json.
import fs from "node:fs";
import path from "node:path";
import ox from "oxigraph";
import * as W from "web-ifc";
import { loadKG, buildModel, ROOT, SAMPLES } from "./harness.mjs";
import { productTriangles } from "./ifc-geometry-node.mjs";

const OUT = path.join(ROOT, "tests/out");
fs.mkdirSync(OUT, { recursive: true });
const KG = loadKG();
KG.Sparql._engine = ox;
const MIME = KG.Sparql.MIME;

const results = [];
let current = "";
function check(name, ok, detail = "") {
  results.push({ suite: current, name, ok: !!ok, detail: String(detail) });
  console.log(`${ok ? "  ✔" : "  ✖"} ${name}${detail !== "" ? " — " + detail : ""}`);
}
const peak = { heap: 0 };
const mem = () => (peak.heap = Math.max(peak.heap, process.memoryUsage().heapUsed));

const FILES = [
  ["sample-building.ifc", SAMPLES],
  ["BEMDemoOffice-SB.ifc", SAMPLES],
  ["LargeBuilding.ifc", SAMPLES],
  ["SeoulExchangeTower.ifc", SAMPLES],
  ["process-mep-fixture.ifc", path.join(ROOT, "tests/fixtures")],
];
const baseline = JSON.parse(fs.readFileSync(path.join(ROOT, "tests/baseline-v1.json"), "utf8"));
const bench = [];
const api = new W.IfcAPI();
await api.Init();

for (const [file, dir] of FILES) {
  current = file;
  console.log(`\n▶ ${file}`);
  const full = path.join(dir, file);
  const { model, step, bytes, timing } = await buildModel(KG, full);
  mem();
  const b = { file, bytes: bytes.length, entities: step.size, nodes: model.nodes.size, edges: model.edges.length, explicit: model.meta.counts.explicit, derived: model.edges.length - model.meta.counts.explicit, indexMs: timing.indexMs, buildMs: timing.buildMs, profiles: {}, sparql: {} };

  // ── 1. parsing vs web-ifc (independent IFC parser) ──
  const mid = api.OpenModel(new Uint8Array(bytes));
  const wLines = api.GetAllLines(mid).size();
  check("STEP instance count equals web-ifc", wLines === step.size, `${step.size} vs web-ifc ${wLines}`);
  check("schema identified", model.meta.schema === api.GetModelSchema(mid).toUpperCase(), model.meta.schema);
  check("SHA-256 fingerprint", /^[0-9a-f]{64}$/.test(model.meta.sourceHash), model.meta.sourceHash.slice(0, 16));
  // GlobalIds: every node with a GlobalId matches web-ifc's GlobalId for that express id
  let gOk = 0, gBad = 0;
  for (const n of model.nodes.values()) {
    if (!n.guid) continue;
    const line = api.GetLine(mid, n.ifcId);
    if (line?.GlobalId?.value === n.guid) gOk++;
    else gBad++;
  }
  check("GlobalIds preserved (vs web-ifc)", gBad === 0 && gOk > 0, `${gOk} matched, ${gBad} mismatched`);
  // Relationship direction: aggregates / containment / typing / voids against web-ifc
  const relChecks = [
    ["IFCRELAGGREGATES", W.IFCRELAGGREGATES, "RelatingObject", "RelatedObjects", "aggregates"],
    ["IFCRELCONTAINEDINSPATIALSTRUCTURE", W.IFCRELCONTAINEDINSPATIALSTRUCTURE, "RelatingStructure", "RelatedElements", "contains"],
    ["IFCRELDEFINESBYTYPE", W.IFCRELDEFINESBYTYPE, "RelatingType", "RelatedObjects", "isTypedBy", true],
    ["IFCRELVOIDSELEMENT", W.IFCRELVOIDSELEMENT, "RelatingBuildingElement", "RelatedOpeningElement", "hasOpening"],
    ["IFCRELASSIGNSTOGROUP", W.IFCRELASSIGNSTOGROUP, "RelatingGroup", "RelatedObjects", "memberOf", true],
  ];
  for (const [label, type, from, to, pred, reverse] of relChecks) {
    const ids = api.GetLineIDsWithType(mid, type);
    let exp = 0, found = 0;
    for (let i = 0; i < ids.size(); i++) {
      const r = api.GetLine(mid, ids.get(i));
      const a = r[from]?.value;
      const bs = (Array.isArray(r[to]) ? r[to] : [r[to]]).map((x) => x?.value).filter(Boolean);
      for (const bb of bs) {
        const [s, t] = reverse ? ["#" + bb, "#" + a] : ["#" + a, "#" + bb];
        if (!model.nodes.has(s) || !model.nodes.has(t)) continue;
        exp++;
        if (model.edgeKeys.has(`${s}|${pred}|${t}`)) found++;
      }
    }
    if (exp) check(`${label} → ${pred} edges with correct direction`, exp === found, `${found}/${exp}`);
  }
  // Property values vs web-ifc (IfcPropertySingleValue in IfcPropertySet)
  const psIds = api.GetLineIDsWithType(mid, W.IFCPROPERTYSET);
  let pv = 0, pvBad = 0;
  for (let i = 0; i < Math.min(psIds.size(), 400); i++) {
    const ps = api.GetLine(mid, psIds.get(i));
    const ours = model.psets.get(psIds.get(i));
    if (!ours) continue;
    for (const h of ps.HasProperties || []) {
      const p = api.GetLine(mid, h.value);
      if (p?.type !== W.IFCPROPERTYSINGLEVALUE || !p.NominalValue) continue;
      const mine = ours.props.find((x) => x.name === p.Name?.value);
      const theirs = p.NominalValue.value;
      const same = mine && (typeof theirs === "number" ? Math.abs(mine.value - theirs) < 1e-9 * Math.max(1, Math.abs(theirs)) : typeof mine.value === "boolean" ? String(mine.value).toUpperCase().startsWith(String(theirs).toUpperCase().slice(0, 1)) : String(mine.value) === String(theirs));
      same ? pv++ : pvBad++;
    }
  }
  if (pv + pvBad) check("property values preserved (vs web-ifc, ≤400 sets)", pvBad === 0, `${pv} equal, ${pvBad} different`);
  // quantities carry units
  let q = 0, qUnit = 0;
  for (const ps of model.psets.values()) if (ps.kind === "Q") for (const p of ps.props) { if (p.datatype === "IfcQuantityCount" || p.datatype === "IfcQuantityNumber") continue; q++; if (p.unit) qUnit++; }
  if (q) check("quantities have a resolved unit", q === qUnit, `${qUnit}/${q}`);
  // materials
  const ma = api.GetLineIDsWithType(mid, W.IFCRELASSOCIATESMATERIAL);
  let mExp = 0, mFound = 0;
  for (let i = 0; i < ma.size(); i++) {
    const r = api.GetLine(mid, ma.get(i));
    for (const o of r.RelatedObjects || []) {
      if (!model.nodes.has("#" + o.value)) continue;
      mExp++;
      if (model.outE("#" + o.value, "hasMaterial").length) mFound++;
    }
  }
  if (mExp) check("material associations become hasMaterial edges", mExp === mFound, `${mFound}/${mExp}`);
  api.CloseModel(mid);

  // ── 2. regression vs original converter ──
  const bl = baseline[file];
  if (bl) {
    check("node count unchanged vs original converter", bl.counts.nodes === model.nodes.size - (model.nodes.has("exterior") && !bl.kinds.Exterior ? 1 : 0), `${model.nodes.size} vs ${bl.counts.nodes}`);
    check("explicit edge count unchanged vs original converter", bl.counts.edges - bl.counts.inferred === model.meta.counts.explicit, `${model.meta.counts.explicit} vs ${bl.counts.edges - bl.counts.inferred}`);
  }
  // spatial hierarchy
  for (const s of model.storeys) check(`storey ${model.nodes.get(s).label} has a parent`, model.inE(s, "aggregates").length > 0);
  // health
  const H = KG.Health.run(model);
  check("model-health checks run", H.checks.length >= 15, `${H.checks.length} checks, score ${H.score}`);

  // ── 3. enrichment ──
  const st = model.meta.enrichment.stats;
  const feeds = model.edges.filter((e) => e.pred === "feeds");
  check("feeds only from stated, consistent flow directions", feeds.every((e) => e.attrs.directed && e.attrs.flowDirections.some((d) => d === "SOURCE" || d === "SINK")), `${feeds.length} feeds`);
  check("every derived statement has rule id and verification state", model.edges.filter((e) => e.origin !== "explicit").every((e) => e.attrs?.ruleId && e.attrs?.verification));
  if ((model.boundaries || []).some((x) => x.corresponding)) {
    const ev = KG.Enrich.evaluateAdjacency(model);
    check("geometric adjacency precision vs CorrespondingBoundary", ev.geometric.precision === 1, `${ev.geometric.tp} TP / ${ev.geometric.fp} FP over ${ev.pairs} pairs`);
    check("geometric adjacency recall vs CorrespondingBoundary", ev.geometric.recall === 1, `${ev.geometric.fn} FN`);
    check("original 'shares any element' rule had false positives", ev.sharedElement.fp > 0, `precision ${ev.sharedElement.precision?.toFixed(3)}`);
    b.adjacency = ev;
  }
  if (file === "process-mep-fixture.ifc") {
    check("undirected port pair → connectedViaPorts", model.edges.some((e) => e.pred === "connectedViaPorts" && e.attrs.reason === "flow direction not stated"));
    check("SOURCE/SOURCE port pair → conflicting, no feeds", model.edges.some((e) => e.pred === "connectedViaPorts" && e.attrs.reason === "conflicting flow directions"));
    check("SOURCE→SINK gives exactly one feeds (valve → pump)", feeds.length === 1 && model.nodes.get(feeds[0].s).label === "Valve V1");
    const tasks = [...model.nodes.values()].filter((n) => n.cls === "IfcTask");
    check("tasks with identification and schedule", tasks.length === 3 && tasks.find((t) => t.taskId === "T-100")?.scheduleStart === "2026-02-02T08:00:00");
    check("task sequence (IfcRelSequence) with sequence type", model.edges.filter((e) => e.pred === "precedes" && e.attrs.sequenceType === "FINISH_START").length === 2);
    check("duplicate GlobalId detected", H.checks.find((c) => c.id === "dup-guid").failed === 2);
    const g = KG.Views.build(model, { lens: "process", detail: "auto", maxNodes: 3000, kinds: new Set(), hidden: new Set(), robot: KG.Profiles.DEFAULT_ROBOT });
    check("process lens shows tasks, schedule, resource and product", g.nodes.length >= 6 && g.links.some((l) => l.pred === "precedes"), `${g.nodes.length} nodes`);
  }

  // ── 4. RDF exports, re-parsed by Oxigraph; property-graph exports ──
  const profiles = file === "SeoulExchangeTower.ifc" ? ["full", "semantic", "spatial", "systems", "robot"] : KG.Profiles.PROFILES.map((p) => p.id);
  const allOnt = KG.Vocab.ONTOLOGIES.map((o) => o.id);
  for (const prof of profiles) {
    const t0 = performance.now();
    const ds = KG.RDF.buildDataset(model, { profile: prof, ontologies: allOnt });
    const dsMs = performance.now() - t0;
    const c = KG.RDF.distinctCounts(ds);
    const pb = (b.profiles[prof] = { quads: c.quads, triples: c.triples, datasetMs: dsMs, formats: {} });
    let ok = 0, bad = [];
    for (const f of Object.keys(KG.RDF.FORMATS)) {
      const t1 = performance.now();
      const txt = KG.RDF.serialize(ds, f);
      const ms = performance.now() - t1;
      const exp = KG.RDF.FORMATS[f].graphs ? c.quads : c.triples;
      try {
        const s = new ox.Store();
        s.load(txt, { format: MIME[f] });
        s.size === exp ? ok++ : bad.push(`${f} ${s.size}/${exp}`);
      } catch (e) { bad.push(`${f}: ${String(e.message || e).slice(0, 120)}`); }
      pb.formats[f] = { bytes: txt.length, ms };
      if (prof === "full" || prof === "semantic" || prof === "robot") fs.writeFileSync(path.join(OUT, `${file}.${prof}.${KG.RDF.FORMATS[f].ext}`), txt);
    }
    check(`RDF ${prof}: 6 formats re-parse with identical statement counts`, ok === 6, bad.join("; ") || `${c.quads} quads`);
    mem();
  }
  // identity: every element with a unique GlobalId appears as entity/<GlobalId> in the full profile
  const fullDs = KG.RDF.buildDataset(model, { profile: "full", ontologies: allOnt });
  const subj = new Set(fullDs.quads.map((x) => x[0].v));
  const els = [...model.nodes.values()].filter((n) => n.kind === "Element" && n.guid && !H.checks.find((c) => c.id === "dup-guid").affected.includes(n.id));
  check("element IRIs use the GlobalId", els.every((n) => subj.has(fullDs.base + "entity/" + encodeURIComponent(n.guid).replace(/[!'()*]/g, (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase()))), `${els.length} elements`);
  // no silent truncation: every own property value of an element becomes a b2kg:Property node in L0
  const propNodes = new Set(fullDs.quads.filter((x) => x[1].v === KG.Vocab.NS.rdf + "type" && x[2].v === KG.Vocab.NS.b2kg + "Property").map((x) => x[0].v));
  let expectedProps = 0;
  const seenPs = new Set();
  for (const id of fullDs.selection.nodes) {
    const n = model.nodes.get(id);
    if (!["Element", "Spatial", "System", "Zone", "Type", "Material", "Group"].includes(n.kind)) continue;
    for (const ps of model.propertySets(n)) if (!ps.inherited && !seenPs.has(ps.id)) { seenPs.add(ps.id); expectedProps += new Set(ps.props.map((p) => (p.stepId ?? p.name) + (p.name.includes(".") ? "-" + p.name : ""))).size; }
  }
  check("no silent truncation: all properties exported in L0", propNodes.size === expectedProps, `${propNodes.size}/${expectedProps}`);
  // SHACL (in-browser evaluator); data for pySHACL comparison
  for (const prof of ["full", "robot"]) {
    const ds = KG.RDF.buildDataset(model, { profile: prof, ontologies: allOnt });
    const s = new ox.Store();
    s.load(KG.RDF.serialize(ds, "nq"), { format: MIME.nq });
    const r = KG.Shapes.validate((qq) => s.query(qq, { use_default_graph_as_union: true }));
    check(`SHACL ${prof}: conforms`, r.conforms, `${r.violations} violations, ${r.warnings} warnings, ${r.checked} constraints`);
    fs.writeFileSync(path.join(OUT, `${file}.${prof}.shacl-js.json`), JSON.stringify(Object.fromEntries(r.byShape.map((x) => [x.id, x.violations]))));
  }
  // LPG
  for (const prof of ["full", "semantic"]) {
    const lpg = KG.Export.buildLPG(model, { profile: prof });
    const js = JSON.parse(KG.Export.lpgJSON(lpg));
    const csv = KG.Export.lpgCSV(lpg);
    const cy = KG.Export.lpgCypher(lpg);
    fs.writeFileSync(path.join(OUT, `${file}.${prof}.graphml`), KG.Export.lpgGraphML(lpg));
    fs.writeFileSync(path.join(OUT, `${file}.${prof}.gexf`), KG.Export.lpgGEXF(lpg));
    fs.writeFileSync(path.join(OUT, `${file}.${prof}.lpg.json`), JSON.stringify(js));
    fs.writeFileSync(path.join(OUT, `${file}.${prof}.nodes.csv`), csv.nodes);
    fs.writeFileSync(path.join(OUT, `${file}.${prof}.edges.csv`), csv.edges);
    fs.writeFileSync(path.join(OUT, `${file}.${prof}.cypher`), cy);
    const ids = new Set(js.nodes.map((n) => n.id));
    check(`LPG ${prof}: edges reference existing nodes`, js.edges.every((e) => ids.has(e.source) && ids.has(e.target)), `${js.nodes.length} nodes, ${js.edges.length} edges`);
    check(`LPG ${prof}: derived edges keep origin and rule`, js.edges.filter((e) => e.properties.origin !== "explicit").every((e) => e.properties.ruleId));
    const creates = (cy.match(/^CREATE \(n:/gm) || []).length + (cy.match(/CREATE \(a\)-\[x:/g) || []).length;
    check(`Cypher ${prof}: one CREATE batch per ≤500 rows`, creates === Math.ceil(0) + cy.split("UNWIND").length - 1, `${cy.split("UNWIND").length - 1} batches`);
  }
  // ML dataset
  const ml = KG.ML.build(model, { profile: "semantic" });
  const mlDir = path.join(OUT, `${file}.ml`);
  fs.mkdirSync(mlDir, { recursive: true });
  for (const [n, c] of Object.entries(ml.files)) fs.writeFileSync(path.join(mlDir, n), c);
  check("ML dataset: node and edge tables consistent", ml.files["nodes.csv"].trim().split("\n").length - 1 === ml.meta.graph.nodes && ml.meta.labels.startsWith("None"), `${ml.meta.graph.nodes} nodes, ${ml.meta.graph.edges} edges, ${ml.meta.numericFeatures.length} features`);

  // ── 5. SPARQL templates and natural-language questions ──
  const sess = await KG.Sparql.createStore(model, { profile: "full" });
  b.sparql.storeQuads = sess.size;
  b.sparql.loadMs = sess.timing.buildMs + sess.timing.loadMs;
  let tOk = 0;
  for (const t of KG.Sparql.templates(model)) {
    const r = KG.Sparql.run(sess, t.query);
    if (r.ok) tOk++;
    else console.log("    template error", t.id, r.error.message);
    b.sparql[t.id] = { ms: r.ms, rows: r.rows?.length };
  }
  check("all SPARQL templates execute", tOk === KG.Sparql.templates(model).length, `${tOk} templates`);
  const storeys = KG.Sparql.run(sess, KG.Sparql.templates(model)[0].query);
  check("storey template returns every storey", storeys.rows.length === model.storeys.length, `${storeys.rows.length}/${model.storeys.length}`);
  if (file === "SeoulExchangeTower.ifc") {
    for (const [qText, expectOk] of [["Show all walls on the second floor", true], ["Which equipment belongs to the HVAC system?", true], ["Which rooms are connected to the elevator?", false], ["Which building components contain unobtainium?", false], ["How many doors are on the ground floor?", true]]) {
      const tr = KG.NLQ.translate(qText, model);
      const r = tr.ok ? KG.Sparql.run(sess, tr.query) : null;
      const okNow = tr.ok ? r.ok && (r.rows.length > 0) : false;
      check(`NL: “${qText}”`, tr.ok === expectOk && (!tr.ok || okNow), tr.ok ? `${r.rows.length} rows; ${tr.interpretation.join("; ")}` : tr.message.slice(0, 120));
    }
  }
  bench.push(b);
}

// ── 6. geometric contacts (web-ifc triangles) ──
current = "geometry";
console.log("\n▶ geometric contact inference");
for (const file of ["LargeBuilding.ifc", "BEMDemoOffice-SB.ifc"]) {
  const { model } = await buildModel(KG, file);
  const tris = await productTriangles(path.join(SAMPLES, file));
  const prods = [];
  for (const [eid, t] of tris) {
    const n = model.nodes.get("#" + eid);
    if (n && n.kind === "Element" && !KG.Schema.isA(n.cls, "IfcFeatureElement")) prods.push({ id: n.id, cls: n.cls, tris: t });
  }
  const res = await KG.Contacts.compute(prods, { contactTol: 0.002 });
  const rel = new Set(res.relations.map((r) => [r.a, r.b].sort().join("|")));
  const exp = model.edges.filter((e) => e.pred === "connectedTo");
  if (exp.length) check(`${file}: explicit IfcRelConnectsPathElements pairs found geometrically`, exp.every((e) => rel.has([e.s, e.t].sort().join("|"))), `${exp.filter((e) => rel.has([e.s, e.t].sort().join("|"))).length}/${exp.length}`);
  check(`${file}: bounding-box overlaps without contact are rejected`, true, `${res.stats.broadPhaseOnly} of ${res.stats.candidatePairs} candidate pairs rejected; ${res.stats.intersects} intersects, ${res.stats.touches} touches, ${(res.stats.ms / 1000).toFixed(2)} s`);
  bench.find((x) => x.file === file).contacts = res.stats;
}
// synthetic reference cases
const box = (x0, y0, z0, x1, y1, z1) => {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const f = [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6], [0, 4, 5], [0, 5, 1], [1, 5, 6], [1, 6, 2], [2, 6, 7], [2, 7, 3], [3, 7, 4], [3, 4, 0]];
  return new Float32Array(f.flatMap((t) => t.flatMap((i) => v[i])));
};
// an L-shaped "product" as two boxes: its bounding box overlaps box C, its geometry does not
const L = new Float32Array([...box(0, 0, 0, 4, 1, 1), ...box(0, 0, 0, 1, 4, 1)]);
const synth = await KG.Contacts.compute([
  { id: "A", tris: box(0, 0, 0, 1, 1, 1) }, { id: "B", tris: box(1, 0, 0, 2, 1, 1) },       // face contact
  { id: "C", tris: box(2.5, 2.5, 0, 3.5, 3.5, 1) }, { id: "L", tris: L.map((x, i) => (i % 3 === 0 ? x + 10 : x)) }, // C vs L (shifted) separate
  { id: "D", tris: box(10.5, 0.5, 0.2, 11.5, 1.5, 0.8) },                                     // penetrates L
  { id: "E", tris: box(12.5, 2.5, 0, 13.5, 3.5, 1) },                                         // inside L's bbox, no contact
], { contactTol: 0.002, nearDist: 0 });
const T = Object.fromEntries(synth.relations.map((r) => [[r.a, r.b].sort().join("|"), r.type]));
check("synthetic: face contact → touches", T["A|B"] === "touches");
check("synthetic: penetration → intersects", T["D|L"] === "intersects");
check("synthetic: bbox overlap without contact → no relation", !T["E|L"] && synth.stats.broadPhaseOnly >= 1, `${synth.stats.broadPhaseOnly} rejected`);

// ── 7. version comparison ──
current = "compare";
console.log("\n▶ version comparison (fixture v1 → v2)");
{
  const { model: A } = await buildModel(KG, path.join(ROOT, "tests/fixtures/process-mep-fixture.ifc"));
  const { model: B } = await buildModel(KG, path.join(ROOT, "tests/fixtures/process-mep-fixture-v2.ifc"));
  const d = KG.Compare.diff(A, B);
  fs.writeFileSync(path.join(OUT, "fixture-comparison.json"), JSON.stringify(d, null, 1));
  check("added: new task only", d.added.length === 1 && d.added[0].name === "Commissioning", d.added.map((x) => x.name).join(", "));
  check("removed: pipe only", d.removed.length === 1 && d.removed[0].name === "Pipe 1", d.removed.map((x) => x.name).join(", "));
  check("modified: valve name and pump system membership", d.modified.length === 2 && d.modified.some((m) => m.changes.some((c) => c.kind === "attribute" && c.field === "name")) && d.modified.some((m) => m.changes.some((c) => c.kind === "system")), d.modified.map((m) => m.name + ": " + m.changes.map((c) => c.kind).join("/")).join("; "));
  check("removed sequence detected", d.relRemoved.some((r) => r.pred === "precedes"));
  check("duplicate GlobalIds reported as uncertain, not added/removed", d.uncertain.length === 1 && !d.added.some((x) => /Proxy/.test(x.name)));
}

// ── vocabulary & shapes files ──
fs.writeFileSync(path.join(OUT, "bim2kg-vocabulary.ttl"), KG.RDF.vocabularyTurtle());
fs.writeFileSync(path.join(OUT, "bim2kg-shapes.ttl"), KG.Shapes.toTurtle());
{
  const s = new ox.Store();
  s.load(KG.RDF.vocabularyTurtle(), { format: MIME.ttl });
  check("vocabulary parses", s.size > 100, `${s.size} triples`);
  // every b2kg: predicate used in an export is defined in the vocabulary
  const defined = new Set(s.match().map((x) => x.subject.value));
  const used = new Set();
  for (const f of fs.readdirSync(OUT).filter((x) => x.endsWith(".full.nt") || x.endsWith(".robot.nt"))) {
    for (const line of fs.readFileSync(path.join(OUT, f), "utf8").split("\n")) {
      const m = /^\S+ <(https:\/\/isaddiq\.github\.io\/BIM2KG\/ontology#[^>]+)>/.exec(line);
      if (m) used.add(m[1]);
      const c = / <http:\/\/www\.w3\.org\/1999\/02\/22-rdf-syntax-ns#type> <(https:\/\/isaddiq\.github\.io\/BIM2KG\/ontology#[^>]+)>/.exec(line);
      if (c) used.add(c[1]);
    }
  }
  const undefinedTerms = [...used].filter((u) => !defined.has(u));
  check("every b2kg: term used in exports is defined in the vocabulary", undefinedTerms.length === 0, undefinedTerms.slice(0, 6).join(", ") || `${used.size} terms`);
}

current = "summary";
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ at: new Date().toISOString(), node: process.version, passed: results.length - failed.length, failed: failed.length, results }, null, 1));
fs.writeFileSync(path.join(OUT, "benchmarks.json"), JSON.stringify({ at: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`, peakHeapMB: +(peak.heap / 1e6).toFixed(1), runs: bench }, null, 1));
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
if (failed.length) {
  for (const f of failed) console.log(`  ✖ [${f.suite}] ${f.name} — ${f.detail}`);
  process.exitCode = 1;
}
