/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * shapes.js — SHACL shapes for the generated graph profiles, and an
 * in-browser evaluator for the SHACL Core subset they use.
 *
 * The shapes are defined once (below) and turned into
 *   (1) a Turtle shapes graph (export; validated with pySHACL in the tests), and
 *   (2) SPARQL queries evaluated on the Oxigraph store in the browser.
 * Supported: targets sh:targetClass / targetSubjectsOf / targetObjectsOf; paths
 * IRI or sh:inversePath; sh:minCount, sh:maxCount, sh:datatype, sh:nodeKind,
 * sh:pattern, sh:in, sh:hasValue, sh:class, and node-level sh:or of
 * sh:class / (path + sh:hasValue) / (path + sh:minCount 1) alternatives.
 * Subclass reasoning (rdfs:subClassOf*) is not applied because the exported
 * data graph contains no subclass axioms; pySHACL behaves the same on it.
 */
(function (KG) {
  "use strict";
  const NS = KG.Vocab.NS;
  NS.b2kgsh = "https://isaddiq.github.io/BIM2KG/shapes#";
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

  KG.Shapes = { SHAPES, toTurtle, queries, validate };
})((window.KG = window.KG || {}));
