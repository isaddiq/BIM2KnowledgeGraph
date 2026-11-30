<div align="center">

<img src="assets/img/logo.svg" alt="BIM2KnowledgeGraph" width="460" />

**From IFC model to a traceable knowledge graph, entirely in your browser.**

[Open the app](https://isaddiq.github.io/BIM2KnowledgeGraph/) · [Try the demo tower](https://isaddiq.github.io/BIM2KnowledgeGraph/?sample=tower) · [Ontology & shapes](https://isaddiq.github.io/BIM2KnowledgeGraph/ontology/) · [MIT License](LICENSE)

</div>

---

BIM2KnowledgeGraph (BIM2KG) reads an IFC model (IFC2x3, IFC4 or IFC4x3, as `.ifc` or `.ifczip`) and builds a knowledge graph you can trace back to the file. Every node keeps its GlobalId and STEP id. Every relationship names the IFC relationship it came from. Everything the tool derives (hosting, flow, space adjacency, access, geometric contact, robot accessibility) records its rule, parameters and verification state, separately from what the file states. You can query the graph with SPARQL or plain-language questions, check it with SHACL and IFC quality checks, explore it next to the 3D model, and export it as RDF or as a property graph.

IFC files are processed in the browser and never uploaded. Libraries (d3, force-graph, Oxigraph, web-ifc, three.js, JSZip) are loaded from public CDNs; the 3D viewer and SPARQL engine load only when first used.

> Using Revit or ArchiCAD? Export an IFC file from the authoring tool and open it here. The bundled *Office blocks* sample is an unmodified Revit 2021 IFC2x3 export.

## Screenshots

<p align="center"><img src="assets/img/screenshots/home.png" alt="Start page: open an IFC file or try a sample; live preview of a knowledge graph" width="900" /></p>
<p align="center"><sub>Start page. Open an <code>.ifc</code> / <code>.ifczip</code> file or one of the samples; nothing is uploaded.</sub></p>

<p align="center"><img src="assets/img/screenshots/graph-3d.png" alt="Spatial hierarchy of the Seoul Exchange Tower next to its 3D model" width="900" /></p>
<p align="center"><sub>Knowledge graph next to the IFC model (Seoul Exchange Tower, 5,580 products). Selecting a node highlights its products in 3D and picking a product selects its node; view buttons, X-ray, storey filter and section slider are on the 3D panel.</sub></p>

<table>
<tr>
<td width="50%"><img src="assets/img/screenshots/graph.png" alt="Spatial hierarchy lens of the sample building" /></td>
<td width="50%"><img src="assets/img/screenshots/graph-inspector.png" alt="A space selected, with its identity, location and ontology alignment in the inspector" /></td>
</tr>
<tr>
<td><sub>Spatial hierarchy lens: project → site → building → storeys → spaces → elements.</sub></td>
<td><sub>Selecting a node opens the inspector: GlobalId, STEP id, spatial location, IFC inheritance and ontology terms.</sub></td>
</tr>
</table>

<p align="center"><img src="assets/img/screenshots/query.png" alt="A plain-language question translated to SPARQL and answered" width="900" /></p>
<p align="center"><sub>Query workspace: “How many external walls are on the ground floor?” is shown with its interpretation and the SPARQL that was run on the graph in the browser.</sub></p>


## What it does

| Capability | Details |
| --- | --- |
| **Parsing & identity** | Streaming ISO 10303-21 indexer with lazy argument decoding. SHA-256 fingerprint of the source bytes; GlobalId-based IRIs scoped to the file; duplicate GlobalIds detected and kept apart. |
| **Semantic model** | Every objectified `IfcRel*` becomes a typed edge with its IFC relationship class, STEP id and GlobalId. Property and quantity sets with unit type, SI scale and QUDT unit; occurrences inherit type properties per property. Materials (layers, constituents, profiles, material properties), classifications, documents, ports, systems, zones, tasks with schedule times, resources, presentation layers. |
| **Enrichment** | Configurable rules, each with rule id, method, parameters and verification state: hosting; MEP flow (`feeds` only when FlowDirection supports it, otherwise undirected); space adjacency from CorrespondingBoundary pairs or from boundary-surface geometry (otherwise an unverified candidate); door / stair / lift access; storey order; building containment; geometric touches / intersects / near on triangulated geometry; robot-navigation accessibility. |
| **Graph profiles** | L0 full fidelity · L1 simplified semantic · L2 spatial & topology · L2 MEP systems · L3 material & component · L3 construction process · L3 digital twin · L3 robot navigation. Each profile lists what it omits. |
| **Ontologies** | BOT (default), ifcOWL class alignment (IFC2X3_TC1 / IFC4_ADD2_TC1) plus a full ifcOWL export (every STEP instance and attribute, IFCtoRDF conventions), LBD PROPS, QUDT, PROV-O, and optionally BEO, Brick 1.4 + RealEstateCore, OPM, SOSA/SSN, GeoSPARQL, OMG/FOG, SAREF4BLDG. Mappings are domain-checked and verified against the published ontologies. |
| **Studio** | Workspaces: **Explore** (lenses, filters, inspector, node table, property catalogue) · **Query** (SPARQL editor with templates, plain-language questions, property filter) · **Analyse** (network analytics, enrichment rules) · **Quality** (validation dashboard, model health) · **Export** (profiles, ontologies, formats, package) · **Tools** (version comparison, operational data, ML dataset, material passport, benchmark). |
| **3D** | Synchronised IFC viewer (web-ifc + three.js): selecting a node highlights its products, picking a product selects its node; materials, types, systems and zones highlight their products. Batched rendering (a 5,580-product tower draws in 3 calls), smooth damped orbit with zoom to cursor, double-click to orbit around a point, view buttons (home, top, front, sides), X-ray, storey filter, section slider, hover names, keyboard shortcuts (F fit, H home, Esc clear). |
| **Lenses** | Knowledge graph · Spatial hierarchy · Breakdown tree · Types & classification · Materials · Information structure · Schema meta-graph · Space adjacency (with space syntax) · Physical topology · MEP systems & flow · Robot navigation · Construction process. |
| **Validation** | Up to 26 IFC information-quality checks (the set depends on what the model contains), split into IFC data problems, missing optional information and converter limitations; RDF round-trip of every format; SHACL Core engine in the browser (passes all 98 tests of the W3C SHACL Core test suite, results cross-checked with pySHACL); load your own SHACL shapes (.ttl); downloadable report. |
| **Information exchange (IDS)** | Load the exchange a project contracted, as a buildingSMART IDS 1.0 file, and check the model against it in the browser: entity, attribute, property, classification, material and part-of requirements, value restrictions, conversion to SI units and the IDS comparison tolerance (passes all 334 official buildingSMART IDS test cases). The graph is then sorted into what the exchange asks for and the file has, what it asks for and the file lacks, and what the file contains outside the exchange. The exchange graph (the objects in the exchange with only the properties it requires) exports as RDF or a property graph, with the IDS file and its SHA-256 in the provenance. Report as CSV or JSON. |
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
| [`sample-building-handover.ids`](samples/sample-building-handover.ids) | IDS 1.0 | Example exchange for `sample-building.ifc` (walls, doors, spaces); written for this app, not a published standard. Two doors deliberately lack a fire rating. |

## Verification

The converter is tested outside this repository (the test suites are not part of the published site). Last run 30 November 2026, except the Python suite (28 November 2026):

| Suite | Checks | What it verifies |
| --- | ---: | --- |
| Node (Oxigraph, web-ifc) | 272 | extraction against the independent web-ifc parser on 5 models, enrichment rules, every RDF and property-graph export re-parsed, full ifcOWL conversion, SHACL, SPARQL, plain-language answers against counts computed from the model, version comparison, IDS results against counts computed from the model and the exchange-graph export |
| Python (rdflib, pySHACL, NetworkX) | 159 | exports parse in rdflib, pySHACL gives the same per-shape results as the browser (also on a deliberately damaged graph), ifcOWL output uses only classes and properties of the official ifcOWL files with valid domains and ranges, GraphML / GEXF load in NetworkX, ML datasets |
| Browser (Chrome) | 45 | every workspace, SPARQL and questions, validation, custom SHACL shapes, IDS check and exchange-graph export, export package, 3D picking, views, X-ray, storey filter and section, graph ⇄ 3D selection |
| W3C SHACL Core test suite | 98 / 98 | the in-browser SHACL engine |
| buildingSMART IDS test cases | 334 / 334 | the in-browser IDS checker on the official IDS 1.0 implementer test cases (the 27 deliberately invalid IDS files are never reported as passing; 17 of them are reported as invalid) |

## Limitations

* **ifcOWL**: the main graph uses ifcOWL for class alignment; the complete ifcOWL graph is a separate export (IFC2X3 and IFC4 only; no ifcOWL ontology exists for IFC4x3).
* **SHACL**: SHACL Core only; SHACL-SPARQL constraints and SHACL-AF rules are not supported.
* **Plain-language questions**: the local translator combines element class, location, material, system, property conditions (with unit conversion), missing data, counts / sums / averages, ranking and grouping, and declines anything it cannot fully interpret. Lists and counts with conditions are review results: every candidate is a match, a non-match, or not evaluated when its data is missing or cannot be compared, so missing data is never counted as a failure. Other questions can go to the optional AI translator with your own API key: Claude (Anthropic), OpenAI, Google Gemini or any OpenAI-compatible endpoint (OpenRouter, Azure OpenAI, Mistral, Groq, DeepSeek, Ollama, LM Studio …), with any model name the endpoint accepts. Only the question and a schema summary are sent, never the IFC file. Check the SPARQL it writes.
* **Cypher** exports are checked structurally but were not executed against Neo4j in the test environment. There is no in-browser Cypher engine; use SPARQL in the app.
* **Geometry**: adjacency uses space-boundary surfaces; contact inference needs the 3D viewer's triangulation. Models without boundary geometry get unverified adjacency candidates only.
* **IDS**: an IDS states requirements; it does not close a model view, so "outside the exchange" means "not asked for by any specification", not "not allowed". Conformance to a model view definition (MVD) is not checked. A simple value checked against a bounded property must equal one of its stated values (lower bound, upper bound or set point), as in the official test cases. A specification without an entity facet is applied to object, type and material instances.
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
  ifcowl.js                full ifcOWL conversion (ifcowl-schema-*.js: generated attribute tables)
  shacl.js / shapes.js     SHACL Core engine; built-in shapes
  sparql.js / nlq.js       Oxigraph SPARQL, templates, plain-language questions (+ optional AI translator: Claude, OpenAI, Gemini, any OpenAI-compatible API)
  exporters.js             property-graph exports (GraphML, GEXF, CSV, JSON, Cypher), view exports
  compare.js / mlexport.js version comparison, ML datasets
  exchange.js              contracted exchange: IDS 1.0 checker and exchange scope (ids-schema.js: generated IFC schema tables)
  analytics.js / health.js network metrics, information-quality checks
  views.js / renderer.js   lenses and graph rendering
  viewer3d.js              web-ifc + three.js viewer
  panels.js / app.js       studio workspaces and UI controller
assets/img/screenshots/    README screenshots
ontology/                  b2kg vocabulary and SHACL shapes (served at /ontology)
samples/                   example IFC models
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
  howpublished = {\url{https://github.com/isaddiq/BIM2KnowledgeGraph}},
}
```

## Contact

**Saddiq Ur Rehman** · PhD in Architecture, Kyung Hee University · <saddiqurrehman@khu.ac.kr> · [isaddiq.github.io](https://isaddiq.github.io)
