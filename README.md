<div align="center">

<img src="assets/img/logo.svg" alt="BIM2KnowledgeGraph" width="460" />

**From IFC model to a traceable knowledge graph, entirely in your browser.**

[Open the app](https://isaddiq.github.io/BIM2KG/) · [Try the demo tower](https://isaddiq.github.io/BIM2KG/?sample=tower) · [Feature matrix](docs/FEATURES.md) · [Mapping](docs/MAPPING.md) · [MIT License](LICENSE)

</div>

---

BIM2KnowledgeGraph (BIM2KG) reads an IFC model (IFC2x3, IFC4 or IFC4x3, as `.ifc` or `.ifczip`) and builds a knowledge graph you can trace back to the file. Every node keeps its GlobalId and STEP id. Every relationship names the IFC relationship it came from. Everything the tool derives (hosting, flow, space adjacency, access, geometric contact, robot accessibility) records its rule, parameters and verification state, separately from what the file states. You can query the graph with SPARQL or plain-language questions, check it with SHACL and IFC quality checks, explore it next to the 3D model, and export it as RDF or as a property graph.

IFC files are processed in the browser and never uploaded. Libraries (d3, force-graph, Oxigraph, web-ifc, three.js, JSZip) are loaded from public CDNs; the 3D viewer and SPARQL engine load only when first used.

> Using Revit or ArchiCAD? Export an IFC file from the authoring tool and open it here. The bundled *Office blocks* sample is an unmodified Revit 2021 IFC2x3 export.

## What it does

| Capability | Details |
| --- | --- |
| **Parsing & identity** | Streaming ISO 10303-21 indexer with lazy argument decoding. SHA-256 fingerprint of the source bytes; GlobalId-based IRIs scoped to the file; duplicate GlobalIds detected and kept apart. |
| **Semantic model** | Every objectified `IfcRel*` becomes a typed edge with its IFC relationship class, STEP id and GlobalId. Property and quantity sets with unit type, SI scale and QUDT unit; occurrences inherit type properties per property. Materials (layers, constituents, profiles, material properties), classifications, documents, ports, systems, zones, tasks with schedule times, resources, presentation layers. |
| **Enrichment** | Configurable rules, each with rule id, method, parameters and verification state: hosting; MEP flow (`feeds` only when FlowDirection supports it, otherwise undirected); space adjacency from CorrespondingBoundary pairs or from boundary-surface geometry (otherwise an unverified candidate); door / stair / lift access; storey order; building containment; geometric touches / intersects / near on triangulated geometry; robot-navigation accessibility. |
| **Graph profiles** | L0 full fidelity · L1 simplified semantic · L2 spatial & topology · L2 MEP systems · L3 material & component · L3 construction process · L3 digital twin · L3 robot navigation. Each profile lists what it omits. |
| **Ontologies** | BOT (default), ifcOWL class alignment (IFC2X3_TC1 / IFC4_ADD2_TC1), LBD PROPS, QUDT, PROV-O, and optionally BEO, Brick 1.4 + RealEstateCore, OPM, SOSA/SSN, GeoSPARQL, OMG/FOG, SAREF4BLDG. Mappings are domain-checked and verified against the published ontologies ([details](docs/MAPPING.md)). |
| **Studio** | Workspaces: **Explore** (lenses, filters, inspector, node table, property catalogue) · **Query** (SPARQL editor with templates, plain-language questions, property filter) · **Analyse** (network analytics, enrichment rules) · **Quality** (validation dashboard, model health) · **Export** (profiles, ontologies, formats, package) · **Tools** (version comparison, operational data, ML dataset, material passport, benchmark). |
| **3D** | Synchronised IFC viewer (web-ifc + three.js): selecting a node highlights its products, picking a product selects its node; materials, types, systems and zones highlight their products; isolate, hide, zoom, multi-select. |
| **Lenses** | Knowledge graph · Spatial hierarchy · Breakdown tree · Types & classification · Materials · Information structure · Schema meta-graph · Space adjacency (with space syntax) · Physical topology · MEP systems & flow · Robot navigation · Construction process. |
| **Validation** | Up to 26 IFC information-quality checks (the set depends on what the model contains), split into IFC data problems, missing optional information and converter limitations; RDF round-trip of every format; SHACL shapes (SHACL Core subset in the browser, cross-checked with pySHACL); downloadable report. |
| **Export** | RDF: Turtle, JSON-LD, TriG, N-Quads, N-Triples, RDF/XML (named graphs for extracted, derived, provenance and metadata). Property graph: GraphML, GEXF, nodes / edges CSV, JSON, Neo4j Cypher. Export package (.zip) with metadata, validation, mapping, warnings and statistics. Vocabulary and SHACL shapes. ML dataset for PyTorch Geometric / DGL / NetworkX. SVG / PNG figures. |

### Shareable views

The address bar keeps the current lens and open workspace, so a sample view can be bookmarked or shared:

```text
?sample=tower&lens=systems            MEP systems & flow on the Seoul Exchange Tower
?sample=office&lens=spaces            space adjacency on the BEM demo office
?sample=office&view=3d&select=%23110  3D model with the wall #110 selected
?sample=ifc&tab=sparql                SPARQL workspace on the Riverside sample
?sample=large&lens=breakdown          breakdown tree on the Revit export
```

Samples: `ifc` (Riverside Community Hub), `tower`, `office`, `large`. Lenses: `kg`, `spatial`, `breakdown`, `systems`, `connectivity`, `spaces`, `types`, `materials`, `properties`, `schema`, `navigation`, `process`. Tabs: `overview`, `table`, `catalog`, `mapping`, `sparql`, `query`, `analytics`, `enrich`, `validation`, `health`, `ontologies`, `advanced`.

## Sample models

| File | Schema | Notes |
| --- | --- | --- |
| [`SeoulExchangeTower.ifc`](samples/SeoulExchangeTower.ifc) | IFC4 | Fictional multidisciplinary office tower: 104 spaces with 2nd-level space boundaries (with CorrespondingBoundary), 17 distribution systems, 7,352 connected ports. MIT. |
| [`sample-building.ifc`](samples/sample-building.ifc) | IFC4 | Geometry-free semantic model with types, materials, Uniclass references, ports and systems, plus deliberate data-quality issues for the health audit. |
| [`LargeBuilding.ifc`](samples/LargeBuilding.ifc) | IFC2x3 | Revit 2021 export with presentation layers and IfcRelConnectsPathElements. [BIM Whale samples](https://github.com/andrewisen/bim-whale-ifc-samples) by André Wisén, MIT ([licence](samples/LICENSE-LargeBuilding.txt)). |
| [`BEMDemoOffice-SB.ifc`](samples/BEMDemoOffice-SB.ifc) | IFC4 | Two-storey office with second-level space boundaries. MIT. |
| [`tests/fixtures/process-mep-fixture*.ifc`](tests/fixtures) | IFC4 | Generated test fixtures: 4D schedule, task sequences, ports with undirected / conflicting / directed flow, a duplicate GlobalId, and a modified v2 for version comparison. |

## Testing

```bash
npm install                                   # test tooling only (Oxigraph, web-ifc, puppeteer-core)
npm test                                      # 225 checks: extraction vs web-ifc, enrichment, every export re-parsed, SHACL, SPARQL, comparison
pip install rdflib pyshacl networkx
python tests/validate_exports.py tests/out    # 145 independent checks with rdflib, pySHACL and NetworkX
npm run test:e2e                              # 21 checks in a real Chrome (set CHROME_PATH if needed)
node tests/benchmarks-md.mjs                  # regenerate docs/BENCHMARKS.md from the last test run
```

Results of the last run, the audit of the original code and the status of every feature are in [docs/FEATURES.md](docs/FEATURES.md); measured timings in [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

## Limitations

* **ifcOWL** is class alignment (rdf:type), not a full ifcOWL / IFCtoRDF conversion. No ifcOWL ontology exists for IFC4x3.
* **SHACL** in the browser supports a documented SHACL Core subset (no subclass reasoning).
* **Plain-language questions** are rule-based and answer a fixed set of question types; no external AI service is used.
* **Cypher** exports are checked structurally but were not executed against Neo4j in the test environment. There is no in-browser Cypher engine; use SPARQL in the app.
* **Geometry**: adjacency uses space-boundary surfaces; contact inference needs the 3D viewer's triangulation. Models without boundary geometry get unverified adjacency candidates only.
* **Not implemented**: multi-model federation in one workspace, Web Worker parsing (the parser yields to the UI instead).
* Large models: the full-fidelity RDF of a 3.5 MB IFC file is about 660k quads; use a lower profile or the visible-subgraph scope for very large models.

## Project layout

```text
index.html                 start page + studio
assets/css/studio.css      design tokens and components
assets/js/start.js         start page
assets/js/studio/
  step-parser.js           ISO 10303-21 indexer and lazy argument decoder
  schema.js                IFC class tree, attribute names, relationship table
  vocab.js                 ontology profiles, verified namespaces, class / predicate mappings, SHA-256
  ifcowl-classes.js        ifcOWL class lists (generated from buildingSMART ifcOWL files)
  model.js                 semantic model, units, materials, tasks, conversion report
  geometry.js              placements and space-boundary surfaces from STEP
  enrich.js                enrichment rules with provenance
  contacts.js              geometric contact inference on triangles
  profiles.js              graph profiles and robot-navigation assessment
  rdf.js                   RDF dataset and serialisers (Turtle, TriG, NT, NQ, JSON-LD, RDF/XML)
  shapes.js                SHACL shapes and in-browser evaluator
  sparql.js / nlq.js       Oxigraph SPARQL, templates, plain-language questions
  exporters.js             property-graph exports (GraphML, GEXF, CSV, JSON, Cypher), view exports
  compare.js / mlexport.js version comparison, ML datasets
  analytics.js / health.js network metrics, information-quality checks
  views.js / renderer.js   lenses and graph rendering
  viewer3d.js              web-ifc + three.js viewer
  panels.js / app.js       studio workspaces and UI controller
ontology/                  b2kg vocabulary and SHACL shapes (served at /ontology)
docs/                      FEATURES.md, MAPPING.md, BENCHMARKS.md
samples/                   example IFC models
tests/                     Node, Python and browser test suites, fixtures, original-converter baseline
```

There is no build step. Serve the folder over HTTP (for example `python -m http.server`) and open `http://localhost:8000/`. Opening `index.html` from disk works for your own files, but the samples need HTTP. A modern browser with WebAssembly and ES modules is required.

## Citation

```bibtex
@software{rehman_BIM2KG_2026,
  author       = {Saddiq Ur Rehman},
  title        = {BIM2KnowledgeGraph (BIM2KG): IFC to traceable knowledge graphs},
  year         = {2026},
  version      = {2.0.0},
  publisher    = {GitHub},
  howpublished = {\url{https://github.com/isaddiq/BIM2KG}},
}
```

## Contact

**Saddiq Ur Rehman** · PhD in Architecture, Kyung Hee University · <saddiqurrehman@khu.ac.kr> · [isaddiq.github.io](https://isaddiq.github.io)
