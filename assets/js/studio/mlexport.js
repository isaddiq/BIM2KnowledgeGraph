/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * mlexport.js — graph machine-learning dataset export (PyTorch Geometric,
 * DGL, NetworkX or any pipeline). Exports node / edge indices, edge types,
 * categorical and numeric node features with normalisation metadata and
 * missing-value masks, and the mapping from graph indices to IFC identities.
 * No target labels are created: the dataset is unlabelled unless the user adds
 * an annotation column themselves.
 */
(function (KG) {
  "use strict";

  const csvCell = (v) => {
    if (v == null) return "";
    const s = String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const csv = (cols, rows) => [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n";

  /**
   * opts: { profile, includeDerived, minCoverage (0..1, default 0.05), maxFeatures (default 64), siUnits (default true) }
   * Returns { files: {name: text}, meta }.
   */
  function build(model, opts = {}) {
    const sel = KG.Profiles.select(model, opts.profile || "semantic", opts);
    const ids = [...sel.nodes];
    const index = new Map(ids.map((id, i) => [id, i]));
    const nodes = ids.map((id) => model.nodes.get(id));
    const vocab = (arr) => [...new Set(arr)].sort();
    const classes = vocab(nodes.map((n) => n.cls || n.kind));
    const kinds = vocab(nodes.map((n) => n.kind));
    const storeys = ["(none)", ...model.storeys.map((s) => model.nodes.get(s).label)];
    const disciplines = vocab(nodes.map((n) => (n.kind === "Element" ? n.domain || "(none)" : "(none)")));
    const edgesAll = sel.edges.concat(sel.extraEdges);
    const etypes = vocab(edgesAll.map((e) => e.pred));

    // numeric property features: consistent unit per feature, converted to SI when the scale is known
    const stats = new Map();
    for (const n of nodes) {
      for (const ps of ["Element", "Spatial", "System", "Zone", "Type", "Material"].includes(n.kind) ? model.propertySets(n) : []) {
        for (const p of ps.props) {
          if (typeof p.value !== "number" || !Number.isFinite(p.value)) continue;
          const key = ps.name + "." + p.name;
          let s = stats.get(key);
          if (!s) stats.set(key, (s = { key, count: 0, units: new Set(), scales: new Set(), qudt: new Set() }));
          s.count++;
          s.units.add(p.unit || "");
          s.scales.add(p.unitScale ?? null);
          if (p.unitQudt) s.qudt.add(p.unitQudt);
        }
      }
    }
    const minCov = opts.minCoverage ?? 0.05;
    const skipped = [];
    const feats = [];
    for (const s of [...stats.values()].sort((a, b) => b.count - a.count)) {
      if (s.count / Math.max(1, nodes.length) < minCov) continue;
      if (s.units.size > 1) { skipped.push({ feature: s.key, reason: "mixed units: " + [...s.units].join(", ") }); continue; }
      feats.push(s);
      if (feats.length >= (opts.maxFeatures ?? 64)) break;
    }
    const si = opts.siUnits !== false;
    const raw = nodes.map((n) => {
      const pm = new Map();
      for (const ps of ["Element", "Spatial", "System", "Zone", "Type", "Material"].includes(n.kind) ? model.propertySets(n) : []) for (const p of ps.props) {
        const k = ps.name + "." + p.name;
        if (!pm.has(k) && typeof p.value === "number" && Number.isFinite(p.value)) pm.set(k, si && p.unitScale != null ? p.value * p.unitScale : p.value);
      }
      return pm;
    });
    const norm = feats.map((f) => {
      const vals = raw.map((pm) => pm.get(f.key)).filter((v) => v != null);
      const mean = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, vals.length)) || 1;
      const scale = [...f.scales][0];
      return { feature: f.key, unit: si && scale != null ? (f.qudt.size ? [...f.qudt][0] + " (SI)" : "SI-converted") : [...f.units][0] || "", qudt: [...f.qudt][0] || null, converted: si && scale != null, present: vals.length, missing: nodes.length - vals.length, mean, std: sd, method: "z-score over present values; missing values are 0 in the normalised matrix and flagged in the mask" };
    });

    const nodeRows = nodes.map((n, i) => ({ idx: i, graph_id: n.id, global_id: n.guid || "", step_id: n.ifcId ?? "", ifc_class: n.cls || "", kind: n.kind, label: n.label, class_idx: classes.indexOf(n.cls || n.kind), kind_idx: kinds.indexOf(n.kind), storey_idx: n.storey ? storeys.indexOf(model.nodes.get(n.storey).label) : 0, discipline_idx: disciplines.indexOf(n.kind === "Element" ? n.domain || "(none)" : "(none)") }));
    const edgeRows = [];
    for (const e of edgesAll) {
      if (!index.has(e.s) || !index.has(e.t)) continue;
      edgeRows.push({ src: index.get(e.s), dst: index.get(e.t), type_idx: etypes.indexOf(e.pred), type: e.pred, origin: e.origin || "explicit", rule: e.attrs?.ruleId || "", ifc_rel_step_id: e.attrs?.relId ?? "" });
    }
    const fcols = norm.map((f, j) => "f" + j);
    const featRows = raw.map((pm, i) => {
      const r = { idx: i };
      norm.forEach((f, j) => { const v = pm.get(f.feature); r["f" + j] = v == null ? 0 : +((v - f.mean) / f.std).toFixed(6); });
      return r;
    });
    const rawRows = raw.map((pm, i) => {
      const r = { idx: i };
      norm.forEach((f, j) => (r["f" + j] = pm.get(f.feature) ?? ""));
      return r;
    });
    const maskRows = raw.map((pm, i) => {
      const r = { idx: i };
      norm.forEach((f, j) => (r["f" + j] = pm.has(f.feature) ? 1 : 0));
      return r;
    });
    const meta = {
      format: "bim2kg-ml-dataset", formatVersion: 1, generator: `BIM2KnowledgeGraph ${KG.Vocab.VERSION}`,
      source: { file: model.meta.fileName, sha256: model.meta.sourceHash, schema: model.meta.schema },
      profile: { id: sel.profile.id, title: sel.profile.title, omitted: sel.profile.omitted, includeDerived: opts.includeDerived !== false },
      graph: { nodes: nodes.length, edges: edgeRows.length, directed: true, edgeTypes: etypes.length, explicitEdges: edgeRows.filter((r) => r.origin === "explicit").length },
      vocabularies: { class: classes, kind: kinds, storey: storeys, discipline: disciplines, edge_type: etypes },
      numericFeatures: norm.map((f, j) => ({ column: "f" + j, ...f })),
      skippedFeatures: skipped,
      labels: "None. No target labels are included; add an annotation column if you need supervised learning.",
      files: { "nodes.csv": "node index ↔ graph id ↔ IFC GlobalId / STEP id, categorical feature indices", "edges.csv": "edge index (src, dst), edge type index, origin (explicit / derived / geometric / candidate)", "features.csv": "normalised numeric features", "features_raw.csv": "numeric features before normalisation (SI when converted)", "features_mask.csv": "1 = value present", "load_dataset.py": "loader example" },
    };
    const files = {
      "nodes.csv": csv(["idx", "graph_id", "global_id", "step_id", "ifc_class", "kind", "label", "class_idx", "kind_idx", "storey_idx", "discipline_idx"], nodeRows),
      "edges.csv": csv(["src", "dst", "type_idx", "type", "origin", "rule", "ifc_rel_step_id"], edgeRows),
      "features.csv": csv(["idx", ...fcols], featRows),
      "features_raw.csv": csv(["idx", ...fcols], rawRows),
      "features_mask.csv": csv(["idx", ...fcols], maskRows),
      "metadata.json": JSON.stringify(meta, null, 1),
      "load_dataset.py": LOADER,
    };
    return { files, meta };
  }

  const LOADER = `"""Load a BIM2KnowledgeGraph ML dataset (example; requires pandas, and torch / torch_geometric / dgl / networkx as needed)."""
import json, pandas as pd

nodes = pd.read_csv("nodes.csv")
edges = pd.read_csv("edges.csv")
X = pd.read_csv("features.csv").drop(columns=["idx"]).to_numpy(dtype="float32")
mask = pd.read_csv("features_mask.csv").drop(columns=["idx"]).to_numpy(dtype="bool")
meta = json.load(open("metadata.json", encoding="utf-8"))

def to_networkx():
    import networkx as nx
    g = nx.MultiDiGraph()
    for r in nodes.itertuples():
        g.add_node(r.idx, global_id=r.global_id, ifc_class=r.ifc_class, kind=r.kind)
    for r in edges.itertuples():
        g.add_edge(r.src, r.dst, type=r.type, origin=r.origin)
    return g

def to_pyg():
    import torch
    from torch_geometric.data import Data
    edge_index = torch.tensor(edges[["src", "dst"]].to_numpy().T, dtype=torch.long)
    return Data(x=torch.tensor(X), edge_index=edge_index,
                edge_type=torch.tensor(edges["type_idx"].to_numpy(), dtype=torch.long),
                node_class=torch.tensor(nodes["class_idx"].to_numpy(), dtype=torch.long),
                feature_mask=torch.tensor(mask))

def to_dgl():
    import dgl, torch
    g = dgl.graph((torch.tensor(edges["src"].to_numpy()), torch.tensor(edges["dst"].to_numpy())), num_nodes=len(nodes))
    g.ndata["x"] = torch.tensor(X)
    g.edata["etype"] = torch.tensor(edges["type_idx"].to_numpy())
    return g

if __name__ == "__main__":
    g = to_networkx()
    print(meta["source"]["file"], g.number_of_nodes(), "nodes", g.number_of_edges(), "edges", X.shape[1], "numeric features")
`;

  KG.ML = { build };
})((window.KG = window.KG || {}));
