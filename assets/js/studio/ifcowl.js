/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * ifcowl.js — full ifcOWL conversion (IFC2X3_TC1, IFC4_ADD2_TC1) following the
 * IFCtoRDF conventions of the buildingSMART ifcOWL ontology:
 *   • every STEP instance → inst:<Class>_<STEP id> a ifc:<Class>
 *   • attribute → ifc:<attribute>_<DeclaringEntity> (derived attributes and $ are skipped)
 *   • defined types / EXPRESS simple types → a typed value node with express:hasString,
 *     hasDouble, hasInteger, hasBoolean, hasLogical or hasHexBinary (deduplicated per value)
 *   • enumerations → the shared ifcOWL individuals (ifc:STANDARD, ifc:NOTDEFINED …)
 *   • LIST / ARRAY → list:hasContents / list:hasNext chains of ifc:<Type>_List nodes; SET → repeated property
 * Attribute order comes from web-ifc's compiled schema, names and ranges from the ifcOWL
 * ontology (see tests/tools/gen_ifcowl_schema.py, which verifies that every attribute maps to
 * an existing ifcOWL property). Inverse attributes are not materialised, as in IFCtoRDF.
 */
(function (KG) {
  "use strict";
  const { Ref, Enum, Typed, DERIVED } = KG.Step;
  const EXPR = "https://w3id.org/express#";
  const LIST = "https://w3id.org/list#";
  const XSD = "http://www.w3.org/2001/XMLSchema#";
  const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
  const KIND = { s: ["hasString", XSD + "string"], d: ["hasDouble", XSD + "double"], i: ["hasInteger", XSD + "integer"], b: ["hasBoolean", XSD + "boolean"], h: ["hasHexBinary", XSD + "hexBinary"] };
  const BASE = { "expr:STRING": "s", "expr:REAL": "d", "expr:NUMBER": "d", "expr:INTEGER": "i", "expr:BOOLEAN": "b", "expr:LOGICAL": "l", "expr:BINARY": "h" };

  function schemaKey(schemaId) {
    const s = String(schemaId || "").toUpperCase();
    if (/IFC4X/.test(s)) return null;
    if (/IFC2X3/.test(s)) return "IFC2X3";
    if (/IFC4/.test(s)) return "IFC4";
    return null;
  }

  /** Load the generated schema file on demand (browser); Node tests preload it. */
  function loadSchema(key) {
    if (KG.IfcOwlSchema?.[key]) return Promise.resolve(KG.IfcOwlSchema[key]);
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = `assets/js/studio/ifcowl-schema-${key}.js`;
      s.onload = () => (KG.IfcOwlSchema?.[key] ? res(KG.IfcOwlSchema[key]) : rej(new Error("ifcOWL schema did not load")));
      s.onerror = () => rej(new Error("Could not load ifcOWL schema " + key));
      document.head.appendChild(s);
    });
  }

  /**
   * Convert a model (its STEP index) to an ifcOWL dataset usable by KG.RDF.serialize.
   * opts: { base }. Returns { quads, base, prefixes, stats, warnings, selection, ontologies, sourceName }.
   */
  async function convert(m, opts = {}) {
    const key = schemaKey(m.meta.schema);
    if (!key) throw new Error(`No ifcOWL ontology exists for ${m.meta.schema || "this schema"} (ifcOWL is published for IFC2X3_TC1 and IFC4_ADD2_TC1).`);
    const S = await loadSchema(key);
    const owl = KG.Vocab.IFCOWL[key];
    const NSI = owl.ns;
    const base = opts.base || KG.RDF.defaultBase(m) + "ifcowl/";
    const step = m.step;
    if (!step) throw new Error("The STEP index of the model is not available.");
    const typeUpper = new Map([...Object.keys(S.t), ...Object.keys(S.lt || {}), ...Object.keys(S.st || {})].map((t) => [t.toUpperCase(), t]));
    const enums = new Set(S.n);
    const quads = [];
    const iri = (v) => ({ t: "I", v });
    const lit = (v, dt) => ({ t: "L", v: String(v), dt });
    const A = iri(RDF_TYPE);
    const add = (s, p, o) => quads.push([s, p, o, null]);
    const warnings = [];
    const stats = { instances: 0, unsupported: 0, unsupportedTypes: {}, valueNodes: 0, listNodes: 0, attributeTriples: 0, skippedValues: 0, emptyAggregates: 0 };
    const inst = (id) => {
      const t = step.type(id);
      const e = S.e[t];
      return iri(base + (e ? e[0] : KG.Schema.canonical(t)) + "_" + id);
    };
    // value nodes, deduplicated per (type, value) as in IFCtoRDF
    const valueNodes = new Map();
    const counters = new Map();
    const next = (cls) => { const n = (counters.get(cls) || 0) + 1; counters.set(cls, n); return n; };
    function valueNode(cls, kind, raw) {
      const k = cls + "\u0000" + raw;
      let node = valueNodes.get(k);
      if (node) return node;
      node = iri(base + cls.replace(/^expr:/, "") + "_" + next(cls));
      valueNodes.set(k, node);
      stats.valueNodes++;
      add(node, A, iri(cls.startsWith("expr:") ? EXPR + cls.slice(5) : NSI + cls));
      if (kind === "l") add(node, iri(EXPR + "hasLogical"), iri(EXPR + (raw === true || raw === "T" ? "TRUE" : raw === false || raw === "F" ? "FALSE" : "UNKNOWN")));
      else {
        const [p, dt] = KIND[kind];
        let v = raw;
        if (kind === "b") v = raw === true || raw === "T" ? "true" : "false";
        else if (kind === "i") v = Number.isInteger(+raw) ? String(+raw) : String(Math.round(+raw));
        else if (kind === "d") v = String(+raw);
        else if (kind === "h") v = String(raw).replace(/^\d/, "");
        add(node, iri(EXPR + p), lit(v, dt));
      }
      return node;
    }
    /** Object term for a STEP value under an ifcOWL range; null when it cannot be represented. */
    const lt = S.lt || {}, st = S.st || {};
    const cls = (c) => iri(c.startsWith("expr:") ? EXPR + c.slice(5) : NSI + c);
    /** LIST under a list class; `headType` additionally types the first node (list-valued defined types). */
    function list(v, listCls, headType) {
      const el = S.l[listCls];
      let head = null, prev = null;
      for (const x of v) {
        const node = iri(base + listCls.replace(/^expr:/, "") + "_" + next(listCls));
        stats.listNodes++;
        add(node, A, cls(listCls));
        if (!head && headType) add(node, A, iri(NSI + headType));
        const c = term(x, el);
        if (c) add(node, iri(LIST + "hasContents"), c);
        if (prev) add(prev, iri(LIST + "hasNext"), node);
        else head = node;
        prev = node;
      }
      return head;
    }
    function term(v, range) {
      if (v == null || v === DERIVED) return null;
      if (Array.isArray(v) && lt[range]) return list(v, lt[range], range);
      if (Array.isArray(v) && st[range]) {
        const node = iri(base + range + "_" + next(range));
        add(node, A, iri(NSI + range));
        for (const x of v) { const c = term(x, st[range]); if (c) add(node, iri(EXPR + "hasSet"), c); }
        return node;
      }
      if (v instanceof Ref) return step.has(v.id) ? inst(v.id) : null;
      if (v instanceof Typed) {
        const c = typeUpper.get(v.type);
        if (!c) return null;
        return term(v.value, c);
      }
      if (Array.isArray(v)) return S.l[range] ? list(v, range) : null; // SET handled by the caller
      if (v instanceof Enum) {
        if (enums.has(range)) return iri(NSI + v.v);
        const kind = S.t[range] || BASE[range];
        if (kind === "b" || kind === "l") return valueNode(range, kind, v.v);
        return null;
      }
      const kind = S.t[range] || BASE[range];
      if (!kind || kind === "l") return null;
      return valueNode(range, kind, v);
    }

    // ontology header
    const onto = iri(base.replace(/\/$/, ""));
    add(onto, A, iri("http://www.w3.org/2002/07/owl#Ontology"));
    add(onto, iri("http://www.w3.org/2002/07/owl#imports"), iri(NSI.replace(/#$/, "")));
    const skipped = {};
    const skip = (p) => { stats.skippedValues++; skipped[p] = (skipped[p] || 0) + 1; };
    const ids = step.ids;
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k];
      const t = step.types[k];
      const e = S.e[t];
      if (!e) {
        stats.unsupported++;
        stats.unsupportedTypes[t] = (stats.unsupportedTypes[t] || 0) + 1;
        continue;
      }
      stats.instances++;
      const s = iri(base + e[0] + "_" + id);
      add(s, A, iri(NSI + e[0]));
      const args = step.args(id);
      const attrs = e[1];
      for (let i = 0; i < attrs.length && i < args.length; i++) {
        const a = attrs[i];
        const v = args[i];
        if (!a || v == null || v === DERIVED) continue;
        if (Array.isArray(v) && !v.length) { stats.emptyAggregates++; continue; } // ifcOWL has no empty-aggregate form
        const p = iri(NSI + a[0]);
        if (Array.isArray(v) && !S.l[a[1]] && !lt[a[1]] && !st[a[1]]) {
          for (const x of v) {
            const o = term(x, a[1]);
            if (o) { add(s, p, o); stats.attributeTriples++; }
            else skip(a[0]);
          }
          continue;
        }
        const o = term(v, a[1]);
        if (o) { add(s, p, o); stats.attributeTriples++; }
        else skip(a[0]);
      }
      if (k % 20000 === 19999 && opts.onProgress) await opts.onProgress(k / ids.length);
    }
    step.cache.clear();
    if (stats.unsupported) warnings.push(`${stats.unsupported} instances of ${Object.keys(stats.unsupportedTypes).length} entity types are not in the ${owl.label} schema and were skipped: ${Object.entries(stats.unsupportedTypes).slice(0, 8).map(([t, n]) => `${t} (${n})`).join(", ")}.`);
    stats.skippedByProperty = skipped;
    if (stats.skippedValues) warnings.push(`${stats.skippedValues} attribute values could not be expressed with the declared ifcOWL range and were skipped: ${Object.entries(skipped).map(([k, n]) => `${k} (${n})`).join(", ")}.`);
    const profile = { id: "ifcowl", title: `Full ifcOWL (${owl.label})`, omitted: ["Inverse attributes (not materialised, as in IFCtoRDF)", "Derived attributes"] };
    return {
      quads, base, stats, warnings, ontologies: ["ifcowl"], sourceName: m.meta.fileName,
      selection: { profile, nodes: new Set(), edges: [], extraEdges: [] },
      prefixes: { ifc: NSI, expr: EXPR, list: LIST, inst: base },
    };
  }

  KG.IfcOwl = { convert, loadSchema, schemaKey };
})((window.KG = window.KG || {}));
