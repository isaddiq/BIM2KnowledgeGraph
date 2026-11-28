/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * shapes.js — SHACL shapes for the generated graph profiles.
 *
 * The shapes are defined once (below) and turned into
 *   (1) a Turtle shapes graph (export; validated with pySHACL in the tests),
 *   (2) validation with the SHACL Core engine in shacl.js (validateCore; also for user-supplied shapes), and
 *   (3) a SPARQL translation evaluated on Oxigraph (validate), kept as an independent cross-check:
 *       both must give identical per-shape results. The translation covers only the constructs
 *       these built-in shapes use (targets, IRI / inverse paths, min/maxCount, datatype, nodeKind,
 *       pattern, in, hasValue, class, node-level sh:or).
 */
(function (KG) {
  "use strict";
  const NS = KG.Vocab.NS;
  NS.b2kgsh = "https://isaddiq.github.io/BIM2KnowledgeGraph/shapes#";
  const X = (c) => {
    const i = c.indexOf(":");
    return NS[c.slice(0, i)] + c.slice(i + 1);
  };
  const ZONES = ["bot:Site", "bot:Building", "bot:Storey", "bot:Space", "bot:Zone"];
  const ORIGINS = ["explicit", "derived", "geometric", "candidate"];
  const VSTATES = ["source-asserted", "deterministic", "source-asserted pairing", "geometric-tolerance", "requires-verification"];
  const ID_PROPS = (cls) => ({
    id: cls.replace(":", "_") + "Identity", target: { class: cls }, severity: "Violation",
    title: `${cls} identity and traceability`,
    props: [
      { path: "rdfs:label", minCount: 1, datatype: "xsd:string" },
      { path: "b2kg:stepId", minCount: 1, maxCount: 1, datatype: "xsd:integer" },
      { path: "b2kg:ifcClass", minCount: 1, maxCount: 1, datatype: "xsd:string" },
      { path: "b2kg:globalId", maxCount: 1, datatype: "xsd:string", pattern: "^[0-9A-Za-z_$]{22}$" },
      { path: "b2kg:sourceModel", minCount: 1, maxCount: 1, class: "b2kg:Model" },
      { path: "prov:wasDerivedFrom", minCount: 1 },
    ],
  });

  const SHAPES = [
    ID_PROPS("b2kg:Element"),
    ID_PROPS("b2kg:SpatialElement"),
    ID_PROPS("b2kg:TypeObject"),
    ID_PROPS("b2kg:Material"),
    { id: "ElementGlobalIdRequired", target: { class: "b2kg:Element" }, severity: "Warning", title: "IfcRoot elements carry a GlobalId",
      props: [{ path: "b2kg:globalId", minCount: 1 }] },
    { id: "ModelMetadata", target: { class: "b2kg:Model" }, severity: "Violation", title: "Model metadata and provenance",
      props: [{ path: "b2kg:ifcSchema", minCount: 1, maxCount: 1 }, { path: "b2kg:converterVersion", minCount: 1, maxCount: 1 }, { path: "b2kg:graphProfile", minCount: 1, maxCount: 1 }, { path: "prov:wasGeneratedBy", minCount: 1, nodeKind: "sh:IRI" }, { path: "prov:wasDerivedFrom", minCount: 1, nodeKind: "sh:IRI" }] },
    { id: "StoreyInBuilding", target: { class: "bot:Storey" }, severity: "Warning", title: "Every storey belongs to a building (bot:hasStorey)",
      props: [{ path: "^bot:hasStorey", minCount: 1 }] },
    { id: "SpaceInZone", target: { class: "bot:Space" }, severity: "Warning", title: "Every space is part of a storey or zone (bot:hasSpace / containsZone)",
      or: [{ path: "^bot:hasSpace", minCount: 1 }, { path: "^bot:containsZone", minCount: 1 }] },
    { id: "HasStoreyRange", target: { objectsOf: "bot:hasStorey" }, severity: "Violation", title: "Range of bot:hasStorey is bot:Storey", node: { class: "bot:Storey" } },
    { id: "HasSpaceRange", target: { objectsOf: "bot:hasSpace" }, severity: "Violation", title: "Range of bot:hasSpace is bot:Space", node: { class: "bot:Space" } },
    { id: "HasBuildingRange", target: { objectsOf: "bot:hasBuilding" }, severity: "Violation", title: "Range of bot:hasBuilding is bot:Building", node: { class: "bot:Building" } },
    { id: "ContainsElementRange", target: { objectsOf: "bot:containsElement" }, severity: "Violation", title: "Range of bot:containsElement is bot:Element", node: { class: "bot:Element" } },
    { id: "AdjacentElementRange", target: { objectsOf: "bot:adjacentElement" }, severity: "Violation", title: "Range of bot:adjacentElement is bot:Element", node: { class: "bot:Element" } },
    { id: "SubElementDomain", target: { subjectsOf: "bot:hasSubElement" }, severity: "Violation", title: "Domain of bot:hasSubElement is bot:Element", node: { class: "bot:Element" } },
    { id: "SubElementRange", target: { objectsOf: "bot:hasSubElement" }, severity: "Violation", title: "Range of bot:hasSubElement is bot:Element", node: { class: "bot:Element" } },
    { id: "ZoneDomainContainsElement", target: { subjectsOf: "bot:containsElement" }, severity: "Violation", title: "Domain of bot:containsElement (bot:hasElement) is a bot:Zone", or: ZONES.map((c) => ({ class: c })) },
    { id: "ZoneDomainHasStorey", target: { subjectsOf: "bot:hasStorey" }, severity: "Violation", title: "Domain of bot:hasStorey is a bot:Zone", or: ZONES.map((c) => ({ class: c })) },
    { id: "ZoneDomainAdjacentZone", target: { subjectsOf: "bot:adjacentZone" }, severity: "Violation", title: "Domain of bot:adjacentZone is a bot:Zone", or: ZONES.map((c) => ({ class: c })) },
    { id: "QuantityValue", target: { class: "qudt:QuantityValue" }, severity: "Violation", title: "QUDT quantity values have one double value and at most one unit IRI",
      props: [{ path: "qudt:numericValue", minCount: 1, maxCount: 1, datatype: "xsd:double" }, { path: "qudt:hasUnit", maxCount: 1, nodeKind: "sh:IRI" }, { path: "b2kg:unitSource", maxCount: 1, in: ["explicit", "project-default", "missing", "none", "unresolved"] }] },
    { id: "QuantityValueUnit", target: { class: "qudt:QuantityValue" }, severity: "Warning", title: "Quantity values state a QUDT unit", props: [{ path: "qudt:hasUnit", minCount: 1 }] },
    { id: "StatementProvenance", target: { class: "rdf:Statement" }, severity: "Violation", title: "Every statement records origin and verification state",
      props: [{ path: "rdf:subject", minCount: 1, maxCount: 1, nodeKind: "sh:IRI" }, { path: "rdf:predicate", minCount: 1, maxCount: 1, nodeKind: "sh:IRI" }, { path: "rdf:object", minCount: 1, maxCount: 1 }, { path: "b2kg:origin", minCount: 1, maxCount: 1, in: ORIGINS }, { path: "b2kg:verificationState", minCount: 1, maxCount: 1, in: VSTATES }] },
    { id: "DerivedStatementRule", target: { class: "rdf:Statement" }, severity: "Violation", title: "Derived statements name the rule that produced them",
      or: [{ path: "b2kg:origin", hasValue: "explicit" }, { path: "b2kg:ruleId", minCount: 1 }] },
    { id: "ExplicitStatementSource", target: { class: "rdf:Statement" }, severity: "Violation", title: "Extracted statements reference their IFC relationship",
      or: [{ path: "b2kg:origin", hasValue: "derived" }, { path: "b2kg:origin", hasValue: "geometric" }, { path: "b2kg:origin", hasValue: "candidate" }, { path: "b2kg:fromRelationship", minCount: 1 }, { path: "b2kg:fromAttribute", minCount: 1 }] },
    { id: "RelationshipInstance", target: { class: "b2kg:RelationshipInstance" }, severity: "Violation", title: "IFC relationship instances carry class and STEP id",
      props: [{ path: "b2kg:ifcRelClass", minCount: 1, maxCount: 1 }, { path: "b2kg:stepId", minCount: 1, maxCount: 1, datatype: "xsd:integer" }] },
    { id: "NavigationEdge", target: { class: "b2kg:NavigationEdge" }, severity: "Violation", title: "Navigation transitions carry an accessibility assessment",
      props: [{ path: "b2kg:accessibility", minCount: 1, maxCount: 1, in: ["accessible", "not-accessible", "unknown"] }, { path: "b2kg:transitionType", minCount: 1, maxCount: 1 }] },
  ];

  // ── Turtle shapes graph ──
  const lit = (v) => '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  const pathTTL = (p) => (p.startsWith("^") ? `[ sh:inversePath ${p.slice(1)} ]` : p);
  function constraintTTL(c, ind) {
    const L = [];
    if (c.path) L.push(`sh:path ${pathTTL(c.path)}`);
    if (c.minCount != null) L.push(`sh:minCount ${c.minCount}`);
    if (c.maxCount != null) L.push(`sh:maxCount ${c.maxCount}`);
    if (c.datatype) L.push(`sh:datatype ${c.datatype}`);
    if (c.nodeKind) L.push(`sh:nodeKind ${c.nodeKind}`);
    if (c.pattern) L.push(`sh:pattern ${lit(c.pattern)}`);
    if (c.class) L.push(`sh:class ${c.class}`);
    if (c.hasValue != null) L.push(`sh:hasValue ${lit(c.hasValue)}`);
    if (c.in) L.push(`sh:in ( ${c.in.map(lit).join(" ")} )`);
    return L.join(" ;\n" + ind);
  }
  function toTurtle() {
    const pre = ["sh", "rdf", "rdfs", "xsd", "b2kg", "b2kgsh", "bot", "qudt", "prov"].map((p) => `@prefix ${p}: <${NS[p]}> .`).join("\n");
    const out = [`# SHACL shapes for BIM2KnowledgeGraph ${KG.Vocab.VERSION} exports`, pre, ""];
    for (const s of SHAPES) {
      const L = [`b2kgsh:${s.id} a sh:NodeShape`, `sh:name ${lit(s.title)}`, `sh:severity sh:${s.severity}`];
      if (s.target.class) L.push(`sh:targetClass ${s.target.class}`);
      if (s.target.subjectsOf) L.push(`sh:targetSubjectsOf ${s.target.subjectsOf}`);
      if (s.target.objectsOf) L.push(`sh:targetObjectsOf ${s.target.objectsOf}`);
      if (s.node?.class) L.push(`sh:class ${s.node.class}`);
      for (const p of s.props || []) L.push(`sh:property [\n        ${constraintTTL(p, "        ")} ;\n        sh:severity sh:${s.severity}\n    ]`);
      if (s.or) L.push(`sh:or ( ${s.or.map((a) => (a.class && !a.path ? `[ sh:class ${a.class} ]` : `[ sh:property [ ${constraintTTL(a, "")} ] ]`)).join(" ")} )`);
      out.push(L.join(" ;\n    ") + " .\n");
    }
    return out.join("\n");
  }

  // ── SPARQL evaluation ──
  const term = (c) => "<" + X(c) + ">";
  const litS = (v) => '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  const pathPat = (s, p, o) => (p.startsWith("^") ? `${o} ${term(p.slice(1))} ${s} .` : `${s} ${term(p)} ${o} .`);
  function targetPat(t) {
    if (t.class) return `?f a ${term(t.class)} .`;
    if (t.subjectsOf) return `?f ${term(t.subjectsOf)} ?_t .`;
    if (t.objectsOf) return `?_t ${term(t.objectsOf)} ?f .`;
    return "";
  }
  function altPat(a) {
    if (a.class && !a.path) return `EXISTS { ?f a ${term(a.class)} }`;
    if (a.hasValue != null) return `EXISTS { ${pathPat("?f", a.path, litS(a.hasValue))} }`;
    return `EXISTS { ${pathPat("?f", a.path, "?_z")} }`;
  }
  /** One SPARQL query per constraint component. Returns [{shape, component, path, query}]. */
  function queries() {
    const out = [];
    for (const s of SHAPES) {
      const T = targetPat(s.target);
      const add = (component, path, query) => out.push({ shape: s, component, path, query });
      if (s.node?.class) add("sh:ClassConstraintComponent", null, `SELECT DISTINCT ?f WHERE { ${T} FILTER NOT EXISTS { ?f a ${term(s.node.class)} } }`);
      if (s.or) add("sh:OrConstraintComponent", null, `SELECT DISTINCT ?f WHERE { ${T} FILTER (!(${s.or.map(altPat).join(" || ")})) }`);
      for (const p of s.props || []) {
        const P = pathPat("?f", p.path, "?v");
        if (p.minCount != null) add("sh:MinCountConstraintComponent", p.path, p.minCount === 1 ? `SELECT DISTINCT ?f WHERE { ${T} FILTER NOT EXISTS { ${P} } }` : `SELECT ?f WHERE { { SELECT ?f (COUNT(DISTINCT ?v) AS ?c) WHERE { ${T} OPTIONAL { ${P} } } GROUP BY ?f } FILTER (?c < ${p.minCount}) }`);
        if (p.maxCount != null) add("sh:MaxCountConstraintComponent", p.path, `SELECT ?f WHERE { { SELECT ?f (COUNT(DISTINCT ?v) AS ?c) WHERE { ${T} ${P} } GROUP BY ?f } FILTER (?c > ${p.maxCount}) }`);
        if (p.datatype) add("sh:DatatypeConstraintComponent", p.path, `SELECT DISTINCT ?f ?v WHERE { ${T} ${P} FILTER (!isLiteral(?v) || datatype(?v) != ${term(p.datatype)}) }`);
        if (p.nodeKind) add("sh:NodeKindConstraintComponent", p.path, `SELECT DISTINCT ?f ?v WHERE { ${T} ${P} FILTER (${p.nodeKind === "sh:IRI" ? "!isIRI(?v)" : "!isLiteral(?v)"}) }`);
        if (p.pattern) add("sh:PatternConstraintComponent", p.path, `SELECT DISTINCT ?f ?v WHERE { ${T} ${P} FILTER (isBlank(?v) || !REGEX(STR(?v), ${litS(p.pattern)})) }`);
        if (p.in) add("sh:InConstraintComponent", p.path, `SELECT DISTINCT ?f ?v WHERE { ${T} ${P} FILTER (?v NOT IN (${p.in.map(litS).join(", ")})) }`);
        if (p.class) add("sh:ClassConstraintComponent", p.path, `SELECT DISTINCT ?f ?v WHERE { ${T} ${P} FILTER NOT EXISTS { ?v a ${term(p.class)} } }`);
        if (p.hasValue != null) add("sh:HasValueConstraintComponent", p.path, `SELECT DISTINCT ?f WHERE { ${T} FILTER NOT EXISTS { ${pathPat("?f", p.path, litS(p.hasValue))} } }`);
      }
    }
    return out;
  }
  /**
   * Validate with a query function `run(sparql) → Array<Map<string, Term>>` (Oxigraph).
   * Returns { conforms, results: [...], byShape: [{id, title, severity, violations}], checked }.
   */
  function validate(run, opts = {}) {
    const results = [];
    const byShape = new Map();
    const limit = opts.limitPerConstraint || 2000;
    for (const q of queries()) {
      const rows = run(q.query);
      const key = q.shape.id;
      if (!byShape.has(key)) byShape.set(key, { id: key, title: q.shape.title, severity: q.shape.severity, violations: 0, components: {} });
      const bs = byShape.get(key);
      bs.violations += rows.length;
      bs.components[q.component + (q.path ? " " + q.path : "")] = rows.length;
      for (const r of rows.slice(0, limit)) results.push({ shape: key, severity: q.shape.severity, component: q.component, path: q.path, focus: r.get("f")?.value, value: r.get("v")?.value, message: q.shape.title });
    }
    const violations = [...byShape.values()].filter((s) => s.severity === "Violation").reduce((a, s) => a + s.violations, 0);
    return { conforms: violations === 0, violations, warnings: [...byShape.values()].filter((s) => s.severity === "Warning").reduce((a, s) => a + s.violations, 0), results, byShape: [...byShape.values()], checked: queries().length };
  }

  /**
   * Validate with the full SHACL Core engine (shacl.js) instead of the SPARQL translation.
   * data: a KG.RDF dataset, an Oxigraph store, N-Quads text or a KG.SHACL.TermGraph (all graphs are read as one union graph). shapesTurtle defaults to the
   * built-in shapes; any SHACL Core shapes graph may be passed (e.g. uploaded by the user).
   * Returns the same summary as validate() plus engine metadata; results are grouped by the
   * node shape that owns the failing (property) shape.
   */
  function validateCore(ox, data, shapesTurtle = toTurtle(), opts = {}) {
    const SH = "http://www.w3.org/ns/shacl#";
    const t0 = (typeof performance !== "undefined" ? performance : Date).now();
    const G = KG.SHACL.graphFromText(ox, shapesTurtle, "text/turtle");
    // one bulk read into a JS index: per-call Oxigraph match() crosses the WASM boundary and is ~100× slower
    const D = data instanceof KG.SHACL.TermGraph ? data
      : Array.isArray(data?.quads) ? KG.SHACL.TermGraph.fromDataset(data) // KG.RDF dataset: fastest, no WASM terms
      : typeof data === "string" ? KG.SHACL.graphFromText(ox, data, opts.format || "application/n-quads")
      : new KG.SHACL.TermGraph(data.match(null, null, null, null));
    const v = new KG.SHACL.Validator(ox, D, G);
    const rep = v.validate({ limit: opts.limit || 200000 });
    const ownerOf = (sh) => {
      let cur = sh;
      for (let i = 0; i < 8; i++) {
        const up = G.match(null, ox.namedNode(SH + "property"), cur)[0];
        if (!up) break;
        cur = up.subject;
      }
      return cur;
    };
    const local = (t) => (t.termType === "NamedNode" ? t.value.replace(/^.*[#/]/, "") : "_:" + t.value);
    const builtIn = new Map(SHAPES.map((x) => [X("b2kgsh:" + x.id), x]));
    const byShape = new Map();
    const entry = (t) => {
      const k = t.termType + t.value;
      if (!byShape.has(k)) {
        const b = builtIn.get(t.value);
        const name = v.obj(G, t, SH + "name")?.value;
        const sev = (v.obj(G, t, SH + "severity")?.value || SH + "Violation").replace(SH, "");
        byShape.set(k, { id: b ? b.id : local(t), iri: t.termType === "NamedNode" ? t.value : null, title: b ? b.title : name || local(t), severity: b ? b.severity : sev, violations: 0, components: {} });
      }
      return byShape.get(k);
    };
    // list every node shape (even when it produced no results)
    const isShape = (t) => G.match(t, ox.namedNode(RDFT), ox.namedNode(SH + "NodeShape")).length || ["targetClass", "targetNode", "targetSubjectsOf", "targetObjectsOf"].some((p) => G.match(t, ox.namedNode(SH + p), null).length);
    const RDFT = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
    for (const q of G.match(null, null, null)) if (q.subject.termType === "NamedNode" && isShape(q.subject)) entry(q.subject);
    const results = [];
    const limit = opts.limitPerShape || 2000;
    for (const r of rep.results) {
      const owner = ownerOf(r.sourceShape);
      const e = entry(owner);
      const sev = r.severity.value.replace(SH, "");
      if (!builtIn.has(owner.value)) e.severity = e.violations ? e.severity : sev;
      e.violations++;
      const comp = "sh:" + r.sourceConstraintComponent.replace(SH, "").replace(/ConstraintComponent$/, "");
      const ck = comp + (r.pathKey ? " " + r.pathKey : "");
      e.components[ck] = (e.components[ck] || 0) + 1;
      if (e.violations <= limit) results.push({ shape: e.id, severity: sev, component: comp, path: r.pathKey || "", focus: r.focusNode.value, value: r.value?.value, message: r.message?.length ? r.message.join(" ") : e.title });
    }
    const list = [...byShape.values()];
    const count = (sev) => rep.results.filter((r) => r.severity.value === SH + sev).length;
    return {
      engine: "SHACL Core engine (shacl.js)", custom: !!opts.custom,
      conforms: rep.conforms, violations: count("Violation"), warnings: count("Warning"), infos: count("Info"),
      results, byShape: list, checked: rep.focusChecks, shapes: rep.shapes, truncated: rep.results.length >= (opts.limit || 200000),
      ms: (typeof performance !== "undefined" ? performance : Date).now() - t0, report: rep,
    };
  }

  KG.Shapes = { SHAPES, toTurtle, queries, validate, validateCore };
})((window.KG = window.KG || {}));
