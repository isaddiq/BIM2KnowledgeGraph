"""Independent validation of BIM2KnowledgeGraph exports with Python tools.

Run after `npm test` (which writes tests/out/):
    pip install rdflib pyshacl networkx
    python tests/validate_exports.py tests/out

Checks
  * every RDF file parses with rdflib and has the same number of statements as the
    N-Triples / N-Quads export of the same profile (Turtle, RDF/XML, N-Triples: triples;
    TriG, N-Quads, JSON-LD: quads)
  * pySHACL on the exported data + bim2kg-shapes.ttl gives the same per-shape result
    counts as the in-browser SHACL evaluator (shacl-js.json)
  * GraphML and GEXF load in NetworkX with the node / edge counts of the LPG JSON
  * nodes / edges CSV have the LPG JSON row counts
  * ML datasets load: edge indices within range, feature / mask tables aligned
"""
import collections
import csv
import glob
import json
import os
import sys

import networkx as nx
import pyshacl
import rdflib

OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "out")
SH = rdflib.Namespace("http://www.w3.org/ns/shacl#")
results = []


def check(name, ok, detail=""):
    results.append({"name": name, "ok": bool(ok), "detail": str(detail)})
    print(("  OK   " if ok else "  FAIL ") + name + (" - " + str(detail) if detail != "" else ""))


def count_lines(path):
    with open(path, encoding="utf-8") as f:
        return len({ln for ln in f if ln.strip() and not ln.startswith("#")})


print("RDF (rdflib %s)" % rdflib.__version__)
for nt in sorted(glob.glob(os.path.join(OUT, "*.nt"))):
    stem = nt[:-3]
    n_triples = count_lines(nt)
    n_quads = count_lines(stem + ".nq") if os.path.exists(stem + ".nq") else None
    for ext, fmt, kind in [("ttl", "turtle", "g"), ("rdf", "xml", "g"), ("nt", "nt", "g"), ("nq", "nquads", "d"), ("trig", "trig", "d"), ("jsonld", "json-ld", "d")]:
        f = "%s.%s" % (stem, ext)
        if not os.path.exists(f):
            continue
        try:
            if kind == "g":
                g = rdflib.Graph()
                g.parse(f, format=fmt)
                n, expect = len(g), n_triples
            else:
                d = rdflib.Dataset()
                d.parse(f, format=fmt)
                n, expect = sum(1 for _ in d.quads((None, None, None, None))), n_quads
            check("%s parses, %d statements" % (os.path.basename(f), n), n == expect, "" if n == expect else "expected %d" % expect)
        except Exception as e:  # noqa: BLE001
            check("%s parses" % os.path.basename(f), False, str(e)[:200])

print("\nSHACL (pySHACL %s) vs in-browser evaluator" % pyshacl.__version__)
shapes = rdflib.Graph().parse(os.path.join(OUT, "bim2kg-shapes.ttl"), format="turtle")
for js in sorted(glob.glob(os.path.join(OUT, "*.shacl-js.json"))):
    stem = js[: -len(".shacl-js.json")]
    data = rdflib.Graph().parse(stem + ".nt", format="nt")
    conforms, rg, _ = pyshacl.validate(data, shacl_graph=shapes, inference="none", allow_warnings=True)
    per = collections.Counter()
    for r in rg.subjects(rdflib.RDF.type, SH.ValidationResult):
        src = rg.value(r, SH.sourceShape)
        node_shape = src if (src, rdflib.RDF.type, SH.NodeShape) in shapes else next(shapes.subjects(SH.property, src), src)
        per[str(node_shape).split("#")[-1]] += 1
    ours = {k: v for k, v in json.load(open(js, encoding="utf-8")).items() if v}
    theirs = dict(per)
    check("%s: pySHACL results equal in-browser results" % os.path.basename(stem), ours == theirs, "pySHACL %s / browser %s" % (theirs, ours))

print("\nProperty-graph files (NetworkX %s)" % nx.__version__)
for js in sorted(glob.glob(os.path.join(OUT, "*.lpg.json"))):
    stem = js[: -len(".lpg.json")]
    lpg = json.load(open(js, encoding="utf-8"))
    nn, ne = len(lpg["nodes"]), len(lpg["edges"])
    g = nx.read_graphml(stem + ".graphml")
    check("%s.graphml loads in NetworkX" % os.path.basename(stem), g.number_of_nodes() == nn and g.number_of_edges() == ne, "%d nodes, %d edges" % (g.number_of_nodes(), g.number_of_edges()))
    g2 = nx.read_gexf(stem + ".gexf")
    check("%s.gexf loads in NetworkX" % os.path.basename(stem), g2.number_of_nodes() == nn and g2.number_of_edges() == ne, "%d nodes, %d edges" % (g2.number_of_nodes(), g2.number_of_edges()))
    with open(stem + ".nodes.csv", encoding="utf-8", newline="") as f:
        rows_n = list(csv.DictReader(f))
    with open(stem + ".edges.csv", encoding="utf-8", newline="") as f:
        rows_e = list(csv.DictReader(f))
    ids = {r["id"] for r in rows_n}
    check("%s CSV row counts and references" % os.path.basename(stem), len(rows_n) == nn and len(rows_e) == ne and all(r["source"] in ids and r["target"] in ids for r in rows_e), "%d / %d" % (len(rows_n), len(rows_e)))
    # GlobalIds survive the round trip
    gids = {d.get("globalId") for _, d in g.nodes(data=True) if d.get("globalId")}
    check("%s GlobalIds preserved in GraphML" % os.path.basename(stem), gids == {n["properties"].get("globalId") for n in lpg["nodes"] if n["properties"].get("globalId")}, "%d GlobalIds" % len(gids))

print("\nML datasets")
for d in sorted(glob.glob(os.path.join(OUT, "*.ml"))):
    meta = json.load(open(os.path.join(d, "metadata.json"), encoding="utf-8"))
    with open(os.path.join(d, "nodes.csv"), encoding="utf-8", newline="") as f:
        nodes = list(csv.DictReader(f))
    with open(os.path.join(d, "edges.csv"), encoding="utf-8", newline="") as f:
        edges = list(csv.DictReader(f))
    with open(os.path.join(d, "features.csv"), encoding="utf-8", newline="") as f:
        feats = list(csv.reader(f))
    with open(os.path.join(d, "features_mask.csv"), encoding="utf-8", newline="") as f:
        mask = list(csv.reader(f))
    n = len(nodes)
    ok = all(0 <= int(e["src"]) < n and 0 <= int(e["dst"]) < n for e in edges) and len(feats) == len(mask) == n + 1 and len(feats[0]) == len(meta["numericFeatures"]) + 1
    g = nx.MultiDiGraph()
    g.add_nodes_from(range(n))
    g.add_edges_from((int(e["src"]), int(e["dst"])) for e in edges)
    check("%s loads (indices, features, masks)" % os.path.basename(d), ok and g.number_of_edges() == meta["graph"]["edges"], "%d nodes, %d edges, %d features" % (n, len(edges), len(meta["numericFeatures"])))

failed = [r for r in results if not r["ok"]]
json.dump({"passed": len(results) - len(failed), "failed": len(failed), "results": results}, open(os.path.join(OUT, "python-results.json"), "w", encoding="utf-8"), indent=1)
print("\n%d passed, %d failed" % (len(results) - len(failed), len(failed)))
sys.exit(1 if failed else 0)
