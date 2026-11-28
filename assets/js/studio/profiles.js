/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * profiles.js — graph profiles (resolution levels and task graphs). A profile
 * selects which nodes and edges of the semantic model go into an export or a
 * query store, and states what it deliberately leaves out. Every node keeps its
 * STEP id / GlobalId, so every profile stays traceable to the IFC source.
 */
(function (KG) {
  "use strict";
  const S = KG.Schema;

  const ALL_KINDS = ["Project", "Spatial", "Element", "Type", "Material", "Classification", "ClassSystem", "System", "Zone", "Group", "Document", "Process", "Actor", "Control", "Resource", "Exterior", "Port", "Opening", "Other"];

  const PROFILES = [
    { id: "full", level: 0, title: "L0 · Full-fidelity IFC graph", short: "Full fidelity",
      desc: "Every IfcRoot object, promoted material / classification / document resources, every extracted relationship, property sets and properties as nodes (shared sets are stored once), quantities with units.",
      psetNodes: true, literals: true,
      omitted: ["Geometry and placements (shape representations are referenced, not converted; OMG profile adds the reference)", "Non-rooted resource entities other than materials, classifications, documents and units (owner history, representation contexts, styles)", "Relationship classes listed as skipped in the conversion report"] },
    { id: "semantic", level: 1, title: "L1 · Simplified semantic graph", short: "Semantic",
      desc: "Building elements, spatial structure, types, materials, classifications, systems and groups with normalised relationships. Properties become literals on their object.",
      psetNodes: false, literals: true,
      dropKinds: ["Port", "Opening", "Process", "Actor", "Control", "Resource"],
      dropPreds: ["hasPort", "portConnectedTo", "hasOpening", "fills"],
      omitted: ["Distribution ports (port-level connectivity is summarised as feeds / connectedViaPorts)", "Openings (replaced by the derived 'hosts' relation from host to door / window)", "Property-set grouping (PROPS literals keep the values, not the set; collisions between equally named properties of different sets are possible)", "Processes, controls, resources and actors"] },
    { id: "spatial", level: 2, title: "L2 · Spatial & topology graph", short: "Spatial",
      desc: "Project → site → building → storey → space hierarchy, space boundaries, adjacency, access through doors / stairs / lifts, storey order, and the elements that bound or connect spaces.",
      omitted: ["Elements that neither bound a space nor provide access", "Types, materials, classifications, systems and properties of elements (spatial elements keep their properties)"] },
    { id: "systems", level: 2, title: "L2 · MEP systems graph", short: "MEP systems",
      desc: "Distribution systems, their members, ports and port connections, derived flow, control elements and served buildings, with the spatial containers of the components.",
      omitted: ["Architectural and structural elements", "Element types and materials"] },
    { id: "material", level: 3, title: "L3 · Material & component graph", short: "Materials",
      desc: "Components with their material assignments (layers, constituents, profiles with thickness / fraction), material properties, types, classifications, assemblies and quantities. Suited to material passports and circular-construction studies.",
      omitted: ["Spatial topology and MEP connectivity", "Components without material, quantity or classification information"] },
    { id: "process", level: 3, title: "L3 · Construction process graph", short: "Process",
      desc: "IfcTask / IfcWorkSchedule / IfcWorkPlan, task sequences (IfcRelSequence), task decomposition, assigned products, resources, actors and controls.",
      omitted: ["Products that are not assigned to a process", "All non-process relationships"] },
    { id: "twin", level: 3, title: "L3 · Operational / digital twin graph", short: "Digital twin",
      desc: "Equipment, sensors, systems, zones and spaces with flow, control and location relationships, plus references to attached operational datasets (time series stay external).",
      omitted: ["Construction elements (walls, slabs …)", "Pipes, ducts and fittings are kept only when they are members of a system", "Observation values (only references to external time-series are stored)"] },
    { id: "robot", level: 3, title: "L3 · Robot navigation graph", short: "Robot navigation",
      desc: "Spaces, storeys and transitions (doors, openings, stairs, ramps, lifts) with an accessibility assessment per transition for the configured robot.",
      omitted: ["Everything except navigable spaces and their transitions", "Metric free-space geometry (only element dimensions given in IFC are used)"] },
  ];

  const DEFAULT_ROBOT = { minClearWidthM: 0.8, minClearHeightM: 2.0, maxStepM: 0.02, canUseStairs: false, canUseRamps: true, canUseLifts: true, canOpenDoors: true };

  function edgeAllowed(e, opts) {
    if (e.origin === "explicit") return true;
    if (opts.includeDerived === false) return false;
    if (e.origin === "candidate" && opts.includeCandidates === false) return false;
    return true;
  }

  /**
   * Select a profile. Returns { profile, nodes:Set<id>, edges:[edge], extraEdges:[edge-like], extraNodes:[node-like] }.
   * opts: { includeDerived, includeCandidates, robot, ids (restrict to these model ids) }.
   */
  function select(m, profileId, opts = {}) {
    const P = PROFILES.find((p) => p.id === profileId) || PROFILES[1];
    const nodes = new Set();
    const restrict = opts.ids || null;
    const add = (id) => { if (m.nodes.has(id) && (!restrict || restrict.has(id) || m.nodes.get(id).virtual)) nodes.add(id); };
    let predOk = () => true;
    const extraEdges = [];
    const extraNodes = [];
    switch (P.id) {
      case "full":
        for (const id of m.nodes.keys()) add(id);
        break;
      case "semantic": {
        const drop = new Set(P.dropKinds);
        for (const n of m.nodes.values()) if (!drop.has(n.kind)) add(n.id);
        const dp = new Set(P.dropPreds);
        predOk = (e) => !dp.has(e.pred);
        break;
      }
      case "spatial": {
        for (const n of m.nodes.values()) if (n.kind === "Project" || n.kind === "Spatial" || n.kind === "Exterior" || n.kind === "Zone") add(n.id);
        for (const e of m.edges) {
          if (e.pred === "boundedBy") add(e.t);
          if ((e.pred === "accessTo" || e.pred === "adjacentTo" || e.pred === "sharesBoundaryElement") && e.attrs?.via) add(e.attrs.via);
        }
        const ok = new Set(["aggregates", "contains", "boundedBy", "adjacentTo", "accessTo", "sharesBoundaryElement", "above", "memberOf", "hosts", "references"]);
        predOk = (e) => ok.has(e.pred);
        break;
      }
      case "systems": {
        const ok = new Set(["memberOf", "feeds", "connectedViaPorts", "hasPort", "portConnectedTo", "controlledBy", "serves", "contains", "aggregates"]);
        for (const n of m.nodes.values()) {
          if (n.kind === "System" || (n.kind === "Element" && S.isA(n.cls, "IfcDistributionElement"))) add(n.id);
        }
        for (const e of m.edges) {
          if ((e.pred === "hasPort" || e.pred === "memberOf" || e.pred === "controlledBy") && nodes.has(e.s)) add(e.t);
          if (e.pred === "serves" && nodes.has(e.s)) add(e.t);
        }
        // spatial containers of the components (for location)
        for (const id of [...nodes]) for (const p of m.spatialPath(id)) if (m.nodes.get(p)?.kind === "Spatial" || m.nodes.get(p)?.kind === "Project") add(p);
        predOk = (e) => ok.has(e.pred) && !(e.pred === "aggregates" && m.nodes.get(e.t)?.kind === "Element");
        break;
      }
      case "material": {
        for (const n of m.nodes.values()) {
          if (n.kind === "Material" || n.kind === "Classification" || n.kind === "ClassSystem") add(n.id);
          if (n.kind === "Element" && (n.materials?.length || n.materialsInherited?.length || n.classRefs?.length || m.propertySets(n).some((p) => p.kind === "Q"))) add(n.id);
        }
        for (const e of m.edges) if (e.pred === "isTypedBy" && nodes.has(e.s)) add(e.t);
        const ok = new Set(["hasMaterial", "isTypedBy", "hasClassification", "inSystem", "aggregates", "nests"]);
        predOk = (e) => ok.has(e.pred) && !(e.pred === "aggregates" && m.nodes.get(e.s)?.kind !== "Element");
        break;
      }
      case "process": {
        for (const n of m.nodes.values()) if (["Process", "Control", "Resource", "Actor"].includes(n.kind)) add(n.id);
        const ok = new Set(["precedes", "operatesOn", "controls", "resourceFor", "responsibleFor", "nests", "hasAssignment", "aggregates"]);
        for (const e of m.edges) if (ok.has(e.pred) && (nodes.has(e.s) || nodes.has(e.t))) { add(e.s); add(e.t); }
        predOk = (e) => ok.has(e.pred);
        break;
      }
      case "twin": {
        for (const n of m.nodes.values()) {
          if (["Project", "Spatial", "System", "Zone"].includes(n.kind)) add(n.id);
          if (n.kind === "Element" && S.isA(n.cls, "IfcDistributionElement") && !S.isA(n.cls, "IfcFlowSegment") && !S.isA(n.cls, "IfcFlowFitting")) add(n.id);
          if (n.kind === "Element" && S.isA(n.cls, "IfcTransportElement")) add(n.id);
        }
        for (const e of m.edges) if (e.pred === "memberOf" && m.nodes.get(e.t)?.kind === "System") add(e.s);
        const ok = new Set(["memberOf", "feeds", "connectedViaPorts", "controlledBy", "serves", "contains", "aggregates", "locatedIn"]);
        predOk = (e) => ok.has(e.pred);
        break;
      }
      case "robot": {
        const nav = navigation(m, opts.robot);
        for (const n of m.nodes.values()) if (n.cls === "IfcSpace" || n.cls === "IfcBuildingStorey" || n.kind === "Exterior" || n.cls === "IfcBuilding" || n.cls === "IfcSite" || n.kind === "Project") add(n.id);
        for (const t of nav.transitions) {
          if (t.via) add(t.via);
          extraEdges.push(t.edge);
        }
        predOk = (e) => e.pred === "aggregates" || (e.pred === "contains" && nodes.has(e.t));
        break;
      }
    }
    const edges = m.edges.filter((e) => nodes.has(e.s) && nodes.has(e.t) && predOk(e) && edgeAllowed(e, opts));
    return { profile: P, nodes, edges, extraEdges: extraEdges.filter((e) => nodes.has(e.s) && nodes.has(e.t)), extraNodes };
  }

  // ── Robot navigation assessment ──
  const toM = (m, v) => (typeof v === "number" && m.meta.lengthScale ? v * m.meta.lengthScale : null);
  function spaceElevationM(m, spaceId) {
    const st = KG.Enrich.storeyOfSpace(m, spaceId);
    const s = st ? m.nodes.get(st) : null;
    return s && typeof s.elevation === "number" ? toM(m, s.elevation) : null;
  }
  function navigation(m, constraints) {
    const c = { ...DEFAULT_ROBOT, ...(constraints || {}) };
    const transitions = [];
    const seen = new Set();
    for (const e of m.edges) {
      let type = null;
      if (e.pred === "accessTo") type = e.attrs?.mode || "door";
      else if (e.pred === "adjacentTo" && e.attrs?.via && S.isA(m.nodes.get(e.attrs.via)?.cls || "", "IfcVirtualElement")) type = "virtual";
      if (!type) continue;
      const key = [e.s, e.t].sort().join("|") + "|" + (e.attrs?.via || "");
      if (seen.has(key)) continue;
      seen.add(key);
      const via = e.attrs?.via ? m.nodes.get(e.attrs.via) : null;
      const reasons = [];
      let state = "accessible";
      const fail = (r) => { state = "not-accessible"; reasons.push(r); };
      const unknown = (r) => { if (state !== "not-accessible") state = "unknown"; reasons.push(r); };
      let width = null, height = null;
      if (via) {
        width = toM(m, via.overallWidth);
        height = toM(m, via.overallHeight);
        if (via.overallWidth == null) for (const [k, v] of m.propMap(via)) if (/\.(Width|ClearWidth)$/.test(k) && typeof v === "number") { width = toM(m, v); break; }
      }
      if (type === "stair" && !c.canUseStairs) fail("stair: robot cannot climb stairs");
      if (type === "ramp" && !c.canUseRamps) fail("ramp not allowed for this robot");
      if (type === "lift" && !c.canUseLifts) fail("lift not allowed for this robot");
      if (type === "door" && !c.canOpenDoors) fail("robot cannot open doors");
      if (type === "door" || type === "virtual") {
        if (width == null) unknown(`passage width not available${m.meta.lengthScale ? "" : " (no project length unit)"}`);
        else if (width < c.minClearWidthM) fail(`width ${width.toFixed(2)} m < ${c.minClearWidthM} m (IFC OverallWidth is a nominal width)`);
        if (height == null) unknown("passage height not available");
        else if (height < c.minClearHeightM) fail(`height ${height.toFixed(2)} m < ${c.minClearHeightM} m`);
      }
      if (type === "lift" && c.canUseLifts) unknown("lift cabin and door dimensions are not represented in the model");
      const ea = e.s === "exterior" ? null : spaceElevationM(m, e.s);
      const eb = e.t === "exterior" ? null : spaceElevationM(m, e.t);
      const dz = ea != null && eb != null ? Math.abs(ea - eb) : null;
      if (type === "door" || type === "virtual") {
        if (dz == null && e.s !== "exterior" && e.t !== "exterior") unknown("storey elevations not available");
        else if (dz != null && dz > c.maxStepM) fail(`floor elevation difference ${dz.toFixed(2)} m > ${c.maxStepM} m`);
      }
      if (e.origin === "candidate") unknown("transition derived from an ambiguous boundary (requires verification)");
      const attrs = { origin: "derived", ruleId: "R-NAV", rule: "Robot navigation assessment", verification: state === "unknown" ? "requires-verification" : "deterministic",
        method: "Transitions from 'accessTo' edges (doors, stairs, ramps, lifts) and adjacency through virtual elements, assessed against the robot constraints.",
        params: c, via: e.attrs?.via, sources: [e.s, e.attrs?.via, e.t].filter(Boolean), transitionType: type, accessibility: state, reasons, clearWidthM: width, heightM: height, elevationDifferenceM: dz, fromEdge: e.id };
      const edge = { id: "nav:" + e.id, s: e.s, t: e.t, pred: "navigableTo", cat: "Navigation", inferred: true, origin: "derived", attrs };
      transitions.push({ from: e.s, to: e.t, via: e.attrs?.via, type, state, reasons, width, height, dz, edge });
    }
    const counts = { accessible: 0, "not-accessible": 0, unknown: 0 };
    for (const t of transitions) counts[t.state]++;
    return { constraints: c, transitions, counts };
  }

  /** Hop-count route over transitions whose assessment is in `allowed` (default: accessible only). */
  function route(nav, from, to, allowed = new Set(["accessible"])) {
    const adj = new Map();
    for (const t of nav.transitions) {
      if (!allowed.has(t.state)) continue;
      for (const [a, b] of [[t.from, t.to], [t.to, t.from]]) {
        if (!adj.has(a)) adj.set(a, []);
        adj.get(a).push({ to: b, t });
      }
    }
    const prev = new Map([[from, null]]);
    const q = [from];
    while (q.length) {
      const v = q.shift();
      if (v === to) break;
      for (const { to: w, t } of adj.get(v) || []) if (!prev.has(w)) { prev.set(w, { v, t }); q.push(w); }
    }
    if (!prev.has(to)) return null;
    const path = [];
    for (let x = to; x != null; x = prev.get(x)?.v ?? null) {
      path.push({ node: x, via: prev.get(x)?.t || null });
      if (!prev.get(x)) break;
    }
    return path.reverse();
  }

  KG.Profiles = { PROFILES, ALL_KINDS, DEFAULT_ROBOT, select, navigation, route, edgeAllowed };
})((window.KG = window.KG || {}));
