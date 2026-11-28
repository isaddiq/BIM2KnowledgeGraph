/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * enrich.js — semantic enrichment rules. Every derived statement records the
 * rule id, method, parameters, source entities and a verification state, and
 * every rule can be switched off. Explicit IFC relationships are never
 * modified; derived edges are kept separate (edge.origin !== "explicit").
 *
 * origin        verification             meaning
 * derived       deterministic            follows necessarily from explicit IFC data
 * derived       source-asserted pairing  follows from an explicit pairing in the file (CorrespondingBoundary)
 * geometric     geometric-tolerance      computed from geometry with stated tolerances
 * candidate     requires-verification    plausible, but the data does not establish it
 */
(function (KG) {
  "use strict";
  const S = KG.Schema;

  const RULES = [
    { id: "R-HOST", title: "Hosting", pred: "hosts", origin: "derived", verification: "deterministic", default: true,
      method: "host —IfcRelVoidsElement→ opening ←IfcRelFillsElement— filler ⇒ host hosts filler" },
    { id: "R-PORT-FLOW", title: "MEP flow from ports", pred: "feeds / connectedViaPorts", origin: "derived", verification: "deterministic", default: true,
      method: "Elements whose ports are connected by IfcRelConnectsPorts. 'feeds' only when the ports' FlowDirection (SOURCE / SINK) gives one consistent direction; otherwise the symmetric 'connectedViaPorts'." },
    { id: "R-SB-CORR", title: "Space adjacency (corresponding boundaries)", pred: "adjacentTo", origin: "derived", verification: "source-asserted pairing", default: true,
      method: "Two 2nd-level space boundaries that reference each other through IfcRelSpaceBoundary2ndLevel.CorrespondingBoundary." },
    { id: "R-SB-GEOM", title: "Space adjacency (boundary geometry)", pred: "adjacentTo", origin: "geometric", verification: "geometric-tolerance", default: true,
      params: { angleTolDeg: 5, maxGapM: 0.8, minOverlapM2: 0.05 },
      method: "Boundary surfaces of two spaces on the same element face each other: parallel planes (angle ≤ angleTolDeg), plane distance ≤ maxGapM and projected overlap area ≥ minOverlapM2. Surfaces come from IfcConnectionSurfaceGeometry placed in the space's object coordinate system." },
    { id: "R-SB-SHARED", title: "Shared boundary element (candidate)", pred: "sharesBoundaryElement", origin: "candidate", verification: "requires-verification", default: true,
      method: "Two spaces are bounded by the same element and no boundary geometry or pairing is available to confirm that they face each other. This does NOT establish adjacency (both spaces may lie on the same side of a wall)." },
    { id: "R-ACCESS", title: "Access through doors, stairs, ramps and lifts", pred: "accessTo", origin: "derived", verification: "deterministic", default: true,
      method: "A door (or an opening filled by a door), stair, ramp or transport element bounds exactly two spaces. Elements bounding more than two spaces give candidate edges." },
    { id: "R-STOREY-ABOVE", title: "Storey order", pred: "above", origin: "derived", verification: "deterministic", default: true,
      method: "Consecutive IfcBuildingStorey instances of one building ordered by Elevation." },
    { id: "R-LOCATED-IN", title: "Building containment", pred: "locatedIn", origin: "derived", verification: "deterministic", default: false,
      method: "Element → IfcBuilding / IfcSite reached through its spatial containment and decomposition chain (IfcRelContainedInSpatialStructure, IfcRelAggregates)." },
  ];

  function defaults() {
    const enabled = {};
    const params = {};
    for (const r of RULES) {
      enabled[r.id] = r.default;
      if (r.params) params[r.id] = { ...r.params };
    }
    return { enabled, params };
  }

  const meta = (rule, extra) => ({ origin: rule.origin, ruleId: rule.id, rule: rule.title, method: rule.method, verification: rule.verification, ...extra });

  /** Run all enabled rules. `settings` = { enabled: {id: bool}, params: {id: {...}} }. */
  function run(m, settings) {
    const st = settings || m.enrichSettings || defaults();
    m.enrichSettings = st;
    const on = (id) => st.enabled[id] !== false && (st.enabled[id] ?? RULES.find((r) => r.id === id)?.default);
    const stats = {};
    const R = Object.fromEntries(RULES.map((r) => [r.id, r]));
    if (on("R-HOST")) stats["R-HOST"] = ruleHost(m, R["R-HOST"]);
    m.buildIndex();
    if (on("R-PORT-FLOW")) stats["R-PORT-FLOW"] = rulePorts(m, R["R-PORT-FLOW"]);
    if (m.boundaries?.length) Object.assign(stats, ruleSpaces(m, R, on, st.params));
    if (on("R-STOREY-ABOVE")) stats["R-STOREY-ABOVE"] = ruleStoreys(m, R["R-STOREY-ABOVE"]);
    m.buildIndex();
    if (on("R-LOCATED-IN")) stats["R-LOCATED-IN"] = ruleLocatedIn(m, R["R-LOCATED-IN"]);
    m.buildIndex();
    m.meta.enrichment = { stats, settings: JSON.parse(JSON.stringify(st)), ranAt: new Date().toISOString() };
    return stats;
  }

  /** Re-run enrichment on a loaded model after the user changed rule settings. */
  function rerun(m, settings) {
    m.dropDerived();
    run(m, settings);
    for (const n of m.nodes.values()) delete n._pv;
    m.finalize();
    return m.meta.enrichment;
  }

  function ruleHost(m, rule) {
    let n = 0;
    for (const e of m.edges.slice()) {
      if (e.pred !== "fills") continue;
      const opening = e.t;
      for (const h of m.inE(opening, "hasOpening")) {
        if (m.addEdge(h.s, e.s, "hosts", meta(rule, { via: opening, sources: [h.s, opening, e.s], relIds: [h.attrs?.relId, e.attrs?.relId].filter(Boolean) }))) n++;
        const filler = m.nodes.get(e.s);
        if (filler) filler.hostId = h.s;
      }
    }
    return { added: n };
  }

  function rulePorts(m, rule) {
    const ownerOf = (port) => m.inE(port, "hasPort")[0]?.s || null;
    let feeds = 0, undirected = 0, conflicting = 0;
    for (const e of m.edges.slice()) {
      if (e.pred !== "portConnectedTo") continue;
      const a = ownerOf(e.s);
      const b = ownerOf(e.t);
      if (!a || !b || a === b) continue;
      const da = m.nodes.get(e.s)?.flowDirection || "";
      const db = m.nodes.get(e.t)?.flowDirection || "";
      const ab = (da === "SOURCE" || db === "SINK") && !(da === "SINK" || db === "SOURCE");
      const ba = (db === "SOURCE" || da === "SINK") && !(db === "SINK" || da === "SOURCE");
      const base = { viaPorts: [e.s, e.t], sources: [a, e.s, e.t, b], relIds: [e.attrs?.relId].filter(Boolean), flowDirections: [da || "unset", db || "unset"] };
      if (ab && m.addEdge(a, b, "feeds", meta(rule, { ...base, directed: true }))) feeds++;
      else if (ba && m.addEdge(b, a, "feeds", meta(rule, { ...base, viaPorts: [e.t, e.s], directed: true }))) feeds++;
      else if (!ab && !ba) {
        const reason = da && db && da === db && da !== "SOURCEANDSINK" && da !== "NOTDEFINED" ? "conflicting flow directions" : "flow direction not stated";
        if (reason === "conflicting flow directions") conflicting++;
        if (m.addEdge(a, b, "connectedViaPorts", meta(rule, { ...base, directed: false, reason }))) undirected++;
      }
    }
    return { feeds, connectedViaPorts: undirected, conflicting };
  }

  function storeyOfSpace(m, id) {
    for (const p of m.spatialPath(id)) if (m.nodes.get(p)?.cls === "IfcBuildingStorey") return p;
    return null;
  }

  const ACCESS_CLASSES = [["IfcDoor", "door"], ["IfcStair", "stair"], ["IfcStairFlight", "stair"], ["IfcRamp", "ramp"], ["IfcRampFlight", "ramp"], ["IfcTransportElement", "lift"]];
  function accessMode(m, id) {
    const n = m.nodes.get(id);
    if (!n) return null;
    for (const [c, mode] of ACCESS_CLASSES) if (S.isA(n.cls, c)) return mode;
    if (n.kind === "Opening") {
      const filler = m.inE(id, "fills").map((x) => m.nodes.get(x.s)).find((f) => f && S.isA(f.cls, "IfcDoor"));
      if (filler) return "door";
    }
    return null;
  }

  function ruleSpaces(m, R, on, params) {
    const stats = {};
    const byElement = new Map();
    const byRel = new Map();
    for (const b of m.boundaries) {
      let l = byElement.get(b.element);
      if (!l) byElement.set(b.element, (l = []));
      l.push(b);
      byRel.set(b.relId, b);
    }
    // ── access (doors, stairs, ramps, lifts) ──
    if (on("R-ACCESS")) {
      const rule = R["R-ACCESS"];
      let det = 0, cand = 0, ext = 0;
      let exterior = false;
      for (const [el, list] of byElement) {
        const mode = accessMode(m, el);
        if (!mode) continue;
        const spaces = [...new Set(list.map((b) => b.space))];
        const ambiguous = spaces.length > 2;
        for (let i = 0; i < spaces.length; i++) {
          for (let j = i + 1; j < spaces.length; j++) {
            const sa = storeyOfSpace(m, spaces[i]);
            const sb = storeyOfSpace(m, spaces[j]);
            const attrs = meta(rule, { via: el, mode, sources: [spaces[i], el, spaces[j]], relIds: list.filter((b) => b.space === spaces[i] || b.space === spaces[j]).map((b) => b.relId), vertical: !!(sa && sb && sa !== sb) });
            if (ambiguous) Object.assign(attrs, { origin: "candidate", verification: "requires-verification", reason: `${mode} bounds ${spaces.length} spaces` });
            if (m.addEdge(spaces[i], spaces[j], "accessTo", attrs)) ambiguous ? cand++ : det++;
          }
        }
        if (mode === "door" && list.some((b) => /EXTERNAL/.test(b.side || ""))) {
          if (!exterior) {
            m.addNode({ id: "exterior", kind: "Exterior", cls: "Exterior", name: "Exterior", label: "Exterior", virtual: true });
            exterior = true;
          }
          for (const b of list) if (/EXTERNAL/.test(b.side || "") && m.addEdge("exterior", b.space, "accessTo", meta(rule, { via: el, mode, sources: [b.space, el], relIds: [b.relId], reason: "InternalOrExternalBoundary = EXTERNAL on a door boundary" }))) ext++;
        }
      }
      stats["R-ACCESS"] = { added: det, candidates: cand, exterior: ext };
    }
    // ── adjacency ──
    const doCorr = on("R-SB-CORR"), doGeom = on("R-SB-GEOM"), doShared = on("R-SB-SHARED");
    if (!doCorr && !doGeom && !doShared) return stats;
    const gp = { ...(R["R-SB-GEOM"].params), ...(params?.["R-SB-GEOM"] || {}) };
    const scale = m.meta.lengthScale || 1; // model unit → m
    const tol = { angleTolDeg: gp.angleTolDeg, maxGap: gp.maxGapM / scale, minOverlap: gp.minOverlapM2 / (scale * scale) };
    const reader = m.step && KG.Geometry ? new KG.Geometry.GeometryReader(m.step) : null;
    const polyCache = new Map();
    const polysOf = (b) => {
      if (!reader || !b.conn) return null;
      if (polyCache.has(b.relId)) return polyCache.get(b.relId);
      let res = null;
      try {
        const sp = m.nodes.get(b.space);
        const r = reader.boundaryPolygons(b.conn, reader.productMatrix(sp.ifcId));
        res = r.polygons.length ? r.polygons : null;
      } catch (e) { res = null; }
      polyCache.set(b.relId, res);
      return res;
    };
    let corr = 0, geom = 0, shared = 0, rejected = 0, geomTests = 0;
    for (const [el, list] of byElement) {
      if (accessMode(m, el)) continue; // handled by R-ACCESS
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const bi = list[i], bj = list[j];
          if (bi.space === bj.space) continue;
          const paired = (bi.corresponding && bi.corresponding === bj.relId) || (bj.corresponding && bj.corresponding === bi.relId);
          if (paired) {
            if (doCorr && m.addEdge(bi.space, bj.space, "adjacentTo", meta(R["R-SB-CORR"], { via: el, sources: [bi.space, el, bj.space], relIds: [bi.relId, bj.relId] }))) corr++;
            continue;
          }
          const pi = polysOf(bi), pj = polysOf(bj);
          if (pi && pj) {
            if (!doGeom) continue;
            geomTests++;
            const f = KG.Geometry.facing(pi, pj, tol);
            if (f.facing) {
              const e = m.addEdge(bi.space, bj.space, "adjacentTo", meta(R["R-SB-GEOM"], { via: el, sources: [bi.space, el, bj.space], relIds: [bi.relId, bj.relId], params: gp, measured: { overlapM2: +(f.overlap * scale * scale).toFixed(4), gapM: +(f.gap * scale).toFixed(4), angleDeg: +f.angle.toFixed(2), areaMethod: f.areaMethod } }));
              if (e) geom++;
            } else rejected++;
            continue;
          }
          if (doShared && m.addEdge(bi.space, bj.space, "sharesBoundaryElement", meta(R["R-SB-SHARED"], { via: el, sources: [bi.space, el, bj.space], relIds: [bi.relId, bj.relId], reason: !bi.conn || !bj.conn ? "no connection geometry" : "connection geometry type not supported" }))) shared++;
        }
      }
    }
    if (doCorr) stats["R-SB-CORR"] = { added: corr };
    if (doGeom) stats["R-SB-GEOM"] = { added: geom, tested: geomTests, rejected, tolerance: gp };
    if (doShared) stats["R-SB-SHARED"] = { added: shared };
    return stats;
  }

  function ruleStoreys(m, rule) {
    const byBuilding = new Map();
    for (const n of m.nodes.values()) {
      if (n.cls !== "IfcBuildingStorey" || typeof n.elevation !== "number") continue;
      const b = m.spatialPath(n.id).find((p) => S.isA(m.nodes.get(p)?.cls || "", "IfcFacility") || m.nodes.get(p)?.cls === "IfcBuilding") || "-";
      if (!byBuilding.has(b)) byBuilding.set(b, []);
      byBuilding.get(b).push(n);
    }
    let added = 0;
    for (const list of byBuilding.values()) {
      list.sort((a, b) => a.elevation - b.elevation);
      for (let i = 1; i < list.length; i++) {
        if (list[i].elevation === list[i - 1].elevation) continue;
        if (m.addEdge(list[i].id, list[i - 1].id, "above", meta(rule, { sources: [list[i].id, list[i - 1].id], elevations: [list[i].elevation, list[i - 1].elevation] }))) added++;
      }
    }
    return { added };
  }

  function ruleLocatedIn(m, rule) {
    let added = 0;
    for (const n of m.nodes.values()) {
      if (n.kind !== "Element") continue;
      const path = m.spatialPath(n.id);
      if (!path.length) continue;
      for (const p of path.slice(1)) {
        const c = m.nodes.get(p)?.cls;
        if (c === "IfcBuilding" || c === "IfcSite" || S.isA(c || "", "IfcFacility")) {
          if (m.addEdge(n.id, p, "locatedIn", meta(rule, { sources: [n.id, ...path.slice(0, path.indexOf(p) + 1)] }))) added++;
        }
      }
    }
    return { added };
  }

  /**
   * Component mass from explicit data only: a single material with an IFC mass
   * density and an explicit volume quantity. Never uses assumed densities.
   */
  function deriveMass(m) {
    let derived = 0, skipped = 0;
    for (const n of m.nodes.values()) {
      if (n.kind !== "Element") continue;
      delete n.derivedMass;
      const mats = n.materials?.length ? n.materials : n.materialsInherited || [];
      const ids = [...new Set(mats.map((x) => x.id))];
      if (ids.length !== 1) continue;
      const mat = m.nodes.get(ids[0]);
      if (!mat?.massDensity) continue;
      let vol = null;
      for (const ps of m.propertySets(n)) {
        if (ps.kind !== "Q") continue;
        for (const p of ps.props) if (/^(NetVolume|GrossVolume)$/.test(p.name) && typeof p.value === "number" && (!vol || p.name === "NetVolume")) vol = { ...p, pset: ps.name };
      }
      if (!vol) continue;
      if (vol.unitScale == null || mat.massDensity.scale == null) { skipped++; continue; }
      const kg = vol.value * vol.unitScale * mat.massDensity.value * mat.massDensity.scale;
      n.derivedMass = { value: kg, unit: "kg", qudt: "unit:KiloGM", method: `${vol.pset}.${vol.name} × ${mat.label}.MassDensity`, volume: vol.value, volumeUnit: vol.unit, density: mat.massDensity.value, densityUnit: mat.massDensity.unit, material: mat.id };
      derived++;
    }
    m.meta.massDerivation = { derived, skippedUnknownUnits: skipped };
  }

  /**
   * Evaluation helper (tests / research): compare adjacency methods on pairs of 2nd-level
   * internal boundaries that have geometry, using CorrespondingBoundary as the reference.
   */
  function evaluateAdjacency(m, params) {
    const gp = { ...RULES.find((r) => r.id === "R-SB-GEOM").params, ...(params || {}) };
    const scale = m.meta.lengthScale || 1;
    const tol = { angleTolDeg: gp.angleTolDeg, maxGap: gp.maxGapM / scale, minOverlap: gp.minOverlapM2 / (scale * scale) };
    const reader = new KG.Geometry.GeometryReader(m.step);
    const byElement = new Map();
    for (const b of m.boundaries || []) {
      if (!/INTERNAL/.test(b.side || "") || b.corresponding === undefined) continue;
      if (!byElement.has(b.element)) byElement.set(b.element, []);
      byElement.get(b.element).push(b);
    }
    const cm = { geometric: { tp: 0, fp: 0, fn: 0, tn: 0 }, sharedElement: { tp: 0, fp: 0, fn: 0, tn: 0 } };
    let pairs = 0;
    const polys = (b) => {
      try { return reader.boundaryPolygons(b.conn, reader.productMatrix(m.nodes.get(b.space).ifcId)).polygons; } catch (e) { return []; }
    };
    for (const [el, list] of byElement) {
      if (accessMode(m, el)) continue;
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.space === b.space) continue;
        const truth = a.corresponding === b.relId || b.corresponding === a.relId;
        const pa = polys(a), pb = polys(b);
        if (!pa.length || !pb.length) continue;
        pairs++;
        const g = KG.Geometry.facing(pa, pb, tol).facing;
        const k = (pred) => (pred && truth ? "tp" : pred && !truth ? "fp" : !pred && truth ? "fn" : "tn");
        cm.geometric[k(g)]++;
        cm.sharedElement[k(true)]++;
      }
    }
    const score = (c) => ({ ...c, precision: c.tp + c.fp ? c.tp / (c.tp + c.fp) : null, recall: c.tp + c.fn ? c.tp / (c.tp + c.fn) : null });
    return { pairs, tolerance: gp, geometric: score(cm.geometric), sharedElement: score(cm.sharedElement) };
  }

  KG.Enrich = { RULES, defaults, run, rerun, deriveMass, evaluateAdjacency, accessMode, storeyOfSpace };
})((window.KG = window.KG || {}));
