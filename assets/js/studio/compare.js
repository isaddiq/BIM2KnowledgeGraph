/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * compare.js — knowledge-graph version comparison of two IFC models.
 *
 * Identity policy: objects are matched by GlobalId when the GlobalId is unique
 * in both models. Objects without a GlobalId (materials, classification
 * references) are matched by (kind, IFC class, name) only when that key is
 * unique in both models, and such matches are reported as "matched by name".
 * Duplicate GlobalIds are never matched and are listed as uncertain.
 */
(function (KG) {
  "use strict";

  function keyed(m) {
    const byGuid = new Map();
    const dup = new Set();
    const byName = new Map();
    const dupName = new Set();
    for (const n of m.nodes.values()) {
      if (n.virtual) continue;
      if (n.guid) {
        if (byGuid.has(n.guid)) dup.add(n.guid);
        else byGuid.set(n.guid, n);
      } else {
        const k = `${n.kind}|${n.cls}|${n.name || n.label}`;
        if (byName.has(k)) dupName.add(k);
        else byName.set(k, n);
      }
    }
    for (const g of dup) byGuid.delete(g);
    for (const k of dupName) byName.delete(k);
    return { byGuid, dup, byName, dupName };
  }

  /** Comparable description of a node (attributes, properties, quantities, materials, type, storey, systems). */
  function signature(m, n, keyOf) {
    const sig = { attributes: {}, properties: {}, quantities: {}, materials: [], type: null, storey: null, systems: [] };
    for (const k of ["name", "cls", "objectType", "predefinedType", "tag", "longName", "description", "elevation", "overallWidth", "overallHeight", "layer"]) if (n[k] != null && n[k] !== "") sig.attributes[k] = n[k];
    for (const ps of m.propertySets(n)) {
      if (ps.inherited) continue;
      for (const p of ps.props) {
        const k = ps.name + "." + p.name;
        const v = p.unit ? `${p.value} ${p.unit}` : p.value;
        (ps.kind === "Q" ? sig.quantities : sig.properties)[k] = v;
      }
    }
    const mats = n.materials?.length ? n.materials : [];
    sig.materials = [...new Set(mats.map((x) => {
      const mn = m.nodes.get(x.id);
      return `${mn?.label || x.id}${x.layer ? ` [layer ${x.layer}${x.thickness != null ? `, ${x.thickness}` : ""}]` : ""}${x.fraction != null ? ` [${x.fraction}]` : ""}`;
    }))].sort();
    if (n.typeId) sig.type = keyOf(n.typeId);
    if (n.storey) sig.storey = keyOf(n.storey);
    sig.systems = m.outE(n.id, "memberOf").map((e) => keyOf(e.t)).sort();
    return sig;
  }

  function diffMaps(a, b, kind, out) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const x = a[k], y = b[k];
      if (String(x) !== String(y)) out.push({ kind, field: k, before: x ?? null, after: y ?? null });
    }
  }

  /** Compare model A (old) with model B (new). opts: { includeDerived:false } */
  function diff(A, B, opts = {}) {
    const ka = keyed(A), kb = keyed(B);
    const pairs = []; // [nodeA, nodeB, how]
    const matchedA = new Set(), matchedB = new Set();
    for (const [g, na] of ka.byGuid) {
      const nb = kb.byGuid.get(g);
      if (nb) { pairs.push([na, nb, "GlobalId"]); matchedA.add(na.id); matchedB.add(nb.id); }
    }
    for (const [k, na] of ka.byName) {
      const nb = kb.byName.get(k);
      if (nb) { pairs.push([na, nb, "name"]); matchedA.add(na.id); matchedB.add(nb.id); }
    }
    const uncertain = [];
    for (const g of new Set([...ka.dup, ...kb.dup])) uncertain.push({ globalId: g, reason: `GlobalId is duplicated in ${ka.dup.has(g) && kb.dup.has(g) ? "both models" : ka.dup.has(g) ? "the old model" : "the new model"}; not matched` });
    for (const k of new Set([...ka.dupName, ...kb.dupName])) uncertain.push({ key: k, reason: "several objects without GlobalId share kind, class and name; not matched" });
    // stable cross-model keys
    const keyA = new Map(), keyB = new Map();
    for (const [na, nb, how] of pairs) {
      const k = how === "GlobalId" ? na.guid : `name:${na.kind}|${na.cls}|${na.name || na.label}`;
      keyA.set(na.id, k);
      keyB.set(nb.id, k);
    }
    const keyOfA = (id) => keyA.get(id) || "A:" + id;
    const keyOfB = (id) => keyB.get(id) || "B:" + id;
    // objects whose identity is uncertain (duplicate GlobalId / ambiguous name key) are reported only as uncertain
    const uncertainNode = (n, k) => (n.guid ? k.dup.has(n.guid) : k.dupName.has(`${n.kind}|${n.cls}|${n.name || n.label}`));
    const relevant = (n) => !n.virtual && n.kind !== "Port" && n.kind !== "Opening";
    const added = [...B.nodes.values()].filter((n) => relevant(n) && !matchedB.has(n.id) && !uncertainNode(n, kb));
    const removed = [...A.nodes.values()].filter((n) => relevant(n) && !matchedA.has(n.id) && !uncertainNode(n, ka));
    const modified = [];
    for (const [na, nb, how] of pairs) {
      if (!relevant(na)) continue;
      const sa = signature(A, na, keyOfA), sb = signature(B, nb, keyOfB);
      const changes = [];
      diffMaps(sa.attributes, sb.attributes, "attribute", changes);
      diffMaps(sa.properties, sb.properties, "property", changes);
      diffMaps(sa.quantities, sb.quantities, "quantity", changes);
      if (sa.materials.join("|") !== sb.materials.join("|")) changes.push({ kind: "material", field: "materials", before: sa.materials.join("; "), after: sb.materials.join("; ") });
      if (sa.type !== sb.type) changes.push({ kind: "type", field: "type", before: label(A, na.typeId), after: label(B, nb.typeId) });
      if (sa.storey !== sb.storey) changes.push({ kind: "spatial", field: "storey", before: label(A, na.storey), after: label(B, nb.storey) });
      if (sa.systems.join("|") !== sb.systems.join("|")) changes.push({ kind: "system", field: "systems", before: A.outE(na.id, "memberOf").map((e) => label(A, e.t)).join("; "), after: B.outE(nb.id, "memberOf").map((e) => label(B, e.t)).join("; ") });
      if (changes.length) modified.push({ key: keyA.get(na.id), matchedBy: how, a: na.id, b: nb.id, cls: nb.cls, name: nb.label, changes });
    }
    // relationships
    let skippedUncertain = 0;
    const edgeKeys = (M, keyOf, k) => {
      const s = new Map();
      for (const e of M.edges) {
        if ([e.s, e.t].some((x) => M.nodes.get(x) && uncertainNode(M.nodes.get(x), k))) { skippedUncertain++; continue; }
        if (!opts.includeDerived && e.origin !== "explicit") continue;
        const a = M.nodes.get(e.s), b = M.nodes.get(e.t);
        if (!a || !b || a.kind === "Port" || b.kind === "Port" || a.kind === "Opening" || b.kind === "Opening") continue;
        s.set(`${keyOf(e.s)}|${e.pred}|${keyOf(e.t)}`, e);
      }
      return s;
    };
    const ea = edgeKeys(A, keyOfA, ka), eb = edgeKeys(B, keyOfB, kb);
    const relAdded = [...eb.keys()].filter((k) => !ea.has(k)).map((k) => rel(B, eb.get(k)));
    const relRemoved = [...ea.keys()].filter((k) => !eb.has(k)).map((k) => rel(A, ea.get(k)));
    const byKind = {};
    for (const mo of modified) for (const c of mo.changes) byKind[c.kind] = (byKind[c.kind] || 0) + 1;
    const relByPred = (list) => list.reduce((o, r) => ((o[r.pred] = (o[r.pred] || 0) + 1), o), {});
    return {
      a: { file: A.meta.fileName, sha256: A.meta.sourceHash, schema: A.meta.schema, nodes: A.nodes.size, edges: A.edges.length },
      b: { file: B.meta.fileName, sha256: B.meta.sourceHash, schema: B.meta.schema, nodes: B.nodes.size, edges: B.edges.length },
      policy: "GlobalId when unique in both models; otherwise (kind, class, name) when unique, reported as matched by name. Duplicates are not matched.",
      summary: { matched: pairs.length, matchedByName: pairs.filter((p) => p[2] === "name").length, added: added.length, removed: removed.length, modified: modified.length, changesByKind: byKind, relationshipsAdded: relAdded.length, relationshipsRemoved: relRemoved.length, relationshipsAddedByPredicate: relByPred(relAdded), relationshipsRemovedByPredicate: relByPred(relRemoved), uncertain: uncertain.length, relationshipsWithUncertainEndpoints: skippedUncertain, explicitOnly: !opts.includeDerived },
      added: added.map((n) => ({ id: n.id, globalId: n.guid || null, cls: n.cls, name: n.label, kind: n.kind })),
      removed: removed.map((n) => ({ id: n.id, globalId: n.guid || null, cls: n.cls, name: n.label, kind: n.kind })),
      modified, relAdded, relRemoved, uncertain,
    };
  }
  const label = (m, id) => (id ? m.nodes.get(id)?.label ?? id : null);
  const rel = (m, e) => ({ pred: e.pred, origin: e.origin, source: label(m, e.s), sourceGlobalId: m.nodes.get(e.s)?.guid || null, target: label(m, e.t), targetGlobalId: m.nodes.get(e.t)?.guid || null, ifcRel: e.attrs?.rel || null });

  function toCSVRows(d) {
    const rows = [];
    for (const n of d.added) rows.push({ change: "element added", globalId: n.globalId || "", ifcClass: n.cls, name: n.name, field: "", before: "", after: "" });
    for (const n of d.removed) rows.push({ change: "element removed", globalId: n.globalId || "", ifcClass: n.cls, name: n.name, field: "", before: "", after: "" });
    for (const mo of d.modified) for (const c of mo.changes) rows.push({ change: c.kind + " modified", globalId: mo.matchedBy === "GlobalId" ? mo.key : "", ifcClass: mo.cls, name: mo.name, field: c.field, before: c.before ?? "", after: c.after ?? "" });
    for (const r of d.relAdded) rows.push({ change: "relationship added", globalId: r.sourceGlobalId || "", ifcClass: "", name: r.source, field: r.pred, before: "", after: r.target });
    for (const r of d.relRemoved) rows.push({ change: "relationship removed", globalId: r.sourceGlobalId || "", ifcClass: "", name: r.source, field: r.pred, before: r.target, after: "" });
    for (const u of d.uncertain) rows.push({ change: "uncertain match", globalId: u.globalId || "", ifcClass: "", name: u.key || "", field: "", before: "", after: u.reason });
    return rows;
  }

  KG.Compare = { diff, toCSVRows, signature };
})((window.KG = window.KG || {}));
