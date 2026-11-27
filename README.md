<div align="center">

<img src="assets/img/logo.svg" alt="BIM2KnowledgeGraph" width="460" />

**From IFC model to semantic knowledge graph, entirely in your browser.**

[Open the app](https://isaddiq.github.io/BIM2KnowledgeGraph/) · [Try the demo tower](https://isaddiq.github.io/BIM2KnowledgeGraph/?sample=tower) · [MIT License](LICENSE)

</div>

---

BIM2KnowledgeGraph reads an IFC model (IFC2x3, IFC4 or IFC4x3, as `.ifc` or `.ifczip`). It turns every objectified relationship into a typed edge aligned to **ifcOWL**, **BOT** and **Brick**, and infers what the model only implies. The app gives you lenses, network analytics and information-quality checks to study the result, and exports to RDF, Neo4j or GraphML. Files are parsed locally and never uploaded.

> Using Revit or ArchiCAD? Export an IFC file from the authoring tool and open it here. The bundled *Office blocks* sample is an unmodified Revit 2021 IFC2x3 export.

## What it does

| Capability | Details |
| --- | --- |
| **Parsing** | Streaming ISO 10303-21 indexer with lazy argument decoding. Geometry is never materialised; about 90 MB / 1.5 M instances index in roughly a second. Handles multi-line entities, `''` escapes and `\X2\` / `\X4\` unicode. |
| **Semantic model** | Every objectified `IfcRel*` becomes a typed edge with provenance. Property and quantity sets are resolved with project units. Also covered: materials (layer, constituent and profile sets), classification references, documents, ports, zones, systems, tasks and **presentation layers** (`IfcPresentationLayerAssignment`, including type-mapped geometry). |
| **Inference** | Hosting (`wall hosts door` via voids ∘ fills), MEP flow (`feeds` from port connectivity and flow direction), space adjacency and door / stair access (from space boundaries), storey location, type-inherited properties and materials, discipline classification. Every inferred edge records the rule that produced it. |
| **Ontology alignment** | Classes and relations mapped to ifcOWL, BOT (Site / Building / Storey / Space / Element, hasStorey, containsElement, hostsElement, adjacentZone) and Brick (equipment, `feeds`, `isPartOf`); properties as LBD PROPS. |
| **Lenses** | Knowledge graph · Spatial hierarchy · Breakdown tree (any attribute or property, e.g. Storey → Layer) · MEP systems & flow · Physical topology · Space adjacency (with space-syntax integration) · Types & classification · Materials · Information structure · Schema meta-graph. |
| **Analytics** | Degree, PageRank, betweenness, harmonic closeness, clustering, components, Louvain communities and modularity, diameter, degree distribution, shortest paths, neighbourhood expansion. |
| **Model health** | 20 checks: duplicate / malformed GlobalIds, uncontained elements, missing types, materials, `Pset_*Common`, classification, IsExternal / FireRating, unconnected ports, flow elements without systems, spaces without boundaries or floor area. |
| **Exploration** | Global search, property query builder (wildcard `*.Property`, numeric operators, presets), property catalogue with coverage statistics, colour by any property, property values as nodes. |
| **Export** | RDF Turtle (ifcOWL + BOT + Brick + PROPS), Neo4j Cypher, GraphML (Gephi / yEd / Cytoscape / NetworkX), JSON, node and edge CSV with metrics, SVG, PNG, health and mapping reports. |

### Shareable views

Sample models open straight into a lens through the URL. The address bar keeps the current lens, so a view can be bookmarked or shared:

```text
?sample=tower&lens=systems     MEP systems & flow on the Seoul Exchange Tower
?sample=office&lens=spaces     space adjacency / space syntax on the BEM demo office
?sample=large&lens=breakdown   breakdown tree on the Revit export
```

Samples: `ifc` (Riverside Community Hub), `tower`, `office`, `large`. Lenses: `kg`, `spatial`, `breakdown`, `systems`, `connectivity`, `spaces`, `types`, `materials`, `properties`, `schema`.

## Sample models

| File | Schema | Notes |
| --- | --- | --- |
| [`SeoulExchangeTower.ifc`](samples/SeoulExchangeTower.ifc) | IFC4 | Fictional multidisciplinary office tower from BIM2BEM: 104 spaces with boundaries, 17 distribution systems, 7,352 connected ports. MIT. |
| [`sample-building.ifc`](samples/sample-building.ifc) | IFC4 | Geometry-free semantic model with types, materials, Uniclass references, ports and systems, plus deliberate data-quality issues for the health audit. |
| [`LargeBuilding.ifc`](samples/LargeBuilding.ifc) | IFC2x3 | Revit 2021 export with presentation layers. [BIM Whale samples](https://github.com/andrewisen/bim-whale-ifc-samples) by André Wisén, MIT ([licence](samples/LICENSE-LargeBuilding.txt)). |
| [`BEMDemoOffice-SB.ifc`](samples/BEMDemoOffice-SB.ifc) | IFC4 | Two-storey office from BIM2BEM with second-level space boundaries. MIT. |

## Project layout

```text
index.html                 the app: start page + knowledge-graph workbench
assets/
  css/studio.css           design tokens and components (shared language with BIM2BEM)
  js/start.js              start page: live preview graph, lens cards, citation
  js/studio/
    step-parser.js         ISO 10303-21 indexer and lazy argument decoder
    schema.js              IFC class tree, attribute names, predicates, ontology mapping
    model.js               knowledge-graph model, presentation layers, inference rules
    views.js               the ten lenses
    analytics.js           network metrics, communities, space syntax
    health.js              information-quality checks
    exporters.js           RDF Turtle, Cypher, GraphML, JSON, CSV
    renderer.js            2D / 3D force-graph rendering, SVG / PNG export
    app.js                 UI controller
  img/                     logo and icons
samples/                   example IFC models
```

There is no build step. Serve the folder over HTTP (for example `python -m http.server`) and open `http://localhost:8000/`. Opening `index.html` from disk works for your own files, but the samples need HTTP.

## Citation

```bibtex
@software{rehman_BIM2KnowledgeGraph_2026,
  author       = {Saddiq Ur Rehman},
  title        = {BIM2KnowledgeGraph: IFC to semantic knowledge graphs},
  year         = {2026},
  publisher    = {GitHub},
  howpublished = {\url{https://github.com/isaddiq/BIM2KnowledgeGraph}},
}
```

## Contact

**Saddiq Ur Rehman** · PhD in Architecture, Kyung Hee University · <saddiqurrehman@khu.ac.kr> · [isaddiq.github.io](https://isaddiq.github.io)

Related: [BIM2BEM](https://isaddiq.github.io/BIM2BEM/), IFC to EnergyPlus building energy models in the browser.
