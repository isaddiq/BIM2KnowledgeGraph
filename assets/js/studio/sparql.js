/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * sparql.js — SPARQL 1.1 querying with Oxigraph (WebAssembly, loaded on demand
 * from the CDN; no data leaves the browser). The store holds the RDF dataset of
 * the selected graph profile, with named graphs queried as one union graph.
 */
(function (KG) {
  "use strict";
  const NS = KG.Vocab.NS;
  const OX_VERSION = "0.5.13";
  let ox = null;

  /** Use an already-loaded Oxigraph module (Node tests) or load the web build. */
  async function engine() {
    if (ox) return ox;
    if (KG.Sparql._engine) return (ox = KG.Sparql._engine);
    const mod = await import(`https://cdn.jsdelivr.net/npm/oxigraph@${OX_VERSION}/web.js`);
    await mod.default();
    ox = mod;
    return ox;
  }

  const MIME = { ttl: "text/turtle", trig: "application/trig", nt: "application/n-triples", nq: "application/n-quads", jsonld: "application/ld+json", rdfxml: "application/rdf+xml" };

  /** Build a query store for a model / profile. Returns a session object. */
  async function createStore(model, opts = {}) {
    const o = await engine();
    const t0 = performance.now();
    const ds = KG.RDF.buildDataset(model, opts);
    const nq = KG.RDF.serialize(ds, "nq");
    const t1 = performance.now();
    const store = new o.Store();
    store.load(nq, { format: MIME.nq });
    const t2 = performance.now();
    const idOf = KG.RDF.identity(model, ds.base);
    const back = new Map();
    for (const id of model.nodes.keys()) back.set(idOf(id), id);
    return { store, ds, base: ds.base, back, model, profile: ds.selection.profile.id, size: store.size, timing: { buildMs: t1 - t0, loadMs: t2 - t1 } };
  }

  /** Add PREFIX declarations for known prefixes that the query uses but does not declare. */
  function withPrefixes(q, extra = {}) {
    const all = { ...NS, ...extra };
    const declared = new Set([...q.matchAll(/PREFIX\s+([A-Za-z][\w-]*)?:/gi)].map((m) => m[1] || ""));
    const body = q.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|<[^>\s]*>|#[^\n]*)/g, " ");
    const used = new Set([...body.matchAll(/(?:^|[\s(,;\/^|!{}\[\]])([A-Za-z][\w-]*):(?![\/])/g)].map((m) => m[1]));
    const add = [...used].filter((p) => !declared.has(p) && all[p]).map((p) => `PREFIX ${p}: <${all[p]}>`);
    return { query: (add.length ? add.join("\n") + "\n" : "") + q, added: add.length };
  }

  /** Explain common Oxigraph error messages in plain words. */
  function explain(err) {
    const m = String(err?.message || err);
    const hints = [];
    if (/prefix/i.test(m)) hints.push("A prefix is not declared. Known prefixes (bot:, b2kg:, props:, qudt: …) are added automatically; declare others with PREFIX.");
    if (/expected/i.test(m)) hints.push("Syntax error near the position given. Check braces { }, dots between triple patterns and quotes around literals.");
    if (/variable/i.test(m)) hints.push("A variable in SELECT or ORDER BY is not bound in WHERE, or GROUP BY is missing for an aggregate.");
    if (/aggregate|group/i.test(m)) hints.push("Every selected variable must be grouped (GROUP BY) when aggregates such as COUNT are used.");
    return { message: m, hints };
  }

  function run(session, query) {
    const { query: q, added } = withPrefixes(query);
    const t0 = performance.now();
    let res;
    try {
      res = session.store.query(q, { use_default_graph_as_union: true });
    } catch (e) {
      return { ok: false, error: explain(e), query: q };
    }
    const ms = performance.now() - t0;
    if (typeof res === "boolean") return { ok: true, kind: "ask", value: res, ms, query: q, added };
    if (typeof res === "string") return { ok: true, kind: "text", value: res, ms, query: q, added };
    // duck-typed: binding rows are Maps, CONSTRUCT / DESCRIBE results are quads (works across realms)
    if (Array.isArray(res) && res.length && res[0] && res[0].subject !== undefined && typeof res[0].get !== "function") {
      return { ok: true, kind: "graph", quads: res.length, ms, query: q, added, rows: res.slice(0, 5000).map((qd) => ({ s: term(qd.subject), p: term(qd.predicate), o: term(qd.object) })), vars: ["s", "p", "o"] };
    }
    const vars = projection(q);
    for (const row of res) for (const k of row.keys()) if (!vars.includes(k)) vars.push(k);
    return { ok: true, kind: "select", vars, rows: res.map((row) => Object.fromEntries([...row.entries()].map(([k, v]) => [k, term(v)]))), ms, query: q, added };
  }
  /** Variables of the SELECT clause in order: ?x at depth 0 and "(… AS ?x)" at depth 1. */
  function projection(q) {
    const m = /\bSELECT\s+(?:DISTINCT\s+|REDUCED\s+)?/i.exec(q);
    if (!m) return [];
    const out = [];
    let depth = 0;
    for (let i = m.index + m[0].length; i < q.length; i++) {
      const c = q[i];
      if (c === "(") depth++;
      else if (c === ")") depth--;
      else if (c === "*" && depth === 0) return [];
      else if (depth === 0 && (c === "{" || /^(WHERE|FROM)\b/i.test(q.slice(i, i + 5)))) break;
      else if (c === "?" || c === "$") {
        const v = /^[?$](\w+)/.exec(q.slice(i))[1];
        const before = q.slice(Math.max(0, i - 4), i);
        if (depth === 0 || (depth === 1 && /AS\s*$/i.test(before))) out.push(v);
        i += v.length;
      }
    }
    return [...new Set(out)];
  }
  const term = (t) => (t ? { type: t.termType, value: t.value, datatype: t.datatype?.value, lang: t.language || undefined } : null);

  function toCSV(r) {
    const cell = (v) => {
      if (v == null) return "";
      const s = String(v.value ?? v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return [r.vars.join(","), ...r.rows.map((row) => r.vars.map((v) => cell(row[v])).join(","))].join("\n");
  }
  /** W3C SPARQL 1.1 Query Results JSON. */
  function toJSON(r) {
    const b = (t) => (t.type === "NamedNode" ? { type: "uri", value: t.value } : t.type === "BlankNode" ? { type: "bnode", value: t.value } : { type: "literal", value: t.value, ...(t.lang ? { "xml:lang": t.lang } : t.datatype && t.datatype !== NS.xsd + "string" ? { datatype: t.datatype } : {}) });
    return JSON.stringify({ head: { vars: r.vars }, results: { bindings: r.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([, v]) => v).map(([k, v]) => [k, b(v)]))) } }, null, 1);
  }

  // ── Templates (aligned to the predicates BIM2KG emits; parameters pre-filled from the model) ──
  const q = (s) => s.trim().replace(/^ {6}/gm, "");
  const str = (s) => '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  function params(m) {
    const first = (pred) => [...m.nodes.values()].find(pred);
    const storey = m.storeys.length ? m.nodes.get(m.storeys[Math.min(1, m.storeys.length - 1)]) : null;
    const space = first((n) => n.cls === "IfcSpace" && m.outE(n.id, "accessTo").length + m.inE(n.id, "accessTo").length > 0) || first((n) => n.cls === "IfcSpace");
    const mat = [...m.nodes.values()].filter((n) => n.kind === "Material").sort((a, b) => m.inE(b.id, "hasMaterial").length - m.inE(a.id, "hasMaterial").length)[0];
    const sys = [...m.nodes.values()].filter((n) => n.kind === "System").sort((a, b) => m.inE(b.id, "memberOf").length - m.inE(a.id, "memberOf").length)[0];
    const zone = first((n) => n.kind === "Zone");
    return { storey: storey?.label || "Level 1", space: space?.label || "Room", material: mat?.label || "Concrete", system: sys?.label || "System", zone: zone?.label || "Zone", cls: "IfcWall", prop: "FireRating" };
  }
  function templates(m) {
    const p = params(m);
    return [
      { id: "storeys", title: "All building storeys", query: q(`
      SELECT ?storey ?name ?elevation WHERE {
        ?storey b2kg:ifcClass "IfcBuildingStorey" ; rdfs:label ?name .
        OPTIONAL { ?storey b2kg:elevation ?elevation }
      } ORDER BY ?elevation`) },
      { id: "rooms-on-storey", title: "Rooms on a storey", param: "storey", query: q(`
      SELECT ?space ?name ?longName WHERE {
        ?storey b2kg:ifcClass "IfcBuildingStorey" ; rdfs:label ${str(p.storey)} ;
                b2kg:aggregates ?space .
        ?space b2kg:ifcClass "IfcSpace" ; rdfs:label ?name .
        OPTIONAL { ?space b2kg:longName ?longName }
      } ORDER BY ?name`) },
      { id: "doors-of-room", title: "Doors connecting a room to other rooms", param: "space", query: q(`
      # accessTo is derived (rule R-ACCESS); the door is recorded on the statement in the provenance graph
      SELECT ?room ?door ?doorClass ?otherRoom ?verification WHERE {
        ?room rdfs:label ${str(p.space)} .
        ?st a rdf:Statement ; rdf:predicate b2kg:accessTo ; b2kg:viaElement ?door ;
            b2kg:verificationState ?verification .
        { ?st rdf:subject ?room ; rdf:object ?other } UNION { ?st rdf:object ?room ; rdf:subject ?other }
        ?door b2kg:ifcClass ?doorClass .
        ?other rdfs:label ?otherRoom .
      }`) },
      { id: "elements-by-material", title: "Elements using a material", param: "material", query: q(`
      SELECT ?element ?name ?class WHERE {
        ?material b2kg:ifcClass "IfcMaterial" ; rdfs:label ${str(p.material)} .
        { ?element b2kg:hasMaterial ?material } UNION { ?element b2kg:isTypedBy/b2kg:hasMaterial ?material }   # direct or via the element type
        ?element a b2kg:Element ; rdfs:label ?name ; b2kg:ifcClass ?class .
      } ORDER BY ?class ?name`) },
      { id: "elements-by-class", title: "Elements of an IFC class (and its StandardCase subtypes)", param: "cls", query: q(`
      SELECT ?element ?name ?globalId ?class WHERE {
        ?element a b2kg:Element ; b2kg:ifcClass ?class ; rdfs:label ?name .
        OPTIONAL { ?element b2kg:globalId ?globalId }
        FILTER (?class IN (${str(p.cls)}, ${str(p.cls + "StandardCase")}, ${str(p.cls + "ElementedCase")}))
      } ORDER BY ?name`) },
      { id: "system-members", title: "MEP components of a system", param: "system", query: q(`
      SELECT ?component ?name ?class WHERE {
        ?system rdfs:label ${str(p.system)} ; b2kg:kind "System" .
        ?component b2kg:memberOf ?system ; rdfs:label ?name ; b2kg:ifcClass ?class .
      } ORDER BY ?class ?name`) },
      { id: "missing-property", title: "Elements missing a property (own or type property sets)", param: "prop", query: q(`
      # needs property-set nodes: use the L0 full-fidelity profile
      SELECT ?element ?name ?class WHERE {
        ?element a bot:Element ; rdfs:label ?name ; b2kg:ifcClass ?class .
        MINUS { ?element b2kg:hasPropertySet/b2kg:hasProperty/b2kg:propertyName ${str(p.prop)} }
        MINUS { ?element b2kg:isTypedBy/b2kg:hasPropertySet/b2kg:hasProperty/b2kg:propertyName ${str(p.prop)} }
      } ORDER BY ?class ?name LIMIT 500`) },
      { id: "untyped", title: "Components without a type assignment", query: q(`
      SELECT ?class (COUNT(?element) AS ?untyped) WHERE {
        ?element a bot:Element ; b2kg:ifcClass ?class .
        FILTER NOT EXISTS { ?element b2kg:isTypedBy ?type }
      } GROUP BY ?class ORDER BY DESC(?untyped)`) },
      { id: "material-incomplete", title: "Components with incomplete material information", query: q(`
      SELECT ?element ?name ?class ?problem WHERE {
        ?element a bot:Element ; rdfs:label ?name ; b2kg:ifcClass ?class .
        { MINUS { ?element b2kg:hasMaterial ?m } MINUS { ?element b2kg:isTypedBy/b2kg:hasMaterial ?m } BIND("no material assignment" AS ?problem) }
        UNION
        { { ?element b2kg:hasMaterial ?m } UNION { ?element b2kg:isTypedBy/b2kg:hasMaterial ?m }
          FILTER NOT EXISTS { ?m b2kg:massDensity ?d } BIND("material without mass density" AS ?problem) }
      } ORDER BY ?problem ?class LIMIT 1000`) },
      { id: "topology", title: "Spatial and topological relationships with their origin", query: q(`
      SELECT ?a ?relation ?b ?origin ?verification ?rule WHERE {
        VALUES ?relation { b2kg:adjacentTo b2kg:accessTo b2kg:sharesBoundaryElement b2kg:above }
        ?st rdf:subject ?s ; rdf:predicate ?relation ; rdf:object ?o ;
            b2kg:origin ?origin ; b2kg:verificationState ?verification .
        OPTIONAL { ?st b2kg:ruleId ?rule }
        ?s rdfs:label ?a . ?o rdfs:label ?b .
      } LIMIT 1000`) },
      { id: "zone-elements", title: "Spaces and elements within a zone", param: "zone", query: q(`
      SELECT ?space ?spaceName ?element ?elementName WHERE {
        ?zone b2kg:kind "Zone" ; rdfs:label ${str(p.zone)} .
        ?space b2kg:memberOf ?zone ; rdfs:label ?spaceName .
        OPTIONAL { ?space b2kg:contains ?element . ?element rdfs:label ?elementName }
      }`) },
      { id: "quantities", title: "All quantities with their units", query: q(`
      SELECT ?name ?unit ?unitSymbol ?unitSource (COUNT(?q) AS ?values) (MIN(?v) AS ?min) (MAX(?v) AS ?max) WHERE {
        ?x b2kg:hasQuantity ?q .
        ?q b2kg:propertyName ?name ; qudt:numericValue ?v ; b2kg:unitSource ?unitSource .
        OPTIONAL { ?q qudt:hasUnit ?unit } OPTIONAL { ?q b2kg:unitSymbol ?unitSymbol }
      } GROUP BY ?name ?unit ?unitSymbol ?unitSource ORDER BY ?name`) },
      { id: "derived-by-rule", title: "Derived statements per rule", query: q(`
      SELECT ?rule ?origin ?verification (COUNT(?st) AS ?statements) WHERE {
        ?st a rdf:Statement ; b2kg:origin ?origin ; b2kg:verificationState ?verification .
        FILTER (?origin != "explicit")
        OPTIONAL { ?st b2kg:ruleId ?rule }
      } GROUP BY ?rule ?origin ?verification ORDER BY ?rule`) },
      { id: "trace", title: "Trace an element to its IFC source", param: "cls", query: q(`
      SELECT ?element ?globalId ?stepId ?class ?file ?sha256 WHERE {
        ?element a b2kg:Element ; b2kg:ifcClass ?class ; b2kg:stepId ?stepId ; b2kg:sourceModel ?model .
        OPTIONAL { ?element b2kg:globalId ?globalId }
        ?model dcterms:title ?file . OPTIONAL { ?model b2kg:sha256 ?sha256 }
        FILTER (STRSTARTS(?class, ${str(p.cls)}))
      } LIMIT 20`) },
    ];
  }

  KG.Sparql = { OX_VERSION, engine, createStore, run, withPrefixes, explain, templates, params, toCSV, toJSON, MIME, _engine: null };
})((window.KG = window.KG || {}));
