/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * shacl.js — SHACL Core validation engine (W3C Recommendation, 2017), browser and Node.
 * Data and shapes are Oxigraph stores (any RDF input Oxigraph parses). Implements all
 * SHACL Core targets, property paths and constraint components; SHACL-SPARQL
 * (sh:sparql, SPARQL-based constraint components) is not part of SHACL Core and is not
 * supported. Conformance is measured with the W3C data-shapes core test suite
 * (tests/shacl-w3c.mjs).
 */
(function (KG) {
  "use strict";
  const SH = "http://www.w3.org/ns/shacl#";
  const RDF = "http://www.w3.org/1999/02/22-rdf-syntax-ns#";
  const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
  const XSD = "http://www.w3.org/2001/XMLSchema#";
  const NUMERIC = new Set(["decimal", "integer", "double", "float", "long", "int", "short", "byte", "nonNegativeInteger", "positiveInteger", "nonPositiveInteger", "negativeInteger", "unsignedLong", "unsignedInt", "unsignedShort", "unsignedByte"].map((x) => XSD + x));
  const LEX = {
    [XSD + "integer"]: /^[+-]?\d+$/, [XSD + "long"]: /^[+-]?\d+$/, [XSD + "int"]: /^[+-]?\d+$/, [XSD + "short"]: /^[+-]?\d+$/, [XSD + "byte"]: /^[+-]?\d+$/,
    [XSD + "nonNegativeInteger"]: /^\+?\d+$|^-0+$/, [XSD + "positiveInteger"]: /^\+?0*[1-9]\d*$/, [XSD + "nonPositiveInteger"]: /^-\d+$|^[+-]?0+$/, [XSD + "negativeInteger"]: /^-0*[1-9]\d*$/,
    [XSD + "unsignedLong"]: /^\+?\d+$/, [XSD + "unsignedInt"]: /^\+?\d+$/, [XSD + "unsignedShort"]: /^\+?\d+$/, [XSD + "unsignedByte"]: /^\+?\d+$/,
    [XSD + "decimal"]: /^[+-]?(\d+(\.\d*)?|\.\d+)$/,
    [XSD + "double"]: /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/, [XSD + "float"]: /^([+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?|[+-]?INF|NaN)$/,
    [XSD + "boolean"]: /^(true|false|1|0)$/,
    [XSD + "date"]: /^-?\d{4,}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(Z|[+-]\d{2}:\d{2})?$/,
    [XSD + "dateTime"]: /^-?\d{4,}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/,
    [XSD + "time"]: /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/,
    [XSD + "gYear"]: /^-?\d{4,}(Z|[+-]\d{2}:\d{2})?$/,
  };
  const RANGE = { [XSD + "byte"]: [-128, 127], [XSD + "short"]: [-32768, 32767], [XSD + "int"]: [-2147483648, 2147483647], [XSD + "unsignedByte"]: [0, 255], [XSD + "unsignedShort"]: [0, 65535], [XSD + "unsignedInt"]: [0, 4294967295] };

  const key = (t) => (!t ? "" : t._k || (t.termType === "Literal" ? `L|${t.value}|${t.datatype?.value || ""}|${t.language || ""}` : `${t.termType[0]}|${t.value}`));

  class Validator {
    /** ox: Oxigraph module; data, shapes: Oxigraph stores (may be the same store). */
    constructor(ox, data, shapes) {
      this.ox = ox;
      this.D = data;
      this.S = shapes;
      // plain JS terms when both graphs are TermGraphs (no WASM objects in the hot path)
      const plain = data instanceof TermGraph && shapes instanceof TermGraph;
      const nc = new Map();
      this.n = (v) => { let x = nc.get(v); if (!x) nc.set(v, (x = plain ? data.named(v) : ox.namedNode(v))); return x; };
      this.params = new Map();
      this.memo = new Map();
      this.pathCache = new Map();
      this.typeCache = new Map();
    }
    // ── graph access ──
    objs(G, s, p) {
      if (G === this.S && s) {
        // the shapes graph is read-only during validation: memoise parameter lookups
        const k = key(s) + " " + p;
        let r = this.params.get(k);
        if (!r) this.params.set(k, (r = G.match(s, this.n(p), null).map((q) => q.object)));
        return r;
      }
      return G.match(s, this.n(p), null).map((q) => q.object);
    }
    obj(G, s, p) { return this.objs(G, s, p)[0] || null; }
    subjs(G, p, o) { return G.match(null, this.n(p), o).map((q) => q.subject); }
    list(G, head) {
      const out = [];
      let cur = head, guard = 0;
      while (cur && !(cur.termType === "NamedNode" && cur.value === RDF + "nil") && guard++ < 10000) {
        const f = this.obj(G, cur, RDF + "first");
        if (!f) break;
        out.push(f);
        cur = this.obj(G, cur, RDF + "rest");
      }
      return out;
    }
    uniq(terms) {
      const m = new Map();
      for (const t of terms) m.set(key(t), t);
      return [...m.values()];
    }
    /** SHACL instance: rdf:type/rdfs:subClassOf* in the data graph. */
    isInstance(node, cls) {
      const k = key(node) + "→" + cls.value;
      if (this.typeCache.has(k)) return this.typeCache.get(k);
      const seen = new Set();
      let todo = [...this.objs(this.D, node, RDF + "type")];
      let hit = false;
      while (todo.length && !hit) {
        const c = todo.pop();
        if (seen.has(key(c))) continue;
        seen.add(key(c));
        if (c.equals(cls)) hit = true;
        else todo.push(...this.objs(this.D, c, RDFS + "subClassOf"));
      }
      this.typeCache.set(k, hit);
      return hit;
    }
    instancesOf(cls) {
      const classes = [cls];
      const seen = new Set([key(cls)]);
      for (let i = 0; i < classes.length; i++) for (const sub of this.subjs(this.D, RDFS + "subClassOf", classes[i])) if (!seen.has(key(sub))) { seen.add(key(sub)); classes.push(sub); }
      return this.uniq(classes.flatMap((c) => this.subjs(this.D, RDF + "type", c)));
    }
    // ── paths ──
    parsePath(p) {
      if (p.termType === "NamedNode") return { kind: "pred", iri: p.value };
      const first = this.obj(this.S, p, RDF + "first");
      if (first) return { kind: "seq", items: this.list(this.S, p).map((x) => this.parsePath(x)) };
      const inv = this.obj(this.S, p, SH + "inversePath");
      if (inv) return { kind: "inv", item: this.parsePath(inv) };
      const alt = this.obj(this.S, p, SH + "alternativePath");
      if (alt) return { kind: "alt", items: this.list(this.S, alt).map((x) => this.parsePath(x)) };
      for (const [k, prop] of [["zeroOrMore", "zeroOrMorePath"], ["oneOrMore", "oneOrMorePath"], ["zeroOrOne", "zeroOrOnePath"]]) {
        const x = this.obj(this.S, p, SH + prop);
        if (x) return { kind: k, item: this.parsePath(x) };
      }
      return { kind: "pred", iri: p.value };
    }
    pathString(path) {
      switch (path.kind) {
        case "pred": return `<${path.iri}>`;
        case "inv": return `^${this.pathString(path.item)}`;
        case "seq": return `(${path.items.map((x) => this.pathString(x)).join("/")})`;
        case "alt": return `(${path.items.map((x) => this.pathString(x)).join("|")})`;
        case "zeroOrMore": return `${this.pathString(path.item)}*`;
        case "oneOrMore": return `${this.pathString(path.item)}+`;
        case "zeroOrOne": return `${this.pathString(path.item)}?`;
      }
      return "";
    }
    evalPath(path, node) {
      switch (path.kind) {
        case "pred": return this.D.match(node, this.n(path.iri), null).map((q) => q.object);
        case "inv": {
          if (path.item.kind === "pred") return this.D.match(null, this.n(path.item.iri), node).map((q) => q.subject);
          return this.inverseOf(path.item, node);
        }
        case "seq": {
          let cur = [node];
          for (const it of path.items) cur = this.uniq(cur.flatMap((x) => this.evalPath(it, x)));
          return cur;
        }
        case "alt": return this.uniq(path.items.flatMap((it) => this.evalPath(it, node)));
        case "zeroOrOne": return this.uniq([node, ...this.evalPath(path.item, node)]);
        case "zeroOrMore":
        case "oneOrMore": {
          const seen = new Map();
          if (path.kind === "zeroOrMore") seen.set(key(node), node);
          let frontier = this.evalPath(path.item, node);
          while (frontier.length) {
            const next = [];
            for (const x of frontier) if (!seen.has(key(x))) { seen.set(key(x), x); next.push(x); }
            frontier = next.flatMap((x) => this.evalPath(path.item, x));
          }
          return [...seen.values()];
        }
      }
      return [];
    }
    /** Nodes y such that node is reachable from y by `path` (inverse of a complex path). */
    inverseOf(path, node) {
      switch (path.kind) {
        case "pred": return this.D.match(null, this.n(path.iri), node).map((q) => q.subject);
        case "inv": return this.evalPath(path.item, node);
        case "seq": return this.evalPath({ kind: "seq", items: path.items.slice().reverse().map((x) => ({ kind: "inv", item: x })) }, node);
        case "alt": return this.uniq(path.items.flatMap((x) => this.inverseOf(x, node)));
        default: return this.evalPath({ kind: path.kind, item: { kind: "inv", item: path.item } }, node);
      }
    }
    // ── shapes ──
    /** SHACL boolean parameters must be the RDF term true ("1"^^xsd:boolean is a different term). */
    isTrue(t) { return !!t && t.termType === "Literal" && t.value === "true" && (!t.datatype || t.datatype.value === XSD + "boolean"); }
    allShapes() {
      const S = this.S;
      const found = new Map();
      const add = (t) => t && t.termType !== "Literal" && found.set(key(t), t);
      for (const p of ["targetClass", "targetNode", "targetSubjectsOf", "targetObjectsOf"]) for (const q of S.match(null, this.n(SH + p), null)) add(q.subject);
      for (const c of ["NodeShape", "PropertyShape"]) for (const q of S.match(null, this.n(RDF + "type"), this.n(SH + c))) add(q.subject);
      for (const p of ["node", "property", "qualifiedValueShape", "not"]) for (const q of S.match(null, this.n(SH + p), null)) add(q.object);
      for (const p of ["and", "or", "xone"]) for (const q of S.match(null, this.n(SH + p), null)) this.list(S, q.object).forEach(add);
      return [...found.values()];
    }
    targets(shape) {
      const S = this.S;
      const out = [];
      for (const t of this.objs(S, shape, SH + "targetNode")) out.push(t);
      for (const c of this.objs(S, shape, SH + "targetClass")) out.push(...this.instancesOf(c));
      const types = this.objs(S, shape, RDF + "type");
      if (types.some((t) => t.value === RDFS + "Class" || t.value === "http://www.w3.org/2002/07/owl#Class") && types.some((t) => t.value === SH + "NodeShape" || t.value === SH + "PropertyShape")) out.push(...this.instancesOf(shape));
      for (const p of this.objs(S, shape, SH + "targetSubjectsOf")) out.push(...this.D.match(null, p, null).map((q) => q.subject));
      for (const p of this.objs(S, shape, SH + "targetObjectsOf")) out.push(...this.D.match(null, p, null).map((q) => q.object));
      return this.uniq(out);
    }
    /** Validate all shapes. Returns { conforms, results, shapes, focusChecks }. */
    validate(opts = {}) {
      const results = [];
      let focusChecks = 0;
      const shapes = this.allShapes();
      for (const shape of shapes) {
        if (this.isTrue(this.obj(this.S, shape, SH + "deactivated"))) continue;
        for (const focus of this.targets(shape)) {
          focusChecks++;
          this.validateShape(shape, focus, results, 0);
          if (opts.limit && results.length > opts.limit) break;
        }
      }
      return { conforms: !results.some(() => true), results, shapes: shapes.length, focusChecks };
    }
    conforms(shape, node, depth) {
      const k = key(shape) + "@" + key(node);
      if (this.memo.has(k)) return this.memo.get(k);
      if (depth > 40) return true;
      this.memo.set(k, true); // recursion guard (recursive shapes are undefined in SHACL Core)
      const tmp = [];
      this.validateShape(shape, node, tmp, depth + 1, true);
      const ok = tmp.length === 0;
      this.memo.set(k, ok);
      return ok;
    }
    validateShape(shape, focus, results, depth, stopEarly) {
      const S = this.S;
      if (this.isTrue(this.obj(S, shape, SH + "deactivated"))) return;
      const pathT = this.obj(S, shape, SH + "path");
      const path = pathT ? this.parsePath(pathT) : null;
      const values = path ? this.uniq(this.evalPath(path, focus)) : [focus];
      const severity = this.obj(S, shape, SH + "severity") || this.n(SH + "Violation");
      const messages = this.objs(S, shape, SH + "message");
      const report = (component, value, extra = {}) => {
        results.push({ focusNode: focus, resultPath: pathT || extra.path || null, pathKey: path ? this.pathString(path) : extra.path ? `<${extra.path.value}>` : "", value: value ?? null, sourceShape: shape, sourceConstraintComponent: SH + component + "ConstraintComponent", severity, message: messages.map((x) => x.value) });
      };
      const get = (p) => this.objs(S, shape, SH + p);
      const one = (p) => this.obj(S, shape, SH + p);
      const done = () => stopEarly && results.length > 0;

      for (const c of get("class")) for (const v of values) if (v.termType === "Literal" || !this.isInstance(v, c)) report("Class", v);
      for (const dt of get("datatype")) for (const v of values) if (!this.datatypeOk(v, dt.value)) report("Datatype", v);
      for (const nk of get("nodeKind")) for (const v of values) if (!this.nodeKindOk(v, nk.value)) report("NodeKind", v);
      if (done()) return;
      if (path) {
        const min = one("minCount"), max = one("maxCount");
        if (min && values.length < +min.value) report("MinCount", null);
        if (max && values.length > +max.value) report("MaxCount", null);
      }
      for (const [comp, prop, test] of [["MinExclusive", "minExclusive", (c) => c > 0], ["MinInclusive", "minInclusive", (c) => c >= 0], ["MaxExclusive", "maxExclusive", (c) => c < 0], ["MaxInclusive", "maxInclusive", (c) => c <= 0]]) {
        const lim = one(prop);
        if (!lim) continue;
        for (const v of values) {
          const c = this.compare(v, lim);
          if (c == null || !test(c)) report(comp, v);
        }
      }
      const minL = one("minLength"), maxL = one("maxLength");
      for (const v of values) {
        if (minL && (v.termType === "BlankNode" || [...v.value].length < +minL.value)) report("MinLength", v);
        if (maxL && (v.termType === "BlankNode" || [...v.value].length > +maxL.value)) report("MaxLength", v);
      }
      for (const pat of get("pattern")) {
        let re;
        try { re = new RegExp(pat.value, (one("flags")?.value || "").replace(/[^imsux]/g, "").replace("x", "")); } catch (e) { re = null; }
        for (const v of values) if (v.termType === "BlankNode" || !re || !re.test(v.value)) report("Pattern", v);
      }
      const langIn = one("languageIn");
      if (langIn) {
        const langs = this.list(S, langIn).map((x) => x.value.toLowerCase());
        for (const v of values) {
          const tag = v.termType === "Literal" ? (v.language || "").toLowerCase() : "";
          if (!tag || !langs.some((l) => tag === l || tag.startsWith(l + "-"))) report("LanguageIn", v);
        }
      }
      if (path && this.isTrue(one("uniqueLang"))) {
        const count = new Map();
        for (const v of values) if (v.termType === "Literal" && v.language) count.set(v.language.toLowerCase(), (count.get(v.language.toLowerCase()) || 0) + 1);
        for (const [, n] of count) if (n > 1) report("UniqueLang", null);
      }
      if (done()) return;
      // property pair constraints
      for (const p of get("equals")) {
        const other = this.uniq(this.D.match(focus, p, null).map((q) => q.object));
        const vk = new Set(values.map(key)), ok = new Set(other.map(key));
        for (const v of values) if (!ok.has(key(v))) report("Equals", v);
        for (const o of other) if (!vk.has(key(o))) report("Equals", o);
      }
      for (const p of get("disjoint")) {
        const ok = new Set(this.D.match(focus, p, null).map((q) => key(q.object)));
        for (const v of values) if (ok.has(key(v))) report("Disjoint", v);
      }
      for (const [comp, prop, strict] of [["LessThan", "lessThan", true], ["LessThanOrEquals", "lessThanOrEquals", false]]) {
        for (const p of get(prop)) {
          const others = this.D.match(focus, p, null).map((q) => q.object);
          for (const v of values) for (const o of others) {
            const c = this.compare(v, o);
            if (c == null || (strict ? c >= 0 : c > 0)) report(comp, v); // one result per failing pair
          }
        }
      }
      if (done()) return;
      // logical and shape-based constraints
      for (const s of get("not")) for (const v of values) if (this.conforms(s, v, depth)) report("Not", v);
      for (const l of get("and")) { const ss = this.list(S, l); for (const v of values) if (!ss.every((s) => this.conforms(s, v, depth))) report("And", v); }
      for (const l of get("or")) { const ss = this.list(S, l); for (const v of values) if (!ss.some((s) => this.conforms(s, v, depth))) report("Or", v); }
      for (const l of get("xone")) { const ss = this.list(S, l); for (const v of values) if (ss.filter((s) => this.conforms(s, v, depth)).length !== 1) report("Xone", v); }
      for (const s of get("node")) for (const v of values) if (!this.conforms(s, v, depth)) report("Node", v);
      for (const ps of get("property")) for (const v of values) { this.validateShape(ps, v, results, depth + 1, stopEarly); if (done()) return; }
      // qualified value shapes
      for (const q of get("qualifiedValueShape")) {
        const qmin = one("qualifiedMinCount"), qmax = one("qualifiedMaxCount");
        let siblings = [];
        if (this.isTrue(one("qualifiedValueShapesDisjoint"))) {
          for (const parent of this.subjs(S, SH + "property", shape)) for (const sib of this.objs(S, parent, SH + "property")) if (!sib.equals(shape)) siblings.push(...this.objs(S, sib, SH + "qualifiedValueShape"));
          siblings = siblings.filter((x) => !x.equals(q));
        }
        const n = values.filter((v) => this.conforms(q, v, depth) && !siblings.some((s) => this.conforms(s, v, depth))).length;
        if (qmin && n < +qmin.value) report("QualifiedMinCount", null);
        if (qmax && n > +qmax.value) report("QualifiedMaxCount", null);
      }
      // closed (node shapes)
      if (this.isTrue(one("closed"))) {
        const allowed = new Set(this.objs(S, shape, SH + "property").map((ps) => this.obj(S, ps, SH + "path")).filter((p) => p && p.termType === "NamedNode").map((p) => p.value));
        const ign = one("ignoredProperties");
        if (ign) for (const p of this.list(S, ign)) allowed.add(p.value);
        for (const v of values) for (const q of this.D.match(v, null, null)) if (!allowed.has(q.predicate.value)) results.push({ focusNode: focus, resultPath: q.predicate, pathKey: `<${q.predicate.value}>`, value: q.object, sourceShape: shape, sourceConstraintComponent: SH + "ClosedConstraintComponent", severity, message: messages.map((x) => x.value) });
      }
      for (const hv of get("hasValue")) if (!values.some((v) => v.equals(hv))) report("HasValue", null);
      const inL = one("in");
      if (inL) {
        const allowed = new Set(this.list(S, inL).map(key));
        for (const v of values) if (!allowed.has(key(v))) report("In", v);
      }
    }
    // ── value semantics ──
    datatypeOk(v, dt) {
      if (v.termType !== "Literal") return false;
      const actual = v.datatype?.value || (v.language ? RDF + "langString" : XSD + "string");
      if (actual !== dt) return false;
      const re = LEX[dt];
      if (re && !re.test(v.value)) return false;
      if (RANGE[dt]) { const n = +v.value; if (n < RANGE[dt][0] || n > RANGE[dt][1]) return false; }
      if (dt === XSD + "date" || dt === XSD + "dateTime") { const d = new Date(v.value.slice(0, 10) + "T00:00:00Z"); if (isNaN(d) || d.toISOString().slice(5, 10) !== v.value.slice(v.value.startsWith("-") ? 6 : 5, v.value.startsWith("-") ? 11 : 10)) return false; }
      return true;
    }
    nodeKindOk(v, nk) {
      const t = v.termType === "NamedNode" ? "IRI" : v.termType === "BlankNode" ? "BlankNode" : "Literal";
      const allowed = { IRI: ["IRI"], BlankNode: ["BlankNode"], Literal: ["Literal"], BlankNodeOrIRI: ["BlankNode", "IRI"], BlankNodeOrLiteral: ["BlankNode", "Literal"], IRIOrLiteral: ["IRI", "Literal"] }[nk.slice(SH.length)];
      return !!allowed && allowed.includes(t);
    }
    /** SPARQL-style comparison: <0, 0, >0, or null when the terms are not comparable. */
    compare(a, b) {
      if (a.termType !== "Literal" || b.termType !== "Literal") return null;
      const da = a.datatype?.value || XSD + "string", db = b.datatype?.value || XSD + "string";
      if (NUMERIC.has(da) && NUMERIC.has(db)) {
        if (!this.datatypeOk(a, da) || !this.datatypeOk(b, db)) return null;
        const x = parseFloat(a.value), y = parseFloat(b.value);
        return x === y ? 0 : x < y ? -1 : 1;
      }
      const same = (d) => da === d && db === d;
      if (same(XSD + "dateTime") || same(XSD + "date") || same(XSD + "time")) {
        const tz = (s) => /(Z|[+-]\d{2}:\d{2})$/.test(s);
        if (tz(a.value) !== tz(b.value)) return null; // indeterminate without timezone
        const ms = (s) => Date.parse(same(XSD + "time") ? "1970-01-01T" + s : s.length === 10 ? s + "T00:00:00Z" : s);
        const x = ms(a.value), y = ms(b.value);
        if (isNaN(x) || isNaN(y)) return null;
        return x === y ? 0 : x < y ? -1 : 1;
      }
      if (same(XSD + "string") && !a.language && !b.language) return a.value === b.value ? 0 : a.value < b.value ? -1 : 1;
      if (same(XSD + "boolean")) return a.value === b.value ? 0 : a.value === "false" ? -1 : 1;
      return null;
    }
  }

  /**
   * Term-preserving triple index (union of all graphs). Oxigraph's Store canonicalises typed
   * literals ("1"^^xsd:boolean → "true", "01"^^xsd:integer → "1"), which changes what SHACL sees
   * (sh:pattern, sh:minLength, parameter terms). Built from ox.parse(), which keeps lexical forms.
   */
  /** Plain, interned RDF term (same fields as RDF/JS terms). */
  class Term {
    constructor(termType, value, datatype, language) {
      this.termType = termType;
      this.value = value;
      if (termType === "Literal") { this.datatype = datatype; this.language = language || ""; }
      this._k = key(this);
    }
    equals(o) { return !!o && key(o) === this._k; }
  }
  class TermGraph {
    constructor(quads) {
      this.terms = new Map();
      this.all = [];
      this.byS = new Map(); this.byP = new Map(); this.byO = new Map(); this.bySP = new Map(); this.byPO = new Map();
      const seen = new Set();
      const push = (m, k, q) => { let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(q); };
      for (const q0 of quads) {
        const q = Array.isArray(q0)
          ? { subject: this.dsTerm(q0[0]), predicate: this.dsTerm(q0[1]), object: this.dsTerm(q0[2]) }
          : { subject: this.term(q0.subject), predicate: this.term(q0.predicate), object: this.term(q0.object) };
        const k = q.subject._k + " " + q.predicate._k + " " + q.object._k;
        if (seen.has(k)) continue;
        seen.add(k);
        this.all.push(q);
        push(this.byS, q.subject._k, q); push(this.byP, q.predicate._k, q); push(this.byO, q.object._k, q);
        push(this.bySP, q.subject._k + " " + q.predicate._k, q); push(this.byPO, q.predicate._k + " " + q.object._k, q);
      }
    }
    get size() { return this.all.length; }
    term(t) {
      if (t instanceof Term) return t;
      const tt = t.termType, v = t.value;
      const dt = tt === "Literal" ? t.datatype?.value || "" : "", lang = tt === "Literal" ? t.language || "" : "";
      const k = tt === "Literal" ? `L|${v}|${dt}|${lang}` : `${tt[0]}|${v}`;
      let x = this.terms.get(k);
      if (!x) this.terms.set(k, (x = new Term(tt, v, tt === "Literal" ? this.named(dt) : undefined, lang)));
      return x;
    }
    /** Term of a KG.RDF dataset quad ({t: "I"|"B"|"L", v, dt, lang}). */
    dsTerm(t) {
      if (t.t === "I") return this.named(t.v);
      if (t.t === "B") return this.term({ termType: "BlankNode", value: t.v });
      return this.term({ termType: "Literal", value: t.v, datatype: { value: t.lang ? RDF + "langString" : t.dt }, language: t.lang || "" });
    }
    named(v) {
      const k = "N|" + v;
      let x = this.terms.get(k);
      if (!x) this.terms.set(k, (x = new Term("NamedNode", v)));
      return x;
    }
    match(s, p, o) {
      let base;
      if (s && p) {
        base = this.bySP.get(key(s) + " " + key(p)) || [];
        if (!o) return base;
        const ko = key(o);
        return base.filter((q) => q.object._k === ko);
      }
      if (p && o) return this.byPO.get(key(p) + " " + key(o)) || [];
      if (s) base = this.byS.get(key(s)) || [];
      else if (o) base = this.byO.get(key(o)) || [];
      else if (p) base = this.byP.get(key(p)) || [];
      else base = this.all;
      if (!(s && (p || o)) && !(o && p)) return base;
      const kp = p && key(p), ko = o && key(o);
      return base.filter((q) => (!p || q.predicate._k === kp) && (!o || q.object._k === ko));
    }
  }
  function graphFromText(ox, text, format, base_iri) {
    return new TermGraph(ox.parse(text, { format, ...(base_iri ? { base_iri } : {}) }));
  }

  /** Validation report as RDF (sh:ValidationReport) in N-Triples. */
  function reportNTriples(res) {
    const t = (x) => (!x ? null : x.termType === "NamedNode" ? `<${x.value}>` : x.termType === "BlankNode" ? `_:${x.value}` : `"${x.value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"${x.language ? "@" + x.language : x.datatype && x.datatype.value !== XSD + "string" ? `^^<${x.datatype.value}>` : ""}`);
    const L = [`_:report <${RDF}type> <${SH}ValidationReport> .`, `_:report <${SH}conforms> "${res.conforms}"^^<${XSD}boolean> .`];
    res.results.forEach((r, i) => {
      const b = `_:r${i}`;
      L.push(`_:report <${SH}result> ${b} .`, `${b} <${RDF}type> <${SH}ValidationResult> .`, `${b} <${SH}focusNode> ${t(r.focusNode)} .`, `${b} <${SH}sourceConstraintComponent> <${r.sourceConstraintComponent}> .`, `${b} <${SH}resultSeverity> ${t(r.severity)} .`);
      if (r.sourceShape) L.push(`${b} <${SH}sourceShape> ${t(r.sourceShape)} .`);
      if (r.resultPath && r.resultPath.termType === "NamedNode") L.push(`${b} <${SH}resultPath> ${t(r.resultPath)} .`);
      if (r.value) L.push(`${b} <${SH}value> ${t(r.value)} .`);
      for (const m of r.message || []) L.push(`${b} <${SH}resultMessage> "${m.replace(/"/g, '\\"')}" .`);
    });
    return L.join("\n") + "\n";
  }

  /** Convenience: validate data (store) against a shapes Turtle string. */
  function validateTurtle(ox, data, shapesTurtle) {
    return new Validator(ox, data, graphFromText(ox, shapesTurtle, "text/turtle")).validate();
  }

  /** Index a KG.RDF dataset ({quads: [[s, p, o, g], …]}) as one union graph. */
  TermGraph.fromDataset = (ds) => new TermGraph(ds.quads);

  KG.SHACL = { Validator, TermGraph, graphFromText, reportNTriples, validateTurtle, key };
})((window.KG = window.KG || {}));
