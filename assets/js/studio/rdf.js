/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * rdf.js — RDF dataset construction and serialisation.
 *
 * buildDataset() turns a profile selection of the semantic model into quads.
 * Named graphs separate extracted statements (graph/asserted), derived
 * statements (graph/derived), statement-level provenance (graph/provenance)
 * and export metadata (graph/meta). Serialisers: Turtle, TriG, N-Triples,
 * N-Quads, JSON-LD and RDF/XML. Formats without named graphs (Turtle,
 * N-Triples, RDF/XML) merge the graphs into the default graph.
 */
(function (KG) {
  "use strict";
  const S = KG.Schema;
  const V = KG.Vocab;
  const NS = V.NS;

  // ── Terms ──
  const iri = (v) => ({ t: "I", v });
  const bnode = (v) => ({ t: "B", v });
  const XSD = NS.xsd;
  const lit = (v, dt, lang) => ({ t: "L", v: clean(String(v)), dt: lang ? NS.rdf + "langString" : dt || XSD + "string", lang });
  /** Expand "prefix:local" against the namespace table. */
  function X(curie) {
    const i = curie.indexOf(":");
    const ns = NS[curie.slice(0, i)];
    if (!ns) throw new Error("Unknown prefix in " + curie);
    return ns + curie.slice(i + 1);
  }
  const I = (curie) => iri(X(curie));
  /** Replace lone surrogates (invalid in every RDF syntax) with U+FFFD. */
  function clean(s) {
    return s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g, (m, p) => (p !== undefined && m.length === 2 ? p + "�" : "�"));
  }
  function typedLiteral(v, ifcType) {
    if (typeof v === "boolean") return lit(v ? "true" : "false", XSD + "boolean");
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return null;
      if (Number.isInteger(v) && /IfcInteger|IfcCountMeasure|IfcQuantityCount|^INTEGER$/i.test(ifcType || "")) return lit(String(v), XSD + "integer");
      return lit(String(v), XSD + "double");
    }
    if (v == null || v === "") return null;
    const s = String(v);
    if (/IfcDateTime/i.test(ifcType || "") && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/.test(s)) return lit(s.length === 16 ? s + ":00" : s, XSD + "dateTime");
    if (/IfcDate$/i.test(ifcType || "") && /^\d{4}-\d{2}-\d{2}$/.test(s)) return lit(s, XSD + "date");
    return lit(s);
  }
  function camel(s) {
    const parts = String(s).replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/);
    const out = parts.map((p, i) => (i === 0 ? p.charAt(0).toLowerCase() + p.slice(1) : p.charAt(0).toUpperCase() + p.slice(1))).join("");
    return /^[A-Za-z]/.test(out) ? out : "p" + out;
  }
  const enc = (s) => encodeURIComponent(String(s)).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

  // ── Identity policy ──
  /**
   * IRIs: <base>entity/<GlobalId> when the GlobalId is unique within the source model,
   * otherwise <base>step/<STEP id>. The base defaults to urn:bim2kg:<first 16 hex of SHA-256>/
   * so identical GlobalIds in different files never collide.
   */
  function identity(m, base) {
    const counts = new Map();
    for (const n of m.nodes.values()) if (n.guid) counts.set(n.guid, (counts.get(n.guid) || 0) + 1);
    const cache = new Map();
    return (id) => {
      if (cache.has(id)) return cache.get(id);
      const n = m.nodes.get(id);
      let v;
      if (!n) v = base + "unknown/" + enc(id);
      else if (n.virtual) v = base + "virtual/" + enc(id);
      else if (n.guid && counts.get(n.guid) === 1 && /^[0-9A-Za-z_$]{22}$/.test(n.guid)) v = base + "entity/" + enc(n.guid);
      else if (n.ifcId != null) v = base + "step/" + n.ifcId;
      else v = base + "node/" + enc(id);
      cache.set(id, v);
      return v;
    };
  }
  function defaultBase(m) {
    const h = (m.meta.sourceHash || "").slice(0, 16) || "nohash-" + (m.meta.fileName || "model").replace(/[^A-Za-z0-9]+/g, "_");
    return `urn:bim2kg:${h}/`;
  }

  const KIND_CLASS = { Project: "Project", Spatial: "SpatialElement", Element: "Element", Type: "TypeObject", Material: "Material", Classification: "ClassificationReference", ClassSystem: "ClassificationSystem", System: "SystemGroup", Zone: "SystemGroup", Group: "SystemGroup", Port: "Port", Opening: "Opening", Document: "Document", Process: "Process", Actor: "Actor", Control: "Control", Resource: "Resource", Exterior: "Exterior" };

  /**
   * Build the RDF dataset.
   * opts: { profile, ontologies: Set|Array, includeDerived, includeCandidates, namedGraphs, statementProvenance, base, robot, ids, extra }
   * Returns { quads, graphs, base, stats, warnings, mapping, selection }.
   */
  function buildDataset(m, opts = {}) {
    const ont = new Set(opts.ontologies || V.ONTOLOGIES.filter((o) => o.default).map((o) => o.id));
    ont.add("prov");
    const base = opts.base || defaultBase(m);
    const named = opts.namedGraphs !== false;
    const G = {
      asserted: iri(base + "graph/asserted"),
      derived: iri(base + "graph/derived"),
      provenance: iri(base + "graph/provenance"),
      meta: iri(base + "graph/meta"),
    };
    const g = (k) => (named ? G[k] : null);
    const sel = KG.Profiles.select(m, opts.profile || "semantic", opts);
    const P = sel.profile;
    const idOf = identity(m, base);
    const quads = [];
    const q = (s, p, o, gr) => { if (o) quads.push([s, p, o, gr || null]); };
    const warnings = [];
    const mapping = { classes: {}, predicates: {}, unmapped: {}, ifcowlMissing: {} };
    const bump = (obj, k) => (obj[k] = (obj[k] || 0) + 1);

    const owl = ont.has("ifcowl") ? V.ifcowlFor(m.meta.schema) : null;
    const owlSet = owl ? KG.IfcOwlClasses?.[owl.classes] : null;
    if (ont.has("ifcowl") && !owl) warnings.push(`No ifcOWL ontology exists for ${m.meta.schema || "this schema"}; ifcOWL class alignment was skipped.`);

    const model = iri(base + "model");
    const source = iri(base + "source");
    const activity = iri(base + "activity/conversion");
    const agent = iri("https://github.com/isaddiq/BIM2KnowledgeGraph");
    const A = I("rdf:type");
    const LABEL = I("rdfs:label");
    const B = (l) => I("b2kg:" + l);

    // ── Metadata & PROV-O ──
    const mg = g("meta");
    q(model, A, B("Model"), mg);
    q(model, I("dcterms:title"), lit(m.meta.fileName), mg);
    q(model, B("sha256"), m.meta.sourceHash ? lit(m.meta.sourceHash) : null, mg);
    q(model, B("ifcSchema"), lit(m.meta.schema || ""), mg);
    q(model, B("graphProfile"), lit(P.id), mg);
    q(model, B("converterVersion"), lit(V.VERSION), mg);
    q(model, B("mappingVersion"), lit(V.MAPPING_VERSION), mg);
    q(model, B("lengthUnit"), m.meta.units?.LENGTHUNIT ? lit(m.meta.units.LENGTHUNIT) : null, mg);
    q(model, I("dcterms:created"), lit(new Date().toISOString(), XSD + "dateTime"), mg);
    q(model, I("prov:wasGeneratedBy"), activity, mg);
    q(model, I("prov:wasDerivedFrom"), source, mg);
    q(source, A, I("prov:Entity"), mg);
    q(source, I("dcterms:title"), lit(m.meta.fileName), mg);
    q(source, B("sha256"), m.meta.sourceHash ? lit(m.meta.sourceHash) : null, mg);
    q(source, B("ifcSchema"), lit(m.meta.schema || ""), mg);
    if (m.meta.application) q(source, I("dcterms:creator"), lit(m.meta.application), mg);
    q(activity, A, I("prov:Activity"), mg);
    q(activity, LABEL, lit("IFC to knowledge graph conversion", null, "en"), mg);
    q(activity, I("prov:used"), source, mg);
    q(activity, I("prov:wasAssociatedWith"), agent, mg);
    q(activity, I("prov:startedAtTime"), lit(m.meta.convertedAt || new Date().toISOString(), XSD + "dateTime"), mg);
    q(activity, I("prov:endedAtTime"), lit(new Date().toISOString(), XSD + "dateTime"), mg);
    q(activity, B("parameters"), lit(JSON.stringify({ profile: P.id, ontologies: [...ont].sort(), includeDerived: opts.includeDerived !== false, includeCandidates: opts.includeCandidates !== false, enrichment: m.meta.enrichment?.settings || null, robot: P.id === "robot" ? { ...KG.Profiles.DEFAULT_ROBOT, ...(opts.robot || {}) } : undefined })), mg);
    q(agent, A, I("prov:SoftwareAgent"), mg);
    q(agent, LABEL, lit(`BIM2KnowledgeGraph ${V.VERSION}`), mg);
    if (opts.exchange) {
      // graph restricted to a contracted information exchange (IDS): record which one
      const ex = iri(base + "exchange");
      q(activity, I("prov:used"), ex, mg);
      q(ex, A, I("prov:Entity"), mg);
      q(ex, I("dcterms:title"), lit(opts.exchange.title || opts.exchange.file || "IDS"), mg);
      q(ex, I("dcterms:source"), opts.exchange.file ? lit(opts.exchange.file) : null, mg);
      q(ex, B("sha256"), opts.exchange.sha256 ? lit(opts.exchange.sha256) : null, mg);
      q(ex, I("dcterms:description"), lit(opts.exchange.note || "Information Delivery Specification (buildingSMART IDS) the graph was restricted to."), mg);
    }

    // ── Nodes ──
    const ag = g("asserted");
    const pg = g("provenance");
    // optional property filter (exchange graph): keep(n, ps, p); a shared property-set node keeps the union (n = null)
    const keep = typeof opts.propFilter === "function" ? opts.propFilter : null;
    const emitPropsOf = (n, s) => {
      const sets = m.propertySets(n).filter((ps) => !ps.inherited);
      for (const ps0 of sets) {
        const ps = keep ? { ...ps0, props: ps0.props.filter((p) => keep(n, ps0, p)) } : ps0;
        if (keep && !ps.props.length) continue;
        if (P.psetNodes) {
          const pnode = iri(base + "pset/" + ps.id);
          q(s, B("hasPropertySet"), pnode, ag);
          if (!emittedPsets.has(ps.id)) {
            emittedPsets.add(ps.id);
            q(pnode, A, B("PropertySet"), ag);
            q(pnode, LABEL, lit(ps.name), ag);
            q(pnode, B("stepId"), lit(String(ps.id), XSD + "integer"), ag);
            for (const p of keep ? ps0.props.filter((x) => keep(null, ps0, x)) : ps.props) {
              const pn = iri(base + "property/" + ps.id + "-" + (p.stepId ?? camel(p.name)) + (p.name.includes(".") ? "-" + camel(p.name) : ""));
              q(pnode, B("hasProperty"), pn, ag);
              q(pn, A, B("Property"), ag);
              q(pn, B("propertyName"), lit(p.name), ag);
              q(pn, B("value"), typedLiteral(p.value, p.datatype), ag);
              q(pn, B("ifcValueType"), p.datatype ? lit(p.datatype) : null, ag);
              q(pn, B("unitSymbol"), p.unit ? lit(p.unit) : null, ag);
              if (ont.has("qudt") && p.unitQudt) q(pn, I("qudt:hasUnit"), I(p.unitQudt), ag);
              q(pn, B("unitSource"), p.unit ? lit(p.unitSource || "") : null, ag);
            }
          }
        }
        if (!P.literals) continue;
        for (const p of ps.props) {
          if (p.value == null || p.value === "") continue;
          const o = typedLiteral(p.value, p.datatype);
          if (!o) continue;
          if (ont.has("opm")) {
            const pn = iri(`${idOf(n.id)}/property/${camel(ps.name)}.${camel(p.name)}`);
            const st = iri(`${idOf(n.id)}/property/${camel(ps.name)}.${camel(p.name)}/state`);
            q(s, I("props:" + camel(p.name)), pn, ag);
            q(pn, A, I("opm:Property"), ag);
            q(pn, B("propertySetName"), lit(ps.name), ag);
            q(pn, I("opm:hasPropertyState"), st, ag);
            q(st, A, I("opm:PropertyState"), ag);
            q(st, A, I("opm:CurrentPropertyState"), ag);
            q(st, I("schema:value"), o, ag);
            q(st, I("prov:generatedAtTime"), lit(m.meta.convertedAt || new Date().toISOString(), XSD + "dateTime"), ag);
          } else if (ont.has("props")) q(s, I("props:" + camel(p.name)), o, ag);
          if (ont.has("qudt") && typeof p.value === "number" && (p.quantity || p.unitQudt)) {
            const qv = iri(`${idOf(n.id)}/quantity/${ps.id}-${p.stepId ?? camel(p.name)}`);
            q(s, B("hasQuantity"), qv, ag);
            q(qv, A, I("qudt:QuantityValue"), ag);
            q(qv, I("qudt:numericValue"), lit(String(p.value), XSD + "double"), ag);
            if (p.unitQudt) q(qv, I("qudt:hasUnit"), I(p.unitQudt), ag);
            else if (p.unit) bump(mapping.unmapped, "unit " + p.unit);
            const qk = V.QUANTITY_KIND[p.unitType];
            if (qk) q(qv, I("qudt:hasQuantityKind"), I("quantitykind:" + qk), ag);
            q(qv, B("propertyName"), lit(p.name), ag);
            q(qv, B("propertySetName"), lit(ps.name), ag);
            q(qv, B("unitSymbol"), p.unit ? lit(p.unit) : null, ag);
            q(qv, B("unitSource"), lit(p.unitSource || "none"), ag);
          }
        }
      }
    };
    const emittedPsets = new Set();
    const nodeList = [...sel.nodes].map((id) => m.nodes.get(id));
    for (const n of nodeList) {
      const s = iri(idOf(n.id));
      q(s, A, B(KIND_CLASS[n.kind] || "Element"), ag);
      q(s, LABEL, lit(n.label), ag);
      if (n.guid) q(s, B("globalId"), lit(n.guid), ag);
      if (n.ifcId != null) q(s, B("stepId"), lit(String(n.ifcId), XSD + "integer"), ag);
      if (n.cls && n.cls !== "Exterior") q(s, B("ifcClass"), lit(n.cls), ag);
      q(s, B("kind"), lit(n.kind), ag);
      q(s, B("sourceModel"), model, ag);
      if (!n.virtual) q(s, I("prov:wasDerivedFrom"), source, ag);
      for (const [k, v] of [["predefinedType", n.predefinedType], ["objectType", n.objectType], ["tag", n.tag], ["longName", n.longName], ["description", n.description], ["presentationLayer", n.layer], ["discipline", n.kind === "Element" ? n.domain : ""], ["disciplineReason", n.kind === "Element" ? n.domainReason : ""], ["taskIdentification", n.taskId], ["status", n.status], ["scheduleStart", n.scheduleStart], ["scheduleFinish", n.scheduleFinish], ["scheduleDuration", n.scheduleDuration]]) if (v) q(s, B(k), lit(v), ag);
      for (const [k, v] of [["elevation", n.elevation], ["overallWidth", n.overallWidth], ["overallHeight", n.overallHeight]]) if (typeof v === "number") q(s, B(k), lit(String(v), XSD + "double"), ag);
      if (typeof n.isMilestone === "boolean") q(s, B("isMilestone"), lit(String(n.isMilestone), XSD + "boolean"), ag);
      if (n.massDensity) q(s, B("massDensity"), lit(String(n.massDensity.value), XSD + "double"), ag);
      if (n.derivedMass) {
        const qv = iri(idOf(n.id) + "/quantity/derived-mass");
        const dg = g("derived");
        q(s, B("derivedMass"), lit(String(n.derivedMass.value), XSD + "double"), dg);
        if (ont.has("qudt")) {
          q(s, B("hasQuantity"), qv, dg);
          q(qv, A, I("qudt:QuantityValue"), dg);
          q(qv, I("qudt:numericValue"), lit(String(n.derivedMass.value), XSD + "double"), dg);
          q(qv, I("qudt:hasUnit"), I("unit:KiloGM"), dg);
          q(qv, I("qudt:hasQuantityKind"), I("quantitykind:Mass"), dg);
          q(qv, B("propertyName"), lit("DerivedMass"), dg);
          q(qv, B("method"), lit(n.derivedMass.method), dg);
          q(qv, B("origin"), lit("derived"), dg);
        }
      }
      // ontology classes
      if (owl && n.cls && n.cls.startsWith("Ifc")) {
        if (owlSet?.has(n.cls)) { q(s, A, iri(owl.ns + n.cls), ag); bump(mapping.classes, "ifcOWL"); }
        else bump(mapping.ifcowlMissing, n.cls);
      }
      const add = (id, cls) => { if (ont.has(id) && cls) { q(s, A, I(cls), ag); bump(mapping.classes, id); return true; } return false; };
      const botC = V.botClass(n);
      if (ont.has("bot") && !add("bot", botC) && ["Element", "Spatial"].includes(n.kind)) bump(mapping.unmapped, "BOT " + n.cls);
      add("beo", V.beoClass(n));
      add("brick", V.brickClass(n));
      add("s4bldg", V.s4bldgClass(n));
      if (ont.has("sosa") && n.cls === "IfcSensor") {
        q(s, A, I("sosa:Sensor"), ag);
        bump(mapping.classes, "sosa");
        if (n.predefinedType) {
          const op = iri(base + "observableProperty/" + enc(n.predefinedType));
          q(s, I("sosa:observes"), op, ag);
          q(op, A, I("sosa:ObservableProperty"), ag);
          q(op, LABEL, lit(n.predefinedType.replace(/SENSOR$/, "").toLowerCase() || n.predefinedType), ag);
        }
      }
      if (ont.has("geo") && n.cls === "IfcSite" && n.latitude != null && n.longitude != null) {
        const geom = iri(idOf(n.id) + "/geometry/refpoint");
        q(s, A, I("geo:Feature"), ag);
        q(s, I("geo:hasGeometry"), geom, ag);
        q(geom, A, I("geo:Geometry"), ag);
        q(geom, I("geo:asWKT"), lit(`POINT(${n.longitude} ${n.latitude})`, X("geo:wktLiteral")), ag);
        bump(mapping.classes, "geo");
      }
      if (ont.has("omg") && n.ifcId != null && ["Element", "Spatial", "Opening"].includes(n.kind) && m.step) {
        const rep = KG.Step.refId(m.step.args(n.ifcId)[6]);
        if (rep && m.step.type(rep) === "IFCPRODUCTDEFINITIONSHAPE") {
          const geom = iri(idOf(n.id) + "/geometry/ifc");
          q(s, I("omg:hasGeometry"), geom, ag);
          q(geom, A, I("omg:Geometry"), ag);
          q(geom, I("fog:asIfc"), lit(`#${rep}`), ag);
          q(geom, B("stepId"), lit(String(rep), XSD + "integer"), ag);
          bump(mapping.classes, "omg");
        }
      }
      if (["Element", "Spatial", "System", "Zone", "Type", "Material", "Group"].includes(n.kind)) emitPropsOf(n, s);
    }

    // ── Edges ──
    const relNodes = new Set();
    const relIri = (rid) => iri(base + "rel/" + rid);
    const allEdges = sel.edges.concat(sel.extraEdges);
    const stmtCounter = new Map();
    for (const e of allEdges) {
      const a = m.nodes.get(e.s), b = m.nodes.get(e.t);
      if (!a || !b) continue;
      const s = iri(idOf(e.s)), o = iri(idOf(e.t));
      const p = S.PRED[e.pred] || S.PRED.related;
      const gr = e.origin === "explicit" ? ag : g("derived");
      const pIri = I(p.rdf);
      q(s, pIri, o, gr);
      bump(mapping.predicates, p.rdf);
      const extra = [];
      if (ont.has("bot")) extra.push(V.botPredicate(e, a, b));
      if (ont.has("brick")) {
        extra.push(V.brickPredicate(e, a, b));
        if (e.pred === "contains" && V.brickClass(b)?.startsWith("brick:") && V.brickClass(a)?.startsWith("rec:")) extra.push("^brick:hasLocation");
        if (e.pred === "controlledBy" && b.cls === "IfcSensor") extra.push("^brick:isPointOf");
      }
      if (ont.has("sosa") && e.pred === "controlledBy" && b.cls === "IfcSensor") {
        extra.push("^sosa:isHostedBy");
        q(s, A, I("sosa:Platform"), gr);
      }
      for (const x of extra) {
        if (!x) continue;
        const inv = x.startsWith("^");
        const pr = I(inv ? x.slice(1) : x);
        if (inv) q(o, pr, s, gr);
        else q(s, pr, o, gr);
        bump(mapping.predicates, x.replace(/^\^/, ""));
      }
      if (opts.statementProvenance === false) continue;
      const attrs = e.attrs || {};
      const key = `${enc(idOf(e.s).slice(base.length))}~${e.pred}~${enc(idOf(e.t).slice(base.length))}`;
      const k = (stmtCounter.get(key) || 0) + 1;
      stmtCounter.set(key, k);
      const st = iri(base + "statement/" + key + (k > 1 ? "~" + k : ""));
      q(st, A, I("rdf:Statement"), pg);
      q(st, I("rdf:subject"), s, pg);
      q(st, I("rdf:predicate"), pIri, pg);
      q(st, I("rdf:object"), o, pg);
      q(st, B("origin"), lit(e.origin || "explicit"), pg);
      q(st, B("verificationState"), lit(attrs.verification || (e.origin === "explicit" ? "source-asserted" : "deterministic")), pg);
      q(st, I("prov:wasDerivedFrom"), source, pg);
      if (attrs.rel) q(st, B("ifcRelClass"), lit(attrs.rel), pg);
      if (attrs.sourceAttribute) q(st, B("fromAttribute"), lit(attrs.sourceAttribute), pg);
      for (const rid of [attrs.relId, ...(attrs.relIds || [])].filter((x) => x != null)) {
        q(st, B("fromRelationship"), relIri(rid), pg);
        if (!relNodes.has(rid) && m.step) {
          relNodes.add(rid);
          const ri = relIri(rid);
          q(ri, A, B("RelationshipInstance"), pg);
          q(ri, B("ifcRelClass"), lit(S.canonical(m.step.type(rid) || "")), pg);
          q(ri, B("stepId"), lit(String(rid), XSD + "integer"), pg);
          const gid = KG.Step.str(m.step.args(rid)[0]);
          if (/^[0-9A-Za-z_$]{22}$/.test(gid)) q(ri, B("globalId"), lit(gid), pg);
        }
      }
      if (attrs.ruleId) q(st, B("ruleId"), lit(attrs.ruleId), pg);
      if (attrs.method) q(st, B("method"), lit(attrs.method), pg);
      if (attrs.params) q(st, B("parameters"), lit(JSON.stringify(attrs.params)), pg);
      if (attrs.measured) q(st, B("measuredValues"), lit(JSON.stringify(attrs.measured)), pg);
      if (attrs.reason) q(st, B("reason"), lit(attrs.reason), pg);
      if (attrs.via && m.nodes.has(attrs.via)) q(st, B("viaElement"), iri(idOf(attrs.via)), pg);
      if (attrs.layer != null) q(st, B("layerIndex"), lit(String(attrs.layer), XSD + "integer"), pg);
      if (typeof attrs.thickness === "number") q(st, B("layerThickness"), lit(String(attrs.thickness), XSD + "double"), pg);
      if (typeof attrs.fraction === "number") q(st, B("constituentFraction"), lit(String(attrs.fraction), XSD + "double"), pg);
      if (attrs.sequenceType) q(st, B("sequenceType"), lit(attrs.sequenceType), pg);
      if (attrs.timeLag) q(st, B("timeLag"), lit(attrs.timeLag), pg);
      if (e.pred === "navigableTo") {
        q(st, A, B("NavigationEdge"), pg);
        q(st, B("accessibility"), lit(attrs.accessibility), pg);
        if (attrs.reasons?.length) q(st, B("accessibilityReason"), lit(attrs.reasons.join("; ")), pg);
        q(st, B("transitionType"), lit(attrs.transitionType), pg);
        if (attrs.clearWidthM != null) q(st, B("clearWidth"), lit(String(attrs.clearWidthM), XSD + "double"), pg);
        if (attrs.heightM != null) q(st, B("clearHeight"), lit(String(attrs.heightM), XSD + "double"), pg);
        if (attrs.elevationDifferenceM != null) q(st, B("elevationDifference"), lit(String(attrs.elevationDifferenceM), XSD + "double"), pg);
      }
      if (attrs.vertical != null && e.pred === "accessTo") q(st, B("isVertical"), lit(String(!!attrs.vertical), XSD + "boolean"), pg);
    }

    // ── Attached operational references (digital twin) ──
    for (const r of opts.extra?.timeseries || []) {
      if (!sel.nodes.has(r.node)) continue;
      const s = iri(idOf(r.node));
      const ref = iri(`${idOf(r.node)}/timeseries/${enc(r.timeseriesId)}`);
      const tg = g("derived");
      if (ont.has("brick")) {
        q(s, I("ref:hasExternalReference"), ref, tg);
        q(ref, A, I("ref:TimeseriesReference"), tg);
        q(ref, I("ref:hasTimeseriesId"), lit(r.timeseriesId), tg);
        if (r.storedAt) q(ref, I("ref:storedAt"), lit(r.storedAt), tg);
      } else {
        q(s, B("externalSource"), lit(r.timeseriesId), tg);
      }
      q(ref, B("externalSource"), lit(r.dataset), tg);
      if (r.observedProperty) q(ref, LABEL, lit(r.observedProperty), tg);
      q(ref, I("prov:wasDerivedFrom"), iri(base + "dataset/" + enc(r.datasetHash || r.dataset)), tg);
    }

    const stats = { quads: quads.length, nodes: sel.nodes.size, edges: allEdges.length, byGraph: {} };
    for (const x of quads) bump(stats.byGraph, x[3] ? x[3].v.slice(base.length) : "default");
    return { quads, graphs: G, base, stats, warnings, mapping, selection: sel, ontologies: [...ont], sourceName: m.meta.fileName };
  }

  // ── Serialisers ──
  let EXTRA = {}; // dataset-specific prefixes (e.g. ifc:, expr:, list:, inst: of the full ifcOWL export)
  const PFX = () => (Object.keys(EXTRA).length ? { ...NS, ...EXTRA } : NS);
  const esc = (s) => s.replace(/[\\"\n\r\t\b\f]|[\u0000-\u001F\u007F]/g, (c) => ({ "\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t", "\b": "\\b", "\f": "\\f" })[c] || "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase());
  const escIRI = (v) => v.replace(/[\u0000- <>"{}|^`\\]/g, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase());
  function ntTerm(t) {
    if (t.t === "I") return "<" + escIRI(t.v) + ">";
    if (t.t === "B") return "_:" + t.v;
    let s = '"' + esc(t.v) + '"';
    if (t.lang) return s + "@" + t.lang;
    if (t.dt !== XSD + "string") s += "^^<" + t.dt + ">";
    return s;
  }
  function toNTriples(ds) {
    const out = [];
    for (const [s, p, o] of ds.quads) out.push(`${ntTerm(s)} ${ntTerm(p)} ${ntTerm(o)} .`);
    return dedupe(out).join("\n") + "\n";
  }
  function toNQuads(ds) {
    const out = [];
    for (const [s, p, o, g] of ds.quads) out.push(`${ntTerm(s)} ${ntTerm(p)} ${ntTerm(o)}${g ? " " + ntTerm(g) : ""} .`);
    return dedupe(out).join("\n") + "\n";
  }
  const dedupe = (lines) => [...new Set(lines)];

  /** Prefixed name if the local part is a valid Turtle PN_LOCAL we are willing to emit, else <IRI>. */
  function compactor(used) {
    const entries = Object.entries(PFX()).sort((a, b) => b[1].length - a[1].length);
    return (v) => {
      for (const [p, ns] of entries) {
        if (v.startsWith(ns)) {
          const local = v.slice(ns.length);
          if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(local) || local === "") {
            used.add(p);
            return p + ":" + local;
          }
        }
      }
      return null;
    };
  }
  function ttlTerm(t, compact) {
    if (t.t === "I") return compact(t.v) || "<" + escIRI(t.v) + ">";
    if (t.t === "B") return "_:" + t.v;
    if (t.dt === XSD + "boolean" && !t.lang) return t.v;
    let s = '"' + esc(t.v) + '"';
    if (t.lang) return s + "@" + t.lang;
    if (t.dt !== XSD + "string") s += "^^" + (compact(t.dt) || "<" + t.dt + ">");
    return s;
  }
  function groupBySubject(quads, compact) {
    const subj = new Map();
    for (const [s, p, o] of quads) {
      const sk = ttlTerm(s, compact);
      let pm = subj.get(sk);
      if (!pm) subj.set(sk, (pm = new Map()));
      const pk = p.v === NS.rdf + "type" ? "a" : ttlTerm(p, compact);
      let os = pm.get(pk);
      if (!os) pm.set(pk, (os = new Set()));
      os.add(ttlTerm(o, compact));
    }
    return subj;
  }
  function writeBlock(subj, indent) {
    const out = [];
    for (const [s, pm] of subj) {
      const preds = [...pm.entries()].sort((a, b) => (a[0] === "a" ? -1 : b[0] === "a" ? 1 : 0));
      out.push(indent + s + " " + preds.map(([p, os]) => p + " " + [...os].join(" , ")).join(" ;\n" + indent + "    ") + " .");
    }
    return out.join("\n");
  }
  function header(ds, used, title) {
    const lines = [`# ${title} exported by BIM2KnowledgeGraph ${V.VERSION}`, `# Source: ${ds.sourceName || ""} · profile ${ds.selection.profile.id} · ontologies ${ds.ontologies.join(", ")}`];
    for (const p of [...used].sort()) lines.push(`@prefix ${p}: <${PFX()[p]}> .`);
    return lines.join("\n") + "\n\n";
  }
  function toTurtle(ds) {
    const used = new Set();
    const c = compactor(used);
    const body = writeBlock(groupBySubject(ds.quads, c), "");
    return header(ds, used, "RDF Turtle") + body + "\n";
  }
  function toTriG(ds) {
    const used = new Set();
    const c = compactor(used);
    const byG = new Map();
    for (const qd of ds.quads) {
      const k = qd[3] ? qd[3].v : "";
      if (!byG.has(k)) byG.set(k, []);
      byG.get(k).push(qd);
    }
    const parts = [];
    for (const [gname, list] of byG) {
      const body = writeBlock(groupBySubject(list, c), gname ? "    " : "");
      parts.push(gname ? `<${escIRI(gname)}> {\n${body}\n}` : body);
    }
    return header(ds, used, "RDF TriG dataset") + parts.join("\n\n") + "\n";
  }
  function toJSONLD(ds) {
    const used = new Set();
    const c = compactor(used);
    const jt = (t) => {
      if (t.t === "I") return { "@id": c(t.v) || t.v };
      if (t.t === "B") return { "@id": "_:" + t.v };
      if (t.lang) return { "@value": t.v, "@language": t.lang };
      if (t.dt === XSD + "string") return { "@value": t.v };
      return { "@value": t.v, "@type": c(t.dt) || t.dt };
    };
    const byG = new Map();
    for (const [s, p, o, g] of ds.quads) {
      const gk = g ? g.v : "";
      if (!byG.has(gk)) byG.set(gk, new Map());
      const nodes = byG.get(gk);
      const sid = s.t === "I" ? c(s.v) || s.v : "_:" + s.v;
      let node = nodes.get(sid);
      if (!node) nodes.set(sid, (node = { "@id": sid }));
      if (p.v === NS.rdf + "type" && o.t === "I") {
        (node["@type"] = node["@type"] || []).push(c(o.v) || o.v);
        continue;
      }
      const pk = c(p.v) || p.v;
      const val = jt(o);
      const arr = (node[pk] = node[pk] || []);
      if (!arr.some((x) => JSON.stringify(x) === JSON.stringify(val))) arr.push(val);
    }
    // IRIs that look like a defined prefix (e.g. "urn:…" when no "urn" prefix exists) are absolute.
    const context = {};
    for (const p of [...used].sort()) context[p] = PFX()[p];
    const graph = [];
    for (const [gk, nodes] of byG) {
      const list = [...nodes.values()].map((n) => {
        if (n["@type"]) n["@type"] = [...new Set(n["@type"])];
        return n;
      });
      if (!gk) graph.push(...list);
      else graph.push({ "@id": gk, "@graph": list });
    }
    return JSON.stringify({ "@context": context, "@graph": graph }, null, 1);
  }
  const XML_BAD = /[^\u0009\u000A\u000D -퟿-�\u{10000}-\u{10FFFF}]/gu;
  function toRDFXML(ds) {
    const used = new Set(["rdf"]);
    const xmlEsc = (s) => s.replace(XML_BAD, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const qname = (v) => {
      for (const [p, ns] of Object.entries(PFX()).sort((a, b) => b[1].length - a[1].length)) {
        if (v.startsWith(ns)) {
          const local = v.slice(ns.length);
          if (/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(local)) { used.add(p); return p + ":" + local; }
        }
      }
      return null;
    };
    const subj = new Map();
    let dropped = 0;
    for (const [s, p, o] of ds.quads) {
      const key = (s.t === "I" ? "I" : "B") + s.v;
      if (!subj.has(key)) subj.set(key, { s, props: [] });
      const qn = qname(p.v);
      if (!qn) { dropped++; continue; }
      subj.get(key).props.push([qn, o]);
    }
    const body = [];
    for (const { s, props } of subj.values()) {
      const about = s.t === "I" ? ` rdf:about="${xmlEsc(escIRI(s.v))}"` : ` rdf:nodeID="${xmlEsc(s.v)}"`;
      const seen = new Set();
      const lines = [];
      for (const [qn, o] of props) {
        let line;
        if (o.t === "I") line = `    <${qn} rdf:resource="${xmlEsc(escIRI(o.v))}"/>`;
        else if (o.t === "B") line = `    <${qn} rdf:nodeID="${xmlEsc(o.v)}"/>`;
        else if (o.lang) line = `    <${qn} xml:lang="${o.lang}">${xmlEsc(o.v)}</${qn}>`;
        else if (o.dt === XSD + "string") line = `    <${qn}>${xmlEsc(o.v)}</${qn}>`;
        else line = `    <${qn} rdf:datatype="${xmlEsc(o.dt)}">${xmlEsc(o.v)}</${qn}>`;
        if (!seen.has(line)) { seen.add(line); lines.push(line); }
      }
      body.push(`  <rdf:Description${about}>\n${lines.join("\n")}\n  </rdf:Description>`);
    }
    if (dropped) ds.warnings.push(`RDF/XML: ${dropped} triples whose predicate IRI cannot be written as an XML QName were omitted.`);
    const ns = [...used].sort().map((p) => `xmlns:${p}="${PFX()[p]}"`).join("\n    ");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!-- RDF/XML exported by BIM2KnowledgeGraph ${V.VERSION}; named graphs are merged into the default graph -->\n<rdf:RDF\n    ${ns}>\n${body.join("\n")}\n</rdf:RDF>\n`;
  }

  /** The b2kg vocabulary as an OWL ontology (Turtle). */
  function vocabularyTurtle() {
    const L = [];
    L.push(`@prefix b2kg: <${NS.b2kg}> .`, `@prefix owl: <${NS.owl}> .`, `@prefix rdfs: <${NS.rdfs}> .`, `@prefix xsd: <${NS.xsd}> .`, `@prefix dcterms: <${NS.dcterms}> .`, "");
    L.push(`<${NS.b2kg.replace(/#$/, "")}> a owl:Ontology ;\n    rdfs:label "BIM2KnowledgeGraph vocabulary"@en ;\n    owl:versionInfo "${V.VERSION}" ;\n    dcterms:description "Terms used by BIM2KnowledgeGraph exports for IFC identity, extracted relationships, derived relationships and their provenance. External ontologies (BOT, ifcOWL, BEO, Brick, QUDT, PROV-O …) are used alongside, not redefined."@en .`, "");
    for (const [c, d] of Object.entries(V.B2KG_CLASSES)) L.push(`b2kg:${c} a owl:Class ;\n    rdfs:label "${c}"@en ;\n    rdfs:comment "${esc(d)}"@en .`);
    L.push("");
    for (const [p, [d, range]] of Object.entries(V.B2KG_PROPS)) {
      L.push(`b2kg:${p} a ${range ? "owl:DatatypeProperty" : "owl:ObjectProperty"} ;\n    rdfs:label "${p}"@en ;\n    rdfs:comment "${esc(d)}"@en${range ? ` ;\n    rdfs:range ${range}` : ""} .`);
    }
    return L.join("\n") + "\n";
  }

  const FORMATS = {
    ttl: { label: "RDF Turtle", ext: "ttl", mime: "text/turtle", fn: toTurtle, graphs: false },
    trig: { label: "TriG (named graphs)", ext: "trig", mime: "application/trig", fn: toTriG, graphs: true },
    nt: { label: "N-Triples", ext: "nt", mime: "application/n-triples", fn: toNTriples, graphs: false },
    nq: { label: "N-Quads (named graphs)", ext: "nq", mime: "application/n-quads", fn: toNQuads, graphs: true },
    jsonld: { label: "JSON-LD", ext: "jsonld", mime: "application/ld+json", fn: toJSONLD, graphs: true },
    rdfxml: { label: "RDF/XML", ext: "rdf", mime: "application/rdf+xml", fn: toRDFXML, graphs: false },
  };

  function serialize(ds, format) {
    const f = FORMATS[format];
    if (!f) throw new Error("Unknown RDF format " + format);
    EXTRA = ds.prefixes || {};
    try { return f.fn(ds); } finally { EXTRA = {}; }
  }

  /** Number of distinct triples (graph names ignored) and quads in a dataset. */
  function distinctCounts(ds) {
    const t = new Set(), q = new Set();
    for (const [s, p, o, g] of ds.quads) {
      const k = ntTerm(s) + " " + ntTerm(p) + " " + ntTerm(o);
      t.add(k);
      q.add(k + (g ? " " + ntTerm(g) : ""));
    }
    return { triples: t.size, quads: q.size };
  }

  KG.RDF = { buildDataset, serialize, FORMATS, toTurtle, toTriG, toNTriples, toNQuads, toJSONLD, toRDFXML, vocabularyTurtle, distinctCounts, defaultBase, identity, camel, ntTerm };
})((window.KG = window.KG || {}));
