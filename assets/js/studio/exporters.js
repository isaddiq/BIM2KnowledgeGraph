/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * exporters.js — research & industry interchange formats:
 *   JSON node-link, GraphML (Gephi / yEd / Cytoscape / NetworkX),
 *   CSV node & edge tables, RDF Turtle (ifcOWL + BOT + Brick + LBD PROPS),
 *   Neo4j Cypher, model-health and semantic-mapping reports.
 */
(function (KG) {
  "use strict";
  const S = KG.Schema;

  function download(filename, content, mime = "text/plain") {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime + ";charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  const slug = (s) => (s || "model").replace(/\.[^.]+$/, "").replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 60) || "model";
  const xml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const csvCell = (v) => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const idOf = (x) => (typeof x === "object" && x ? x.id : x);

  function nodeRecord(n, model, metrics) {
    const mn = n.ref ? model.nodes.get(n.ref) : null;
    const m = metrics?.get(n.id) || {};
    return {
      id: n.id,
      label: n.label,
      kind: n.kind,
      ifcClass: n.cls || "",
      domain: n.domain || "",
      storey: n.storey ? model.nodes.get(n.storey)?.label || "" : "",
      globalId: mn?.guid || "",
      predefinedType: mn?.predefinedType || "",
      layer: mn?.layer || "",
      count: n.count ?? "",
      degree: m.degree ?? "",
      pagerank: m.pagerank ?? "",
      betweenness: m.betweenness ?? "",
      closeness: m.closeness ?? "",
      clustering: m.clustering ?? "",
      community: m.community ?? "",
      x: n.x != null ? +n.x.toFixed(2) : "",
      y: n.y != null ? +n.y.toFixed(2) : "",
    };
  }

  function linkRecord(l) {
    return {
      source: idOf(l.source),
      target: idOf(l.target),
      predicate: l.pred,
      category: l.cat || "",
      inferred: !!l.inferred,
      weight: l.weight || 1,
    };
  }

  function toJSON(graph, model, analysis, settings) {
    const metrics = analysis?.metrics;
    const out = {
      generator: "BIM2KnowledgeGraph",
      exported: new Date().toISOString(),
      source: { file: model.meta.fileName, schema: model.meta.schema, application: model.meta.application || "", entities: model.meta.entityCount },
      view: { lens: settings?.lens, detail: graph.info?.detail, nodes: graph.nodes.length, links: graph.links.length },
      metrics: analysis ? { density: analysis.density, avgDegree: analysis.avgDegree, components: analysis.components, communities: analysis.communities, modularity: analysis.modularity, clustering: analysis.clustering, diameter: analysis.diameter } : null,
      nodes: graph.nodes.map((n) => {
        const r = nodeRecord(n, model, metrics);
        const mn = n.ref ? model.nodes.get(n.ref) : null;
        if (mn && (mn.kind === "Element" || mn.kind === "Spatial")) {
          r.properties = {};
          for (const ps of model.propertySets(mn)) {
            r.properties[ps.name] = Object.fromEntries(ps.props.map((p) => [p.name, p.value]));
          }
        }
        if (n.members) r.members = n.members;
        return r;
      }),
      links: graph.links.map(linkRecord),
    };
    return JSON.stringify(out, null, 1);
  }

  function toGraphML(graph, model, analysis) {
    const metrics = analysis?.metrics;
    const nkeys = ["label", "kind", "ifcClass", "domain", "storey", "globalId", "predefinedType", "layer", "count", "degree", "pagerank", "betweenness", "closeness", "clustering", "community", "x", "y"];
    const ntype = { count: "int", degree: "int", community: "int", pagerank: "double", betweenness: "double", closeness: "double", clustering: "double", x: "double", y: "double" };
    const ekeys = ["predicate", "category", "inferred", "weight"];
    const etype = { inferred: "boolean", weight: "double" };
    let s = '<?xml version="1.0" encoding="UTF-8"?>\n<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">\n';
    s += `  <!-- BIM2KnowledgeGraph · ${xml(model.meta.fileName)} · ${new Date().toISOString()} -->\n`;
    nkeys.forEach((k) => (s += `  <key id="n_${k}" for="node" attr.name="${k}" attr.type="${ntype[k] || "string"}"/>\n`));
    ekeys.forEach((k) => (s += `  <key id="e_${k}" for="edge" attr.name="${k}" attr.type="${etype[k] || "string"}"/>\n`));
    s += '  <graph id="G" edgedefault="directed">\n';
    for (const n of graph.nodes) {
      const r = nodeRecord(n, model, metrics);
      s += `    <node id="${xml(n.id)}">`;
      for (const k of nkeys) if (r[k] !== "" && r[k] != null) s += `<data key="n_${k}">${xml(r[k])}</data>`;
      s += "</node>\n";
    }
    graph.links.forEach((l, i) => {
      const r = linkRecord(l);
      s += `    <edge id="e${i}" source="${xml(r.source)}" target="${xml(r.target)}">`;
      for (const k of ekeys) s += `<data key="e_${k}">${xml(r[k])}</data>`;
      s += "</edge>\n";
    });
    s += "  </graph>\n</graphml>\n";
    return s;
  }

  function toCSV(rows) {
    if (!rows.length) return "";
    const cols = Object.keys(rows[0]);
    return [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n");
  }
  const nodesCSV = (graph, model, analysis) => toCSV(graph.nodes.map((n) => nodeRecord(n, model, analysis?.metrics)));
  const edgesCSV = (graph) => toCSV(graph.links.map(linkRecord));

  /** Expand view nodes (incl. collapsed groups) to semantic-model node ids. */
  function modelIds(graph) {
    const ids = new Set();
    for (const n of graph.nodes) {
      if (n.members) n.members.forEach((m) => ids.add(m));
      else if (n.ref) ids.add(n.ref);
    }
    return ids;
  }

  // ── RDF / Turtle ──
  const local = (id) => "n" + String(id).replace(/[^A-Za-z0-9_-]/g, (c) => "_" + c.charCodeAt(0).toString(16));
  const lit = (v) => {
    if (typeof v === "boolean") return v ? "true" : "false";
    if (typeof v === "number" && Number.isFinite(v)) return `"${v}"^^xsd:double`;
    return '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r") + '"';
  };
  const camel = (s) => {
    const parts = String(s).replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/);
    const out = parts.map((p, i) => (i === 0 ? p.charAt(0).toLowerCase() + p.slice(1) : p.charAt(0).toUpperCase() + p.slice(1))).join("");
    return /^[A-Za-z_]/.test(out) ? out : "p" + out;
  };

  function toTurtle(model, ids) {
    const base = `urn:bim2kg:${slug(model.meta.fileName)}:`;
    const lines = [];
    lines.push(`# Knowledge graph exported by BIM2KnowledgeGraph`);
    lines.push(`# Source: ${model.meta.fileName} (${model.meta.schema || "?"}) · ${new Date().toISOString()}`);
    lines.push(`# Ontologies: ifcOWL (classes), BOT (topology), Brick (MEP), LBD PROPS level-1 (properties)`);
    for (const [p, iri] of Object.entries(S.NS)) lines.push(`@prefix ${p}: <${iri}> .`);
    lines.push(`@prefix props: <https://w3id.org/props#> .`);
    lines.push(`@prefix inst: <${base}> .`);
    lines.push("");
    const keep = (id) => !ids || ids.has(id);
    for (const n of model.nodes.values()) {
      if (!keep(n.id) || n.virtual) continue;
      const o = S.ontologyFor(n.cls, n.kind);
      const types = [n.cls && n.cls.startsWith("Ifc") ? o.ifcowl : null, o.bot, o.brick].filter(Boolean);
      const po = [];
      if (types.length) po.push(`a ${types.join(", ")}`);
      po.push(`rdfs:label ${lit(n.label)}`);
      if (n.guid) po.push(`b2kg:globalId ${lit(n.guid)}`);
      if (n.ifcId != null) po.push(`b2kg:stepId ${n.ifcId}`);
      po.push(`b2kg:kind ${lit(n.kind)}`);
      if (n.domain) po.push(`b2kg:discipline ${lit(n.domain)}`);
      if (n.predefinedType) po.push(`b2kg:predefinedType ${lit(n.predefinedType)}`);
      if (n.objectType) po.push(`b2kg:objectType ${lit(n.objectType)}`);
      if (n.tag) po.push(`b2kg:tag ${lit(n.tag)}`);
      if (n.layer) po.push(`b2kg:presentationLayer ${lit(n.layer)}`);
      if (n.elevation != null) po.push(`b2kg:elevation ${lit(n.elevation)}`);
      if (n.kind === "Element" || n.kind === "Spatial" || n.kind === "System" || n.kind === "Zone") {
        const seen = new Set();
        for (const ps of model.propertySets(n)) {
          for (const p of ps.props) {
            if (p.value == null || p.value === "") continue;
            const pk = camel(p.name);
            const key = pk + "|" + p.value;
            if (seen.has(key)) continue;
            seen.add(key);
            po.push(`props:${pk} ${lit(p.value)}`);
          }
        }
      }
      lines.push(`inst:${local(n.id)} ${po.join(" ;\n    ")} .`);
    }
    lines.push("");
    for (const e of model.edges) {
      if (!keep(e.s) || !keep(e.t)) continue;
      const p = S.PRED[e.pred] || S.PRED.related;
      let pred = p.rdf;
      if (e.pred === "aggregates") {
        const b = S.botDecomposition(model.nodes.get(e.s).cls, model.nodes.get(e.t).cls);
        if (b) lines.push(`inst:${local(e.s)} ${b} inst:${local(e.t)} .`);
      }
      lines.push(`inst:${local(e.s)} ${pred} inst:${local(e.t)} .`);
    }
    return lines.join("\n") + "\n";
  }

  // ── Neo4j Cypher ──
  const cyStr = (v) => '"' + String(v).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n") + '"';
  const cyVal = (v) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "boolean" ? String(v) : cyStr(v));
  const cyLabel = (s) => "`" + String(s).replace(/`/g, "") + "`";

  function toCypher(model, ids) {
    const keep = (id) => !ids || ids.has(id);
    const out = [];
    out.push(`// BIM2KnowledgeGraph — ${model.meta.fileName}`);
    out.push(`// Run in Neo4j Browser or cypher-shell. Creates :Entity nodes and typed relationships.`);
    out.push(`CREATE CONSTRAINT bim2kg_uid IF NOT EXISTS FOR (n:Entity) REQUIRE n.uid IS UNIQUE;`);
    const byLabel = new Map();
    for (const n of model.nodes.values()) {
      if (!keep(n.id) || n.virtual) continue;
      const labels = ["Entity", n.kind, n.cls && n.cls.startsWith("Ifc") ? n.cls : null].filter(Boolean).map(cyLabel).join(":");
      const props = { uid: n.id, name: n.name || n.label, kind: n.kind, ifcClass: n.cls };
      if (n.guid) props.globalId = n.guid;
      if (n.domain) props.discipline = n.domain;
      if (n.predefinedType) props.predefinedType = n.predefinedType;
      if (n.layer) props.layer = n.layer;
      if (n.storey) props.storey = model.nodes.get(n.storey)?.label;
      if (n.elevation != null) props.elevation = n.elevation;
      if (n.kind === "Element" || n.kind === "Spatial") {
        for (const ps of model.propertySets(n)) for (const p of ps.props) if (p.value != null && p.value !== "" && typeof p.value !== "object") props[ps.name + "." + p.name] = p.value;
      }
      const map = "{" + Object.entries(props).filter(([, v]) => v != null && v !== "").map(([k, v]) => "`" + k.replace(/`/g, "") + "`: " + cyVal(v)).join(", ") + "}";
      let l = byLabel.get(labels);
      if (!l) byLabel.set(labels, (l = []));
      l.push(map);
    }
    for (const [labels, rows] of byLabel) {
      for (let i = 0; i < rows.length; i += 500) {
        out.push(`UNWIND [${rows.slice(i, i + 500).join(",\n  ")}] AS row\nCREATE (n:${labels}) SET n = row;`);
      }
    }
    const byPred = new Map();
    for (const e of model.edges) {
      if (!keep(e.s) || !keep(e.t)) continue;
      let l = byPred.get(e.pred);
      if (!l) byPred.set(e.pred, (l = []));
      l.push(`[${cyStr(e.s)}, ${cyStr(e.t)}]`);
    }
    for (const [pred, rows] of byPred) {
      const rel = pred.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();
      const inferred = !!S.PRED[pred]?.inferred;
      for (let i = 0; i < rows.length; i += 1000) {
        out.push(`UNWIND [${rows.slice(i, i + 1000).join(", ")}] AS r\nMATCH (a:Entity {uid: r[0]}), (b:Entity {uid: r[1]})\nCREATE (a)-[:${rel} {inferred: ${inferred}}]->(b);`);
      }
    }
    return out.join("\n\n") + "\n";
  }

  // ── Labelled property graph (full model, profile-aware) ─────────────────
  /**
   * Build an LPG from a profile selection. Node ids are "<modelKey>:<STEP id>" (source-scoped);
   * every node carries its RDF IRI (same identity policy as the RDF export) so the two
   * representations can be joined. Relationship types are UPPER_SNAKE versions of the
   * b2kg predicates; derived relationships keep origin / rule / verification properties.
   */
  function buildLPG(model, opts = {}) {
    const sel = KG.Profiles.select(model, opts.profile || "semantic", opts);
    const base = opts.base || KG.RDF.defaultBase(model);
    const iriOf = KG.RDF.identity(model, base);
    const mk = model.meta.modelKey || "m1";
    const gid = (id) => (model.nodes.get(id)?.ifcId != null ? `${mk}:${model.nodes.get(id).ifcId}` : `${mk}:${id}`);
    const nodes = [];
    for (const id of sel.nodes) {
      const n = model.nodes.get(id);
      const props = { iri: iriOf(id), name: n.name || n.label, kind: n.kind, ifcClass: n.cls, sourceModel: model.meta.fileName };
      if (model.meta.sourceHash) props.sourceSha256 = model.meta.sourceHash;
      if (n.guid) props.globalId = n.guid;
      if (n.ifcId != null) props.stepId = n.ifcId;
      for (const k of ["predefinedType", "objectType", "tag", "longName", "description", "layer", "elevation", "overallWidth", "overallHeight", "taskId", "status", "scheduleStart", "scheduleFinish", "flowDirection"]) if (n[k] != null && n[k] !== "") props[k] = n[k];
      if (n.kind === "Element" && n.domain) props.discipline = n.domain;
      if (n.storey) props.storey = model.nodes.get(n.storey)?.label;
      if (n.derivedMass) { props.derivedMassKg = n.derivedMass.value; props.derivedMassMethod = n.derivedMass.method; }
      if (opts.properties !== false && ["Element", "Spatial", "System", "Zone", "Type", "Material", "Group"].includes(n.kind)) {
        for (const ps of model.propertySets(n)) {
          if (ps.inherited) continue;
          for (const p of ps.props) {
            if (p.value == null || p.value === "" || typeof p.value === "object") continue;
            if (opts.propFilter && !opts.propFilter(n, ps, p)) continue; // exchange graph: only the required properties
            const k = ps.name + "." + p.name;
            props[k] = p.value;
            if (p.unit) props[k + "__unit"] = p.unit;
          }
        }
      }
      nodes.push({ id: gid(id), modelId: id, labels: ["Entity", n.kind, n.cls && n.cls.startsWith("Ifc") ? n.cls : null].filter(Boolean), props });
    }
    const edges = [];
    for (const e of sel.edges.concat(sel.extraEdges)) {
      const a = e.attrs || {};
      const props = { predicate: e.pred, origin: e.origin || "explicit", verification: a.verification || (e.origin === "explicit" ? "source-asserted" : "deterministic") };
      if (a.rel) props.ifcRel = a.rel;
      if (a.relId != null) props.ifcRelStepId = a.relId;
      if (a.relGuid) props.ifcRelGlobalId = a.relGuid;
      if (a.ruleId) props.ruleId = a.ruleId;
      if (a.method) props.method = a.method;
      if (a.via) props.via = gid(a.via);
      if (a.params) props.parameters = JSON.stringify(a.params);
      if (a.measured) props.measured = JSON.stringify(a.measured);
      if (a.reason) props.reason = a.reason;
      for (const k of ["layer", "thickness", "fraction", "sequenceType", "mode", "accessibility", "transitionType", "clearWidthM", "elevationDifferenceM"]) if (a[k] != null && a[k] !== "") props[k] = a[k];
      if (a.reasons?.length) props.reasons = a.reasons.join("; ");
      edges.push({ id: `${mk}:e${edges.length}`, source: gid(e.s), target: gid(e.t), type: relType(e.pred), props });
    }
    const meta = { file: model.meta.fileName, sha256: model.meta.sourceHash, schema: model.meta.schema, converter: KG.Vocab.VERSION, mapping: KG.Vocab.MAPPING_VERSION };
    if (opts.exchange) meta.exchange = opts.exchange;
    return { nodes, edges, profile: sel.profile, base, meta };
  }
  const relType = (pred) => pred.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();
  const XML_BAD = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;
  const xmlv = (s) => xml(String(s ?? "").replace(XML_BAD, ""));

  function keyTypes(records, kind) {
    const types = new Map();
    for (const r of records) for (const [k, v] of Object.entries(r.props)) {
      const t = typeof v === "number" ? (kind === "gexf" ? "double" : "double") : typeof v === "boolean" ? "boolean" : "string";
      const cur = types.get(k);
      types.set(k, !cur || cur === t ? t : "string");
    }
    return types;
  }
  function lpgGraphML(lpg) {
    const nt = keyTypes(lpg.nodes);
    const et = keyTypes(lpg.edges);
    const nk = new Map([...nt.keys()].map((k, i) => [k, "n" + i]));
    const ek = new Map([...et.keys()].map((k, i) => [k, "e" + i]));
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<graphml xmlns="http://graphml.graphdrawing.org/xmlns" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://graphml.graphdrawing.org/xmlns http://graphml.graphdrawing.org/xmlns/1.0/graphml.xsd">'];
    out.push(`  <!-- BIM2KnowledgeGraph ${xmlv(lpg.meta.converter)} · ${xmlv(lpg.meta.file)} · sha256 ${xmlv(lpg.meta.sha256 || "")} · profile ${xmlv(lpg.profile.id)} -->`);
    out.push('  <key id="labels" for="node" attr.name="labels" attr.type="string"/>', '  <key id="type" for="edge" attr.name="type" attr.type="string"/>');
    for (const [k, id] of nk) out.push(`  <key id="${id}" for="node" attr.name="${xmlv(k)}" attr.type="${nt.get(k)}"/>`);
    for (const [k, id] of ek) out.push(`  <key id="${id}" for="edge" attr.name="${xmlv(k)}" attr.type="${et.get(k)}"/>`);
    out.push('  <graph id="G" edgedefault="directed">');
    for (const n of lpg.nodes) {
      out.push(`    <node id="${xmlv(n.id)}"><data key="labels">${xmlv(n.labels.join(":"))}</data>${Object.entries(n.props).map(([k, v]) => `<data key="${nk.get(k)}">${xmlv(v)}</data>`).join("")}</node>`);
    }
    for (const e of lpg.edges) {
      out.push(`    <edge id="${xmlv(e.id)}" source="${xmlv(e.source)}" target="${xmlv(e.target)}"><data key="type">${xmlv(e.type)}</data>${Object.entries(e.props).map(([k, v]) => `<data key="${ek.get(k)}">${xmlv(v)}</data>`).join("")}</edge>`);
    }
    out.push("  </graph>", "</graphml>");
    return out.join("\n") + "\n";
  }
  function lpgGEXF(lpg) {
    const nt = keyTypes(lpg.nodes, "gexf");
    const et = keyTypes(lpg.edges, "gexf");
    const nk = new Map([...nt.keys()].map((k, i) => [k, String(i)]));
    const ek = new Map([...et.keys()].map((k, i) => [k, String(i)]));
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', '<gexf xmlns="http://www.gexf.net/1.2draft" version="1.2">'];
    out.push(`  <meta><creator>BIM2KnowledgeGraph ${xmlv(lpg.meta.converter)}</creator><description>${xmlv(lpg.meta.file)} · profile ${xmlv(lpg.profile.id)} · sha256 ${xmlv(lpg.meta.sha256 || "")}</description></meta>`);
    out.push('  <graph mode="static" defaultedgetype="directed">');
    out.push('    <attributes class="node">' + [...nk].map(([k, id]) => `<attribute id="${id}" title="${xmlv(k)}" type="${nt.get(k)}"/>`).join("") + "</attributes>");
    out.push('    <attributes class="edge">' + [...ek].map(([k, id]) => `<attribute id="${id}" title="${xmlv(k)}" type="${et.get(k)}"/>`).join("") + "</attributes>");
    out.push("    <nodes>");
    for (const n of lpg.nodes) out.push(`      <node id="${xmlv(n.id)}" label="${xmlv(n.props.name || n.id)}"><attvalues>${Object.entries(n.props).map(([k, v]) => `<attvalue for="${nk.get(k)}" value="${xmlv(v)}"/>`).join("")}</attvalues></node>`);
    out.push("    </nodes>", "    <edges>");
    for (const e of lpg.edges) out.push(`      <edge id="${xmlv(e.id)}" source="${xmlv(e.source)}" target="${xmlv(e.target)}" label="${xmlv(e.type)}"><attvalues>${Object.entries(e.props).map(([k, v]) => `<attvalue for="${ek.get(k)}" value="${xmlv(v)}"/>`).join("")}</attvalues></edge>`);
    out.push("    </edges>", "  </graph>", "</gexf>");
    return out.join("\n") + "\n";
  }
  function lpgCSV(lpg) {
    const nodes = toCSV(lpg.nodes.map((n) => ({ id: n.id, labels: n.labels.join(";"), globalId: n.props.globalId || "", stepId: n.props.stepId ?? "", ifcClass: n.props.ifcClass || "", name: n.props.name || "", kind: n.props.kind, iri: n.props.iri, properties_json: JSON.stringify(n.props) })));
    const edges = toCSV(lpg.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, type: e.type, predicate: e.props.predicate, origin: e.props.origin, verification: e.props.verification, ifcRel: e.props.ifcRel || "", ifcRelStepId: e.props.ifcRelStepId ?? "", ifcRelGlobalId: e.props.ifcRelGlobalId || "", ruleId: e.props.ruleId || "", properties_json: JSON.stringify(e.props) })));
    return { nodes, edges };
  }
  function lpgJSON(lpg) {
    return JSON.stringify({
      format: "bim2kg-lpg",
      formatVersion: 1,
      generator: `BIM2KnowledgeGraph ${lpg.meta.converter}`,
      source: lpg.meta,
      profile: { id: lpg.profile.id, title: lpg.profile.title, omitted: lpg.profile.omitted },
      mapping: "Nodes = model nodes (id <modelKey>:<STEP id>); labels = Entity + node kind + IFC class; relationship type = UPPER_SNAKE b2kg predicate; properties.iri = RDF subject IRI of the same node.",
      nodes: lpg.nodes.map((n) => ({ id: n.id, labels: n.labels, properties: n.props })),
      edges: lpg.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, type: e.type, properties: e.props })),
    }, null, 1);
  }
  const cyEsc = (s) => String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t").replace(/[\u0000-\u001F]/g, "");
  const cyV = (v) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "boolean" ? String(v) : '"' + cyEsc(v) + '"');
  const cyMap = (o) => "{" + Object.entries(o).filter(([, v]) => v != null && v !== "" && !(typeof v === "number" && !Number.isFinite(v))).map(([k, v]) => "`" + String(k).replace(/`/g, "") + "`: " + cyV(v)).join(", ") + "}";
  function lpgCypher(lpg) {
    const out = [`// BIM2KnowledgeGraph ${lpg.meta.converter} — ${lpg.meta.file} (sha256 ${lpg.meta.sha256 || "n/a"}) — profile ${lpg.profile.id}`, "// Run in Neo4j Browser or cypher-shell on an empty database (statements use CREATE).", "CREATE CONSTRAINT bim2kg_uid IF NOT EXISTS FOR (n:Entity) REQUIRE n.uid IS UNIQUE;"];
    const byLabel = new Map();
    for (const n of lpg.nodes) {
      const labels = n.labels.map((l) => "`" + l.replace(/`/g, "") + "`").join(":");
      if (!byLabel.has(labels)) byLabel.set(labels, []);
      byLabel.get(labels).push(cyMap({ uid: n.id, ...n.props }));
    }
    for (const [labels, rows] of byLabel) for (let i = 0; i < rows.length; i += 500) out.push(`UNWIND [${rows.slice(i, i + 500).join(",\n  ")}] AS row\nCREATE (n:${labels}) SET n = row;`);
    const byType = new Map();
    for (const e of lpg.edges) {
      if (!byType.has(e.type)) byType.set(e.type, []);
      byType.get(e.type).push(`{s: "${cyEsc(e.source)}", t: "${cyEsc(e.target)}", p: ${cyMap(e.props)}}`);
    }
    for (const [type, rows] of byType) for (let i = 0; i < rows.length; i += 500) out.push(`UNWIND [${rows.slice(i, i + 500).join(",\n  ")}] AS r\nMATCH (a:Entity {uid: r.s}), (b:Entity {uid: r.t})\nCREATE (a)-[x:\`${type}\`]->(b) SET x = r.p;`);
    return out.join("\n\n") + "\n";
  }

  function healthCSV(health, model) {
    const rows = [];
    for (const c of health.checks) {
      if (!c.affected.length) rows.push({ check: c.title, severity: c.severity, group: c.group, nodeId: "", globalId: "", ifcClass: "", name: "", failed: c.failed, population: c.population });
      for (const id of c.affected) {
        const n = model.nodes.get(id);
        rows.push({ check: c.title, severity: c.severity, group: c.group, nodeId: id, globalId: n?.guid || "", ifcClass: n?.cls || "", name: n?.label || "", failed: c.failed, population: c.population });
      }
    }
    return toCSV(rows);
  }

  function mappingCSV(rows) {
    return toCSV(rows);
  }

  // The original whole-model / visible-subgraph Turtle and Cypher exports now go through the
  // profile-aware RDF and LPG builders (full-fidelity profile restricted to the given ids).
  const legacyTurtle = (model, ids) => KG.RDF.serialize(KG.RDF.buildDataset(model, { profile: "full", ids: ids || null }), "ttl");
  const legacyCypher = (model, ids) => lpgCypher(buildLPG(model, { profile: "full", ids: ids || null }));

  KG.Export = { download, slug, toJSON, toGraphML, nodesCSV, edgesCSV, toCSV, toTurtle: legacyTurtle, toCypher: legacyCypher, toTurtleV1: toTurtle, toCypherV1: toCypher, healthCSV, mappingCSV, modelIds, buildLPG, lpgGraphML, lpgGEXF, lpgCSV, lpgJSON, lpgCypher, relType };
})((window.KG = window.KG || {}));
