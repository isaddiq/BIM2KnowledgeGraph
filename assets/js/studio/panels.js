/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * panels.js — drawer tabs added in 2.0: Ontologies & export, SPARQL (with
 * natural-language questions), Validation, Enrichment and Advanced (version
 * comparison, operational data, ML dataset, material passport, benchmarks),
 * plus the profile-aware graph exports and the export package.
 */
(function (KG) {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const App = () => KG.App;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const fmt = (v, d = 3) => (typeof v === "number" ? (Number.isInteger(v) ? v.toLocaleString() : (+v.toFixed(d)).toLocaleString()) : v ?? "");
  const pct = (v) => (v == null ? "–" : (v * 100).toFixed(v < 0.1 && v > 0 ? 1 : 0) + "%");
  const slug = () => KG.Export.slug(P.model?.meta.fileName || "model");

  // AI translator settings: provider, endpoint and model (per provider) stay on this device; API keys only when "remember" is ticked
  function loadAI() {
    const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
    let saved = {};
    try { saved = JSON.parse(get("bim2kg-ai-settings") || "{}") || {}; } catch (e) {}
    const legacy = get("bim2kg-anthropic-key") || "";
    const cfg = {};
    for (const id of Object.keys(KG.NLQ.ai.providers)) cfg[id] = { endpoint: saved.cfg?.[id]?.endpoint || "", model: saved.cfg?.[id]?.model || "", key: get("bim2kg-ai-key-" + id) || (id === "anthropic" ? legacy : "") };
    return { enabled: false, provider: KG.NLQ.ai.providers[saved.provider] ? saved.provider : "anthropic", remember: !!saved.remember || !!legacy, cfg, models: {}, status: null, busy: false };
  }
  function saveAI(ai) {
    try {
      localStorage.setItem("bim2kg-ai-settings", JSON.stringify({ provider: ai.provider, remember: ai.remember, cfg: Object.fromEntries(Object.entries(ai.cfg).map(([k, c]) => [k, { endpoint: c.endpoint, model: c.model }])) }));
      for (const [k, c] of Object.entries(ai.cfg)) {
        if (ai.remember && c.key) localStorage.setItem("bim2kg-ai-key-" + k, c.key);
        else localStorage.removeItem("bim2kg-ai-key-" + k);
      }
      localStorage.removeItem("bim2kg-anthropic-key");
    } catch (e) {}
  }
  /** Settings of the selected provider, as passed to KG.NLQ.ai.translate / listModels. */
  const aiCfg = (ai) => Object.assign({ provider: ai.provider }, ai.cfg[ai.provider]);

  const P = {
    model: null,
    viewer: null,
    exp: { profile: "semantic", ontologies: new Set(KG.Vocab.ONTOLOGIES.filter((o) => o.default).map((o) => o.id)), includeDerived: true, includeCandidates: true, namedGraphs: true, statementProvenance: true, base: "" },
    sparql: { session: null, profile: "full", query: "", result: null, statusFilter: null, busy: false, nl: "", nlResult: null, ai: loadAI() },
    coverage: null,
    validation: null,
    customShapes: null, // { name, text, bytes, result, error }
    exchange: null, // contracted exchange (IDS): { name, bytes, text, sha256, doc, result, scope, error }
    compare: null,
    compareModel: null,
    compareDirection: "current-is-old",
    timeseries: [],
    tsInfo: null,
    contacts: null,
    adjEval: null,
    route: null,
    bench: null,
    includeIFC: false,
    ml: { profile: "semantic", minCoverage: 0.05 },
    contactOpts: { contactMm: 2, nearMm: 0, scope: "building" },
  };

  // ── lifecycle ──
  function onModel(m) {
    P.model = m;
    P.sparql.session = null;
    P.sparql.result = null;
    P.sparql.nlResult = null;
    P.sparql.query = m ? KG.Sparql.templates(m)[0].query : "";
    P.coverage = null;
    P.validation = null;
    P.compare = null;
    P.compareModel = null;
    P.contacts = null;
    P.adjEval = null;
    P.route = null;
    P.bench = null;
    P.timeseries = [];
    P.tsInfo = null;
    if (m && m.nodes.size > 20000) P.exp.profile = "semantic";
    if (P.exchange) runExchange(); // a loaded IDS is checked again against the new model
  }
  function onViewer(v) {
    P.viewer = v;
    if (App().state.drawerTab === "enrich") App().renderDrawer();
  }
  const exportOptions = () => ({ ...P.exp, ontologies: [...P.exp.ontologies] });
  function setExportOption(k, v) {
    P.exp[k] = v;
    P.coverage = null;
    P.validation = null;
  }
  function setRobot(r) {
    P.robot = { ...r };
  }
  const datasetOpts = (ids) => ({ ...P.exp, ontologies: [...P.exp.ontologies], base: P.exp.base || undefined, ids: ids || null, robot: App().state.settings.robot, extra: { timeseries: P.timeseries } });
  const invalidate = () => { P.sparql.session = null; P.coverage = null; P.validation = null; };

  // ── shared bits ──
  const card = (title, inner, extra = "") => `<div class="card"${extra}><h4>${title}</h4>${inner}</div>`;
  const kpis = (rows) => `<div class="kpis">${rows.map(([b, s, e]) => `<div class="kpi"><b>${b}</b><span>${esc(s)}</span>${e ? `<em>${esc(e)}</em>` : ""}</div>`).join("")}</div>`;
  const table = (cols, rows, opts = {}) => `<div class="table-wrap"${opts.max ? ` style="max-height:${opts.max}px"` : ""}><table class="data"><thead><tr>${cols.map((c) => `<th${c.num ? ' style="text-align:right"' : ""}>${esc(c.label)}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
  async function loadJSZip() {
    if (window.JSZip) return;
    await new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js";
      s.onload = res;
      s.onerror = () => rej(new Error("Could not load JSZip"));
      document.head.appendChild(s);
    });
  }
  const pickFile = (accept) => new Promise((res) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = accept;
    i.onchange = () => res(i.files[0] || null);
    i.click();
  });
  const busy = (msg) => App().toast(msg, 60000);

  function render(tab, el) {
    if (!P.model) return;
    switch (tab) {
      case "ontologies": el.innerHTML = tabOntologies(); break;
      case "sparql": el.innerHTML = tabSparql(); paintEditor(); break;
      case "validation": el.innerHTML = tabValidation(); break;
      case "enrich": el.innerHTML = tabEnrich(); break;
      case "advanced": el.innerHTML = tabAdvanced(); break;
    }
  }

  // ═════════════════════════ Ontologies & export ═════════════════════════
  function coverage() {
    if (P.coverage) return P.coverage;
    const m = P.model;
    const t0 = performance.now();
    const ds = KG.RDF.buildDataset(m, { ...datasetOpts(), statementProvenance: false });
    const V = KG.Vocab;
    const byClass = new Map();
    for (const id of ds.selection.nodes) {
      const n = m.nodes.get(id);
      if (!["Element", "Spatial", "System", "Zone", "Opening", "Port", "Type"].includes(n.kind)) continue;
      let r = byClass.get(n.cls);
      if (!r) byClass.set(n.cls, (r = { cls: n.cls, kind: n.kind, count: 0, sample: n }));
      r.count++;
    }
    const owl = V.ifcowlFor(m.meta.schema);
    const owlSet = owl ? KG.IfcOwlClasses[owl.classes] : null;
    const rows = [...byClass.values()].sort((a, b) => b.count - a.count).map((r) => ({ ...r, ifcowl: owlSet ? (owlSet.has(r.cls) ? "ifc:" + r.cls : "") : "n/a", bot: V.botClass(r.sample) || "", beo: V.beoClass(r.sample) || "", brick: V.brickClass(r.sample) || "", s4bldg: V.s4bldgClass(r.sample) || "" }));
    P.coverage = { rows, mapping: ds.mapping, warnings: ds.warnings, stats: ds.stats, ms: performance.now() - t0, owl };
    return P.coverage;
  }
  function tabOntologies() {
    const m = P.model;
    const E = P.exp;
    const prof = KG.Profiles.PROFILES;
    const cards = prof.map((p) => `<label class="pcard${E.profile === p.id ? " on" : ""}"><input type="radio" name="expProfileR" value="${p.id}" ${E.profile === p.id ? "checked" : ""} data-exp-opt="profile"/><b>${esc(p.title)}</b><span>${esc(p.desc)}</span><details><summary>Omitted (${p.omitted.length})</summary><ul>${p.omitted.map((o) => `<li>${esc(o)}</li>`).join("")}</ul></details></label>`).join("");
    const onts = KG.Vocab.ONTOLOGIES.map((o) => `<label class="ocard"><input type="checkbox" data-onto="${o.id}" ${E.ontologies.has(o.id) || o.id === "prov" ? "checked" : ""} ${o.id === "prov" ? "disabled" : ""}/><div><b>${esc(o.name)}</b> <span class="muted">${esc(o.title)}</span><div class="muted small">${esc(o.desc)}</div><div class="mono small">${esc(o.ns)}</div></div></label>`).join("");
    const cv = coverage();
    const cov = (key) => {
      const elig = cv.rows.filter((r) => ["Element", "Spatial", "Zone", "System"].includes(r.kind)).reduce((s, r) => s + r.count, 0) || 1;
      const mapped = cv.rows.filter((r) => ["Element", "Spatial", "Zone", "System"].includes(r.kind) && r[key] && r[key] !== "n/a").reduce((s, r) => s + r.count, 0);
      return mapped / elig;
    };
    const classRows = cv.rows.slice(0, 200).map((r) => `<tr class="click" data-act="only-class" data-v="${esc(r.cls)}"><td>${esc(r.cls)}</td><td class="num">${r.count.toLocaleString()}</td><td class="mono">${esc(r.ifcowl)}</td><td class="mono">${esc(r.bot)}</td><td class="mono">${esc(r.beo)}</td><td class="mono">${esc(r.brick)}</td><td class="mono">${esc(r.s4bldg)}</td></tr>`);
    const relRows = Object.entries(KG.Schema.REL).map(([k, v]) => {
      const p = KG.Schema.PRED[v.pred];
      const used = m.meta.relationships?.[KG.Schema.canonical(k)] || 0;
      const botP = { aggregates: "bot:hasBuilding / hasStorey / hasSpace / containsZone / hasSubElement (by class)", contains: "bot:containsElement", boundedBy: "bot:adjacentElement" }[v.pred] || "";
      const brickP = { memberOf: "brick:isPartOf (equipment → system)", controlledBy: "brick:hasPoint / isPointOf (sensors)" }[v.pred] || "";
      return used ? `<tr><td>${esc(KG.Schema.canonical(k))}</td><td class="num">${used.toLocaleString()}</td><td class="mono">${esc(p?.rdf || "")}</td><td class="muted">${esc(botP)}</td><td class="muted">${esc(brickP)}</td></tr>` : "";
    }).filter(Boolean);
    const preds = Object.entries(cv.mapping.predicates).sort((a, b) => b[1] - a[1]).map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td class="num">${v.toLocaleString()}</td></tr>`);
    const warn = [...cv.warnings, ...Object.entries(cv.mapping.unmapped).map(([k, v]) => `${k}: ${v} not mapped`), ...(Object.keys(cv.mapping.ifcowlMissing).length ? [`No ifcOWL class in ${cv.owl?.label || "ifcOWL"} for: ${Object.entries(cv.mapping.ifcowlMissing).map(([k, v]) => `${k} (${v})`).join(", ")}`] : [])];
    return `<div class="toolbar"><b>Graph profile, ontologies and export</b><span class="grow"></span>
        <label class="check"><input type="checkbox" data-exp-opt="includeDerived" ${E.includeDerived ? "checked" : ""}/> Derived statements</label>
        <label class="check"><input type="checkbox" data-exp-opt="includeCandidates" ${E.includeCandidates ? "checked" : ""}/> Unverified candidates</label>
        <label class="check"><input type="checkbox" data-exp-opt="namedGraphs" ${E.namedGraphs ? "checked" : ""}/> Named graphs</label>
        <label class="check"><input type="checkbox" data-exp-opt="statementProvenance" ${E.statementProvenance ? "checked" : ""}/> Statement provenance</label></div>
      <div class="pcards">${cards}</div>
      <div class="grid-2" style="margin-top:12px">
        ${card("Ontology profiles <small>BOT is the default lightweight profile; PROV-O is always on</small>", `<div class="ocards">${onts}</div><div class="field" style="margin-top:10px"><label>Base IRI for instances</label><input type="text" data-exp-opt="base" value="${esc(E.base)}" placeholder="${esc(KG.RDF.defaultBase(m))}"/><span class="muted small">Default: urn:bim2kg:&lt;first 16 hex of the file's SHA-256&gt;/ — unique per source file. Use an HTTP base you control to publish linked data.</span></div>`)}
        ${card("Mapping coverage <small>current profile · physical and spatial objects</small>", `${kpis([[pct(cov("bot")), "BOT"], [pct(cov("ifcowl")), "ifcOWL"], [pct(cov("beo")), "BEO"], [pct(cov("brick")), "Brick / REC"], [pct(cov("s4bldg")), "SAREF4BLDG"], [cv.stats.quads.toLocaleString(), "quads", `${Math.round(cv.ms)} ms`]])}
          ${warn.length ? `<div class="warnlist">${warn.map((w) => `<div>⚠ ${esc(w)}</div>`).join("")}</div>` : `<div class="muted">No mapping warnings.</div>`}
          <div class="toolbar" style="margin-top:8px"><span class="muted">Export</span>${["ttl", "jsonld", "trig", "nq", "nt", "rdfxml"].map((f) => `<button class="btn sm" data-act="exp" data-v="rdf:${f}">${KG.RDF.FORMATS[f].label.replace(/ \(.*/, "")}</button>`).join("")}<button class="btn sm" data-act="exp" data-v="lpg:graphml">GraphML</button><button class="btn sm" data-act="exp" data-v="lpg:csv">CSV</button><button class="btn sm" data-act="exp" data-v="lpg:cypher">Cypher</button><button class="btn sm primary" data-act="exp" data-v="package">Package (.zip)</button></div>`)}
      </div>
      ${card("Full ifcOWL graph <small>IFCtoRDF conventions</small>", KG.IfcOwl.schemaKey(m.meta.schema) ? `<p class="muted small">Every STEP instance (geometry included) as an individual of its ifcOWL class, every attribute as <span class="mono">ifc:&lt;attribute&gt;_&lt;Entity&gt;</span>, simple values as typed EXPRESS value nodes, enumerations as ifcOWL individuals, LIST / ARRAY as list:hasContents / hasNext chains. Attribute order comes from web-ifc's compiled schema and is cross-checked against the ifcOWL ontology; the test suite verifies domains and ranges of the output against ${esc(KG.Vocab.ifcowlFor(m.meta.schema).label)}. Inverse attributes are not materialised (as in IFCtoRDF).</p>${P.ifcowl ? `<div class="muted small">Last conversion: ${P.ifcowl.stats.instances.toLocaleString()} instances · ${P.ifcowl.stats.attributeTriples.toLocaleString()} attribute statements · ${P.ifcowl.stats.valueNodes.toLocaleString()} value nodes · ${P.ifcowl.stats.listNodes.toLocaleString()} list nodes · ${P.ifcowl.stats.skippedValues} skipped</div>` : ""}<div class="toolbar" style="margin-top:6px"><button class="btn sm primary" data-act="exp" data-v="ifcowl:ttl">ifcOWL Turtle</button><button class="btn sm" data-act="exp" data-v="ifcowl:nt">ifcOWL N-Triples</button></div>` : `<div class="muted">No ifcOWL ontology exists for ${esc(m.meta.schema)}; full ifcOWL conversion is available for IFC2X3 and IFC4 models.</div>`, ' style="margin-top:12px"')}
      <div class="grid-2" style="margin-top:12px">
        ${card(`IFC classes → ontology classes <small>${cv.rows.length} classes in this profile; click to filter</small>`, table([{ label: "IFC class" }, { label: "n", num: true }, { label: "ifcOWL" }, { label: "BOT" }, { label: "BEO" }, { label: "Brick / REC" }, { label: "SAREF4BLDG" }], classRows, { max: 300 }))}
        ${card("IFC relationships → predicates <small>BOT / Brick predicates are added only when the endpoints satisfy their domain and range</small>", table([{ label: "IFC relationship" }, { label: "n", num: true }, { label: "b2kg predicate" }, { label: "BOT" }, { label: "Brick" }], relRows, { max: 300 }) + `<details style="margin-top:8px"><summary>Predicates emitted with this configuration (${preds.length})</summary>${table([{ label: "Predicate" }, { label: "Statements", num: true }], preds, { max: 240 })}</details>`)}
      </div>`;
  }

  // ═════════════════════════ SPARQL ═════════════════════════
  async function ensureSession() {
    const sp = P.sparql;
    if (sp.session && sp.session.profile === sp.profile) return sp.session;
    sp.busy = true;
    App().renderDrawer();
    try {
      sp.session = await KG.Sparql.createStore(P.model, { ...datasetOpts(), profile: sp.profile, ontologies: [...new Set([...P.exp.ontologies, "bot", "qudt"])] });
    } finally {
      sp.busy = false;
    }
    return sp.session;
  }
  function highlightSparql(q) {
    const h = esc(q);
    return h
      .replace(/(#[^\n]*)/g, '<span class="hl-c">$1</span>')
      .replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)/g, '<span class="hl-s">$1</span>')
      .replace(/(&lt;[^&\s]*?&gt;)/g, '<span class="hl-i">$1</span>')
      .replace(/([?$][A-Za-z_]\w*)/g, '<span class="hl-v">$1</span>')
      .replace(/\b(SELECT|DISTINCT|WHERE|FILTER|OPTIONAL|UNION|MINUS|GRAPH|PREFIX|ORDER BY|GROUP BY|HAVING|LIMIT|OFFSET|ASK|CONSTRUCT|DESCRIBE|VALUES|BIND|AS|NOT EXISTS|EXISTS|COUNT|SUM|MIN|MAX|AVG|DESC|ASC|IN|STRSTARTS|REGEX|STR|LANG|DATATYPE|isIRI|isLiteral|a)\b(?![^<]*>)/g, '<span class="hl-k">$1</span>')
      .replace(/\b([a-z][\w-]*):(?=[A-Za-z_])/g, '<span class="hl-p">$1:</span>') + "\n";
  }
  function paintEditor() {
    const ta = $("sparqlText");
    if (!ta) return;
    const pre = $("sparqlHL");
    const sync = () => {
      pre.innerHTML = highlightSparql(ta.value);
      pre.scrollTop = ta.scrollTop;
      pre.scrollLeft = ta.scrollLeft;
    };
    ta.oninput = () => { P.sparql.query = ta.value; sync(); };
    ta.onscroll = sync;
    ta.onkeydown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); runSparql(); }
      if (e.key === "Tab") { e.preventDefault(); const s = ta.selectionStart; ta.value = ta.value.slice(0, s) + "  " + ta.value.slice(ta.selectionEnd); ta.selectionStart = ta.selectionEnd = s + 2; ta.oninput(); }
    };
    const nl = $("nlInput");
    if (nl) nl.onkeydown = (e) => { if (e.key === "Enter") { P.sparql.nl = nl.value; ask(); } };
    sync();
  }
  function cellHTML(t, session) {
    if (!t) return "";
    if (t.type === "NamedNode") {
      const id = session?.back.get(t.value);
      const n = id ? P.model.nodes.get(id) : null;
      const short = t.value.startsWith(session?.base || "\0") ? t.value.slice(session.base.length) : compactIRI(t.value);
      return n ? `<button class="crumb" data-goto="${esc(id)}" title="${esc(t.value)}">${esc(n.label)}</button>` : `<span class="mono" title="${esc(t.value)}">${esc(short)}</span>`;
    }
    return esc(t.value) + (t.datatype && !/string$/.test(t.datatype) ? ` <span class="muted small">${esc(compactIRI(t.datatype))}</span>` : "");
  }
  function compactIRI(v) {
    for (const [p, ns] of Object.entries(KG.Vocab.NS)) if (v.startsWith(ns)) return p + ":" + v.slice(ns.length);
    return v;
  }
  const STATUS_GROUPS = [["match", "Match"], ["non-match", "Non-match"], ["not evaluated", "Not evaluated"]];
  const STATUS_PILL = { match: "ok", "non-match": "bad", "not evaluated": "gray" };
  function tabSparql() {
    const sp = P.sparql;
    const tpl = KG.Sparql.templates(P.model);
    const s = sp.session;
    const r = sp.result;
    let res = "";
    if (sp.busy) res = `<div class="muted" style="margin-top:10px">Building the query store (Oxigraph WebAssembly)…</div>`;
    else if (r && !r.ok) res = `<div class="errbox"><b>Query error</b><pre>${esc(r.error.message)}</pre>${r.error.hints.map((h) => `<div>• ${esc(h)}</div>`).join("")}</div>`;
    else if (r && r.kind === "ask") res = `<div class="toolbar"><b>ASK → ${r.value}</b><span class="muted">${r.ms.toFixed(1)} ms</span></div>`;
    else if (r) {
      // review results (?status column): summary of the three groups; clicking one filters the table, exports keep every row
      const review = r.vars.includes("status");
      const sf = review ? sp.statusFilter : null;
      const shown = sf ? r.rows.filter((row) => row.status?.value === sf) : r.rows;
      const cell = (row, v) => (review && v === "status" && row.status ? `<span class="pill ${STATUS_PILL[row.status.value] || "gray"}">${esc(row.status.value)}</span>` : cellHTML(row[v], s));
      const rows = shown.slice(0, 500).map((row) => `<tr>${r.vars.map((v) => `<td>${cell(row, v)}</td>`).join("")}</tr>`);
      const summary = review ? `<div class="toolbar status-summary">${STATUS_GROUPS.map(([k, label]) => `<button class="chip${sf === k ? " on" : ""}" data-act="sq-status" data-v="${k}" title="${sf === k ? "Show all rows" : `Show only “${label}” rows`}">${label} <b>${r.rows.filter((row) => row.status?.value === k).length.toLocaleString()}</b></button>`).join('<span class="muted">·</span>')}${sf ? `<span class="muted small">showing ${shown.length.toLocaleString()} of ${r.rows.length.toLocaleString()} · click again to show all</span>` : ""}</div>` : "";
      res = `<div class="toolbar" style="margin-top:10px"><b>${r.rows.length.toLocaleString()} result${r.rows.length === 1 ? "" : "s"}</b><span class="muted">${r.ms.toFixed(1)} ms${r.added ? ` · ${r.added} PREFIX lines added` : ""}${shown.length > 500 ? " · showing 500" : ""}</span><span class="grow"></span>
        <button class="btn sm" data-act="sq-graph">Show as graph</button><button class="btn sm" data-act="sq-csv">CSV</button><button class="btn sm" data-act="sq-json">JSON</button></div>
        ${summary}${table(r.vars.map((v) => ({ label: "?" + v })), rows, { max: 340 })}`;
    }
    const nr = sp.nlResult;
    const src = nr?.source === "ai" ? `AI translator · ${nr.providerLabel}${nr.model ? " · " + nr.model : ""}` : "local translator";
    const nlBox = nr ? (nr.ok ? `<div class="nl-res"><b>Interpreted as:</b> ${nr.interpretation.map(esc).join("; ")} <span class="pill gray">${esc(src)}</span>${(nr.notes || []).map((n) => `<div class="muted small">ℹ ${esc(n)}</div>`).join("")}<div class="muted small">The generated SPARQL is in the editor below and has been executed on the graph.</div></div>` : `<div class="nl-res warn"><b>Not answered</b> <span class="pill gray">${esc(src)}</span> ${esc(nr.message)}${nr.localMessage ? `<div class="muted small">Local translator: ${esc(nr.localMessage)}</div>` : ""}${nr.source === "local" && !sp.ai.enabled ? `<div class="muted small">Questions outside the local grammar can optionally be translated by an AI model of your choice: Claude, OpenAI, Gemini or any OpenAI-compatible endpoint (see “AI translator” below).</div>` : ""}${nr.source === "local" && sp.ai.enabled && !(sp.ai.cfg[sp.ai.provider].key || !KG.NLQ.ai.providers[sp.ai.provider].keyRequired) ? `<div class="muted small">The AI translator is switched on but has no API key for ${esc(KG.NLQ.ai.providers[sp.ai.provider].label)}, so it was not asked.</div>` : ""}</div>`) : "";
    const ai = sp.ai;
    const prov = KG.NLQ.ai.providers;
    const D = prov[ai.provider];
    const c = ai.cfg[ai.provider];
    const eff = KG.NLQ.ai.resolve(aiCfg(ai));
    const ready = ai.enabled && eff.model && (c.key || !D.keyRequired);
    const sugg = [...new Set([...(ai.models[ai.provider] || []), ...D.models])];
    const st = ai.status;
    const aiBox = `<details class="ai-box"${ai.enabled ? " open" : ""}><summary>AI translator (optional) · ${ready ? `on · ${esc(D.label)} · ${esc(eff.model)}` : "off"}</summary>
        <div class="muted small">When the local translator cannot answer, the question can be sent to an AI model with your own API key: Claude, OpenAI, Gemini, or any OpenAI-compatible endpoint (OpenRouter, Azure OpenAI, Mistral, Groq, DeepSeek, Ollama, LM Studio, vLLM …). Any model name the endpoint accepts can be used. <b>Sent:</b> your question and a schema summary of this model (prefixes, predicates, IFC class, storey, space, material, system and property names). <b>Not sent:</b> the IFC file, GlobalIds or element data. Requests go from this browser directly to the endpoint below and are billed to your key. The query the model writes is run on the local graph; check it before relying on the answer.</div>
        <div class="ai-grid">
          <label>Provider<select data-ai="provider">${Object.entries(prov).map(([id, p]) => `<option value="${id}" ${ai.provider === id ? "selected" : ""}>${esc(p.label)}</option>`).join("")}</select></label>
          <label>Endpoint<input type="url" data-ai="endpoint" placeholder="${esc(D.endpoint)}" value="${esc(c.endpoint)}" spellcheck="false" autocomplete="off"/></label>
          <label>Model<input type="text" data-ai="model" list="aiModels" placeholder="${esc(D.model || "model name, e.g. llama3.1 or mistral-large-latest")}" value="${esc(c.model)}" spellcheck="false" autocomplete="off"/><datalist id="aiModels">${sugg.map((x) => `<option value="${esc(x)}"></option>`).join("")}</datalist></label>
          <label>API key<input type="password" data-ai="key" placeholder="${esc(D.keyHint)}" value="${esc(c.key)}" autocomplete="off"/></label>
        </div>
        <div class="muted small">Endpoint: leave empty for ${esc(D.endpoint)}; a base URL or the full request URL both work.${ai.provider === "compatible" ? " Examples: https://openrouter.ai/api/v1, https://api.mistral.ai/v1, https://api.groq.com/openai/v1, https://api.deepseek.com, https://generativelanguage.googleapis.com/v1beta/openai, http://localhost:11434/v1 (Ollama), http://localhost:1234/v1 (LM Studio), or an Azure OpenAI deployment URL with ?api-version=…" : ""}</div>
        <div class="toolbar" style="margin-top:6px"><label class="check"><input type="checkbox" data-ai="enabled" ${ai.enabled ? "checked" : ""}/> Use the AI translator for other questions</label>
          <label class="check"><input type="checkbox" data-ai="remember" ${ai.remember ? "checked" : ""}/> Remember keys on this device</label>
          <button class="btn sm" data-act="ai-test" ${ai.busy ? "disabled" : ""}>${ai.busy ? "Testing…" : "Test connection / list models"}</button></div>
        ${st ? `<div class="small ${st.ok ? "muted" : "ai-err"}">${st.ok ? `✓ ${esc(D.label)} answered: ${st.models.length} model${st.models.length === 1 ? "" : "s"} available (now suggested in the Model field)${st.models.includes(eff.model) ? "" : ` · “${esc(eff.model)}” is not in the list; check the name`}.` : "✗ " + esc(st.message)}</div>` : ""}</details>`;
    return `<div class="nl-bar"><input type="search" id="nlInput" placeholder="Ask about the model in plain language, e.g. “Show all walls on the second floor”" value="${esc(sp.nl)}"/><button class="btn sm primary" data-act="nl-ask">Ask</button></div>
      <div class="presets"><span class="muted" style="align-self:center">Examples:</span>${KG.NLQ.examples().slice(0, 7).map((x) => `<button class="chip" data-act="nl-ex" data-v="${esc(x)}">${esc(x)}</button>`).join("")}</div>
      ${nlBox}${aiBox}
      <div class="toolbar"><select id="sqTpl"><option value="">Templates…</option>${tpl.map((t, i) => `<option value="${i}">${esc(t.title)}</option>`).join("")}</select>
        <span class="muted">Store:</span><select id="sqProfile">${KG.Profiles.PROFILES.map((p) => `<option value="${p.id}" ${sp.profile === p.id ? "selected" : ""}>${esc(p.short)}</option>`).join("")}</select>
        <span class="muted">${s ? `${s.size.toLocaleString()} quads · built in ${Math.round(s.timing.buildMs + s.timing.loadMs)} ms` : "not built yet"}</span><span class="grow"></span>
        <button class="btn sm" data-act="sq-prefixes">Prefixes</button><button class="btn sm primary" data-act="sq-run">Run (Ctrl+Enter)</button></div>
      <div class="sq-editor"><pre id="sqHLwrap" aria-hidden="true"><code id="sparqlHL"></code></pre><textarea id="sparqlText" spellcheck="false">${esc(sp.query)}</textarea></div>
      <div class="muted small" style="margin-top:4px">SPARQL 1.1 query engine: Oxigraph ${KG.Sparql.OX_VERSION} (WebAssembly, in this browser). Named graphs are queried as one union graph. Known prefixes are added automatically. Derived relationships carry their rule and verification state on rdf:Statement nodes.</div>
      ${res}`;
  }
  async function runSparql(fromEditor = true) {
    const sp = P.sparql;
    const ta = $("sparqlText");
    if (ta && fromEditor) sp.query = ta.value;
    try {
      const s = await ensureSession();
      sp.result = KG.Sparql.run(s, sp.query);
      sp.statusFilter = null;
    } catch (e) {
      sp.result = { ok: false, error: { message: e.message, hints: ["The Oxigraph engine is loaded from cdn.jsdelivr.net; check the network connection."] } };
    }
    App().renderDrawer();
  }
  async function ask() {
    const sp = P.sparql;
    let t = KG.NLQ.translate(sp.nl, P.model);
    t.source = "local";
    const cfg = aiCfg(sp.ai);
    const D = KG.NLQ.ai.providers[sp.ai.provider];
    if (!t.ok && sp.ai.enabled && (cfg.key || !D.keyRequired)) {
      // local planner could not answer: ask the configured AI provider (opt-in, user's key)
      const local = t;
      sp.busy = true;
      App().renderDrawer();
      try {
        if (sp.profile !== "full") { sp.profile = "full"; sp.session = null; }
        const s = await ensureSession();
        t = await KG.NLQ.ai.translate(sp.nl, P.model, Object.assign({}, cfg, { run: (q) => { const r = KG.Sparql.run(s, q); return { ok: r.ok, error: r.ok ? null : r.error.message }; } }));
        t.localMessage = local.message;
      } catch (e) {
        t = { ok: false, message: "AI translation failed: " + e.message, localMessage: local.message };
      } finally {
        sp.busy = false;
      }
      t.source = "ai";
      t.providerLabel = D.label;
      t.model = t.model || KG.NLQ.ai.resolve(cfg).model;
    }
    sp.nlResult = t;
    if (t.ok || t.query) {
      if (t.needsProfile && sp.profile !== t.needsProfile) sp.profile = t.needsProfile;
      sp.query = t.query;
      await runSparql(false);
    } else App().renderDrawer();
  }

  // ═════════════════════════ Validation ═════════════════════════
  async function runValidation() {
    const m = P.model;
    const ox = await KG.Sparql.engine();
    const opts = datasetOpts();
    const t0 = performance.now();
    const ds = KG.RDF.buildDataset(m, opts);
    const counts = KG.RDF.distinctCounts(ds);
    const formats = [];
    for (const [k, f] of Object.entries(KG.RDF.FORMATS)) {
      const t1 = performance.now();
      const text = f.fn(ds);
      const t2 = performance.now();
      let ok = false, n = null, err = "";
      try {
        const st = new ox.Store();
        st.load(text, { format: KG.Sparql.MIME[k] });
        n = st.size;
        ok = n === (f.graphs && opts.namedGraphs ? counts.quads : counts.triples);
      } catch (e) { err = String(e.message || e).slice(0, 300); }
      formats.push({ format: f.label, ext: f.ext, bytes: text.length, serializeMs: t2 - t1, parsed: n, expected: f.graphs && opts.namedGraphs ? counts.quads : counts.triples, ok, error: err, parser: "Oxigraph " + KG.Sparql.OX_VERSION });
    }
    if (KG.IfcOwl.schemaKey(m.meta.schema)) {
      try {
        const t1 = performance.now();
        const io = await KG.IfcOwl.convert(m);
        const txt = KG.RDF.serialize(io, "nt");
        const st = new ox.Store();
        st.load(txt, { format: KG.Sparql.MIME.nt });
        const distinct = new Set(io.quads.map((x) => KG.RDF.ntTerm(x[0]) + KG.RDF.ntTerm(x[1]) + KG.RDF.ntTerm(x[2]))).size;
        formats.push({ format: "Full ifcOWL (N-Triples)", ext: "nt", bytes: txt.length, serializeMs: performance.now() - t1, parsed: st.size, expected: distinct, ok: st.size === distinct && !io.stats.skippedValues, error: io.stats.skippedValues ? `${io.stats.skippedValues} values skipped` : "", parser: "Oxigraph " + KG.Sparql.OX_VERSION });
      } catch (e) { formats.push({ format: "Full ifcOWL", ok: false, error: e.message, parser: "" }); }
    }
    const lpg = KG.Export.buildLPG(m, opts);
    const xmlOK = (txt) => { const d = new DOMParser().parseFromString(txt, "application/xml"); return !d.getElementsByTagName("parsererror").length; };
    const gml = KG.Export.lpgGraphML(lpg), gexf = KG.Export.lpgGEXF(lpg), js = KG.Export.lpgJSON(lpg), csv = KG.Export.lpgCSV(lpg), cy = KG.Export.lpgCypher(lpg);
    const gmlDoc = new DOMParser().parseFromString(gml, "application/xml");
    formats.push({ format: "GraphML", ext: "graphml", bytes: gml.length, ok: xmlOK(gml) && gmlDoc.getElementsByTagName("node").length === lpg.nodes.length && gmlDoc.getElementsByTagName("edge").length === lpg.edges.length, parsed: gmlDoc.getElementsByTagName("node").length + gmlDoc.getElementsByTagName("edge").length, expected: lpg.nodes.length + lpg.edges.length, parser: "DOMParser (XML well-formedness, node / edge count)" });
    formats.push({ format: "GEXF", ext: "gexf", bytes: gexf.length, ok: xmlOK(gexf), parsed: null, expected: null, parser: "DOMParser (XML well-formedness)" });
    let jok = false;
    try { const o = JSON.parse(js); jok = o.nodes.length === lpg.nodes.length && o.edges.length === lpg.edges.length; } catch (e) {}
    formats.push({ format: "Graph JSON", ext: "json", bytes: js.length, ok: jok, parser: "JSON.parse (node / edge count)" });
    const csvRows = (t) => t.trim().split(/\n(?=(?:[^"]*"[^"]*")*[^"]*$)/).length - 1;
    formats.push({ format: "Nodes / edges CSV", ext: "csv", bytes: csv.nodes.length + csv.edges.length, ok: csvRows(csv.nodes) === lpg.nodes.length && csvRows(csv.edges) === lpg.edges.length, parsed: csvRows(csv.nodes) + csvRows(csv.edges), expected: lpg.nodes.length + lpg.edges.length, parser: "RFC 4180 row count" });
    formats.push({ format: "Neo4j Cypher", ext: "cypher", bytes: cy.length, ok: null, parser: "not executed (no Neo4j in the browser); structure only", note: `${(cy.match(/;\s*$/gm) || []).length} statements` });
    // SHACL
    const st = new ox.Store();
    st.load(KG.RDF.serialize(ds, "nq"), { format: KG.Sparql.MIME.nq });
    // full SHACL Core engine on the built-in shapes; the SPARQL translation of the same shapes is a cross-check
    const shacl = KG.Shapes.validateCore(ox, ds);
    const viaSparql = KG.Shapes.validate((q) => st.query(q, { use_default_graph_as_union: true }));
    const per = (r) => JSON.stringify(r.byShape.filter((x) => x.violations).map((x) => [x.id, x.violations]).sort());
    shacl.crossCheck = { method: "SPARQL translation of the built-in shapes", same: per(shacl) === per(viaSparql) };
    delete shacl.report;
    if (P.customShapes) runCustomShapes(ox, ds);
    P.validation = { at: new Date().toISOString(), profile: opts.profile, ontologies: opts.ontologies, counts, formats, shacl, ms: performance.now() - t0, warnings: ds.warnings };
    return P.validation;
  }
  /** Validate the graph against user-supplied SHACL shapes (Turtle), with the SHACL Core engine. */
  function runCustomShapes(ox, ds) {
    const c = P.customShapes;
    try {
      c.result = KG.Shapes.validateCore(ox, ds, c.text, { custom: true });
      delete c.result.report;
      c.error = "";
    } catch (e) {
      c.result = null;
      c.error = e.message;
    }
    c.profile = datasetOpts().profile;
  }
  async function loadCustomShapes() {
    const f = await pickFile(".ttl,.turtle,.shacl");
    if (!f) return;
    const text = await f.text();
    P.customShapes = { name: f.name, bytes: f.size, text, result: null, error: "" };
    const ox = await KG.Sparql.engine();
    runCustomShapes(ox, KG.RDF.buildDataset(P.model, datasetOpts()));
  }
  function shaclTables(r, opts = {}) {
    const sh = r.byShape.map((x) => `<tr><td>${esc(x.id)}</td><td>${esc(x.title)}</td><td>${x.severity}</td><td class="num">${x.violations ? `<b class="${x.severity === "Violation" ? "bad" : ""}">${x.violations}</b>` : '<span class="ok">0</span>'}</td></tr>`);
    const focus = r.results.slice(0, 100).map((x) => {
      const id = P.sparql.session?.back.get(x.focus) || [...P.model.nodes.keys()].find((k) => x.focus?.endsWith("/" + P.model.nodes.get(k)?.guid) || x.focus?.endsWith("/step/" + P.model.nodes.get(k)?.ifcId));
      return `<tr><td>${esc(x.shape)}</td><td>${esc(x.component.replace("sh:", ""))} ${esc(x.path || "")}</td><td>${id ? `<button class="crumb" data-goto="${esc(id)}">${esc(P.model.nodes.get(id).label)}</button>` : `<span class="mono small">${esc(x.focus)}</span>`}</td><td class="mono small">${esc(x.value || "")}</td><td class="small">${esc(x.message || "")}</td></tr>`;
    });
    const head = `${r.conforms ? '<span class="ok">conforms</span>' : `<b class="bad">${r.violations.toLocaleString()} violations</b>`} · ${r.warnings.toLocaleString()} warnings${r.infos ? ` · ${r.infos} infos` : ""} · ${r.shapes} shapes · ${r.checked.toLocaleString()} focus-node checks · ${Math.round(r.ms)} ms${r.truncated ? " · results truncated" : ""}`;
    return `<div class="muted small" style="margin:4px 0">${head}${opts.extra || ""}</div>
      ${table([{ label: "Shape" }, { label: "Description" }, { label: "Severity" }, { label: "Results", num: true }], sh, { max: 260 })}
      ${focus.length ? `<details><summary>First ${focus.length} results</summary>${table([{ label: "Shape" }, { label: "Constraint" }, { label: "Focus node" }, { label: "Value" }, { label: "Message" }], focus, { max: 260 })}</details>` : ""}`;
  }
  function validationSummary() {
    const H = App().state.health;
    const v = P.validation;
    const checks = H.checks.length + (v ? v.shacl.checked + v.formats.length : 0);
    const failedErr = H.checks.filter((c) => c.failed && c.severity === "error").length + (v ? v.shacl.byShape.filter((s) => s.severity === "Violation" && s.violations).length + v.formats.filter((f) => f.ok === false).length : 0);
    const warn = H.checks.filter((c) => c.failed && c.severity !== "error").length + (v ? v.shacl.byShape.filter((s) => s.severity === "Warning" && s.violations).length : 0);
    const cov = coverage();
    const unsupported = Object.values(cov.mapping.unmapped).reduce((a, b) => a + b, 0) + Object.values(cov.mapping.ifcowlMissing).reduce((a, b) => a + b, 0);
    const missing = H.checks.filter((c) => c.kind !== "limitation" && c.failed).reduce((a, c) => a + c.failed, 0);
    const anomalies = (P.model.meta.unresolved || 0) + P.model.edges.filter((e) => e.origin === "candidate").length;
    const m = P.model;
    const rooted = [...m.nodes.values()].filter((n) => n.guid).length;
    const skipped = (m.meta.conversion?.skippedTypes || []).reduce((a, r) => a + r.count, 0);
    return { checks, passed: checks - failedErr - warn, failed: failedErr, warnings: warn, unsupported, missing, anomalies, completeness: rooted / Math.max(1, rooted + skipped), unresolved: m.meta.unresolved || 0 };
  }
  function tabValidation() {
    const H = App().state.health;
    const v = P.validation;
    const s = validationSummary();
    const kindLabel = { data: "IFC data", optional: "Missing optional information", limitation: "Converter limitation" };
    const byKind = ["data", "optional", "limitation"].map((k) => {
      const list = H.checks.filter((c) => c.kind === k).sort((a, b) => b.failed - a.failed);
      return card(`${kindLabel[k]} <small>${list.filter((c) => c.failed).length} of ${list.length} checks with findings</small>`, list.map((c) => `<div class="check-row"><span class="sev ${c.failed ? c.severity : ""}" style="${c.failed ? "" : "background:var(--ok)"}"></span><div><div class="check-title">${esc(c.title)}</div><div class="check-desc">${esc(c.description)}</div></div><div class="hb-n">${(c.failed || 0).toLocaleString()} / ${(c.population || 0).toLocaleString()}</div><div style="display:flex;gap:4px">${c.affected?.length ? `<button class="btn sm" data-act="health-show" data-v="${c.id}">Locate</button>` : ""}</div></div>`).join("") || `<div class="muted">None.</div>`);
    }).join("");
    const conv = P.model.meta.conversion || {};
    const convRows = [...(conv.skippedTypes || []).map((r) => `<tr><td>Excluded entity type</td><td>${esc(r.type)}</td><td class="num">${r.count}</td><td class="muted">${esc(r.reason)}</td></tr>`), ...(conv.skippedRelTypes || []).map((r) => `<tr><td>Relationship not represented</td><td>${esc(r.type)}</td><td class="num">${r.count}</td><td class="muted">${esc(r.reason)}</td></tr>`), ...(conv.genericRelTypes || []).map((r) => `<tr><td>Generic mapping (b2kg:relatedTo)</td><td>${esc(r.type)}</td><td class="num">${r.count}</td><td></td></tr>`), ...(conv.unitIssues || []).map((u) => `<tr><td>Units</td><td colspan="3">${esc(u)}</td></tr>`), ...(conv.notes || []).slice(0, 50).map((u) => `<tr><td>Note</td><td colspan="3">${esc(u)}</td></tr>`)];
    let rdf = `<div class="muted">Not run yet. Validation serialises the selected profile in every format, parses each file back with Oxigraph and compares statement counts, checks the property-graph files, and runs the SHACL shapes.</div>`;
    if (v) {
      const fr = v.formats.map((f) => `<tr><td>${esc(f.format)}</td><td class="num">${(f.bytes / 1024).toFixed(0)} kB</td><td class="num">${f.parsed != null ? f.parsed.toLocaleString() : "–"}</td><td class="num">${f.expected != null ? f.expected.toLocaleString() : "–"}</td><td>${f.ok === true ? '<span class="ok">✔ valid</span>' : f.ok === false ? `<span class="bad">✖ ${esc(f.error || "count mismatch")}</span>` : `<span class="muted">${esc(f.note || "not checked")}</span>`}</td><td class="muted small">${esc(f.parser)}</td></tr>`);
      rdf = `<div class="muted small">Profile ${esc(v.profile)} · ${v.counts.triples.toLocaleString()} distinct triples · ${v.counts.quads.toLocaleString()} quads · ${Math.round(v.ms)} ms</div>${table([{ label: "Format" }, { label: "Size", num: true }, { label: "Re-parsed", num: true }, { label: "Expected", num: true }, { label: "Result" }, { label: "Parser" }], fr)}
        <h5 style="margin:12px 0 6px">SHACL · built-in shapes <small class="muted">SHACL Core engine (passes the W3C core test suite)</small></h5>
        ${shaclTables(v.shacl, { extra: v.shacl.crossCheck ? ` · cross-check with the ${esc(v.shacl.crossCheck.method)}: ${v.shacl.crossCheck.same ? '<span class="ok">identical per-shape results</span>' : '<b class="bad">differs</b>'}` : "" })}`;
    }
    const cs = P.customShapes;
    const custom = `<div class="card" style="margin-bottom:12px"><div class="toolbar"><b>Your own SHACL shapes</b><span class="grow"></span><button class="btn sm" data-act="shacl-load">${cs ? "Load other shapes" : "Load shapes (.ttl)"}</button>${cs ? `<button class="btn sm" data-act="shacl-rerun">Re-run</button><button class="btn sm" data-act="shacl-report">Report (.nt)</button><button class="btn sm" data-act="shacl-clear">Remove</button>` : ""}</div>
      ${cs ? `<div class="muted small">${esc(cs.name)} · ${(cs.bytes / 1024).toFixed(1)} kB · validated against the ${esc(cs.profile || "")} profile graph (all named graphs as one data graph; class membership follows rdf:type/rdfs:subClassOf* in the data, as SHACL Core specifies)</div>${cs.error ? `<div class="nl-res warn"><b>Could not validate:</b> ${esc(cs.error)}</div>` : cs.result ? shaclTables(cs.result) : ""}`
        : `<div class="muted small">Load a Turtle file with SHACL Core shapes (all targets, property paths and Core constraint components, including sh:and / or / not / xone, sh:node, qualified value shapes, sh:closed and sh:lessThan). It is validated in this browser against the graph of the current export profile; nothing is uploaded. Use the prefixes of the exported graph (vocabulary download in Ontologies).</div>`}</div>`;
    return `${kpis([[s.checks.toLocaleString(), "Checks"], [s.passed.toLocaleString(), "Passed"], [s.failed.toLocaleString(), "Failed (errors / violations)"], [s.warnings.toLocaleString(), "Warnings"], [s.unsupported.toLocaleString(), "Unsupported mappings"], [s.missing.toLocaleString(), "Missing-data findings"], [s.anomalies.toLocaleString(), "Relationship anomalies", `${s.unresolved} unresolved refs`], [pct(s.completeness), "Graph completeness", "IfcRoot objects converted"]])}
      <div class="toolbar"><b>Export validity &amp; SHACL</b><span class="grow"></span><button class="btn sm primary" data-act="val-run">${v ? "Re-run" : "Run"} RDF, export &amp; SHACL validation</button><button class="btn sm" data-act="exp" data-v="shapes">Shapes (.ttl)</button><button class="btn sm" data-act="exp" data-v="validation">Download report (JSON)</button><button class="btn sm" data-act="val-csv">Findings (CSV)</button></div>
      <div class="card" style="margin-bottom:12px">${rdf}</div>
      ${exchangeCard()}
      ${custom}
      <div class="grid-3">${byKind}</div>
      ${convRows.length ? `<div class="card" style="margin-top:12px"><h4>Conversion report</h4>${table([{ label: "Category" }, { label: "Item" }, { label: "Count", num: true }, { label: "Detail" }], convRows, { max: 240 })}</div>` : ""}`;
  }
  function validationReport() {
    const m = P.model;
    return {
      generator: `BIM2KnowledgeGraph ${KG.Vocab.VERSION}`, mappingVersion: KG.Vocab.MAPPING_VERSION, createdAt: new Date().toISOString(),
      source: { file: m.meta.fileName, sha256: m.meta.sourceHash, schema: m.meta.schema, entities: m.meta.entityCount, application: m.meta.application || "" },
      summary: validationSummary(),
      ifcQuality: App().state.health.checks.map((c) => ({ id: c.id, group: c.group, kind: c.kind, severity: c.severity, title: c.title, failed: c.failed, population: c.population, affected: c.affected.slice(0, 5000).map((id) => ({ id, globalId: m.nodes.get(id)?.guid || null, ifcClass: m.nodes.get(id)?.cls || null })) })),
      conversion: m.meta.conversion,
      enrichment: m.meta.enrichment,
      exportValidation: P.validation ? { profile: P.validation.profile, ontologies: P.validation.ontologies, counts: P.validation.counts, formats: P.validation.formats, shacl: { conforms: P.validation.shacl.conforms, violations: P.validation.shacl.violations, warnings: P.validation.shacl.warnings, byShape: P.validation.shacl.byShape, results: P.validation.shacl.results.slice(0, 2000) } } : "not run",
      mapping: (() => { const c = coverage(); return { predicates: c.mapping.predicates, classes: c.mapping.classes, unmapped: c.mapping.unmapped, ifcowlMissing: c.mapping.ifcowlMissing, warnings: c.warnings }; })(),
    };
  }

  // ═════════════════════════ Contracted exchange (IDS) ═════════════════════════
  async function loadExchange(text, name, bytes) {
    await KG.IDS.loadSchema();
    const doc = KG.IDS.parse(text);
    P.exchange = { name, bytes, text, doc, sha256: await KG.IDS.sha256(text), result: null, scope: null, error: "" };
    runExchange();
  }
  function runExchange() {
    const x = P.exchange;
    if (!x || !P.model) return;
    try {
      if (!KG.IdsSchema) throw new Error("The IFC schema tables are not loaded yet; press Re-check.");
      x.result = KG.IDS.check(P.model.step, x.doc);
      x.scope = KG.IDS.scope(P.model, x.result);
      x.error = "";
    } catch (e) {
      x.result = null;
      x.scope = null;
      x.error = e.message;
    }
  }
  const exchangeMeta = () => {
    const x = P.exchange;
    return { title: x.doc.info.title || x.name, file: x.name, sha256: x.sha256, version: x.doc.info.version || "", note: `Graph restricted to the objects and properties that the IDS “${x.doc.info.title || x.name}” asks for. IDS states requirements; it does not close a model view.` };
  };
  /** Export options for the exchange graph: the in-scope nodes (full profile) with only the required properties. */
  const exchangeOpts = () => ({ ...datasetOpts(P.exchange.scope.nodes), profile: "full", propFilter: P.exchange.scope.propFilter, exchange: exchangeMeta() });
  function exportExchange(kind) {
    const m = P.model;
    const X = KG.Export;
    const opts = exchangeOpts();
    const tag = `${slug()}_exchange`;
    if (kind.startsWith("rdf:")) {
      const f = kind.slice(4);
      const ds = KG.RDF.buildDataset(m, opts);
      X.download(`${tag}.${KG.RDF.FORMATS[f].ext}`, KG.RDF.serialize(ds, f), KG.RDF.FORMATS[f].mime);
      return;
    }
    const lpg = X.buildLPG(m, opts);
    const f = kind.slice(4);
    if (f === "graphml") X.download(`${tag}.graphml`, X.lpgGraphML(lpg), "application/xml");
    else if (f === "json") X.download(`${tag}.json`, X.lpgJSON(lpg), "application/json");
    else if (f === "csv") {
      const c = X.lpgCSV(lpg);
      X.download(`${tag}_nodes.csv`, c.nodes, "text/csv");
      setTimeout(() => X.download(`${tag}_edges.csv`, c.edges, "text/csv"), 400);
    }
  }
  function exchangeReport() {
    const x = P.exchange, r = x.result, sc = x.scope, m = P.model;
    return {
      generator: `BIM2KnowledgeGraph ${KG.Vocab.VERSION}`, createdAt: new Date().toISOString(),
      ids: { file: x.name, sha256: x.sha256, ...x.doc.info },
      model: { file: m.meta.fileName, sha256: m.meta.sourceHash, schema: m.meta.schema, checkedAs: r.schema },
      summary: r.summary,
      scope: { objectsInExchange: sc.inScope.size, requiredItemsPresent: sc.present, requiredItemsMissing: sc.missing, objectsOutsideExchange: sc.outside.length, outsideByClass: sc.outsideByClass, propertiesRequired: sc.propsIn, propertiesOutsideExchange: sc.propsOut, note: "IDS states requirements; it does not close a model view. 'Outside the exchange' means not asked for by any specification." },
      specifications: r.specs.map((s) => ({
        name: s.name, identifier: s.identifier, description: s.description, status: s.status, cardinality: s.cardinality, ifcVersion: s.ifcVersion, note: s.note || "", reason: s.reason, issues: s.issues,
        applicability: s.applicability, requirements: s.requirements, applicable: s.applicable.length, passed: s.passed, failed: s.failed,
        failures: (s.cardinality === "prohibited" ? s.applicable.map((id) => ({ id, items: [{ reason: "matches a prohibited specification" }] })) : s.failures).map((f) => ({ stepId: f.id, globalId: r.guidOf(f.id), ifcClass: r.classOf(f.id), name: r.nameOf(f.id), problems: f.items.map((i) => ({ requirement: i.facet != null ? s.requirements[i.facet] : "", reason: i.reason })) })),
      })),
    };
  }
  function exchangeCard() {
    const x = P.exchange;
    const buttons = x
      ? `<button class="btn sm" data-act="ids-load">Load other IDS</button><button class="btn sm" data-act="ids-run">Re-check</button><button class="btn sm" data-act="ids-clear">Remove</button>`
      : `<button class="btn sm" data-act="ids-load">Load IDS (.ids)</button><button class="btn sm" data-act="ids-sample" title="An example exchange written for the bundled sample building">Example IDS</button>`;
    const head = `<div class="toolbar"><b>Contracted information exchange (IDS)</b><span class="grow"></span>${buttons}</div>`;
    const wrap = (inner) => `<div class="card" style="margin-bottom:12px">${head}${inner}</div>`;
    if (!x) return wrap(`<div class="muted small">Load the exchange the project contracted, as a buildingSMART IDS 1.0 file (Information Delivery Specification). Each specification is checked on the IFC data in this browser: which objects it applies to, and whether each one has the attributes, properties, classifications, materials and relationships it requires. The graph is then sorted into what the exchange asks for and the file has, what it asks for and the file lacks, and what the file contains outside the exchange. Nothing is uploaded.</div>`);
    if (!x.result) return wrap(`<div class="nl-res warn"><b>Not checked:</b> ${esc(x.error || "press Re-check")}</div>`);
    const r = x.result, s = r.summary, sc = x.scope, m = P.model;
    const node = (id) => sc.nodeOf.get(id);
    const crumb = (id) => (node(id) ? `<button class="crumb" data-goto="${esc(node(id))}">${esc(m.nodes.get(node(id)).label)}</button>` : `<span class="mono small">${esc(r.classOf(id))} #${id}</span>`);
    const badge = (st) => (st === "pass" ? '<span class="ok">✔ met</span>' : st === "fail" ? '<b class="bad">✖ not met</b>' : st === "invalid" ? '<b class="bad">invalid IDS</b>' : `<span class="muted">${esc(st)}</span>`);
    const ran = s.specifications - s.skipped;
    const specRows = r.specs.map((p, i) => `<tr><td>${badge(p.status)}</td><td><b>${esc(p.name)}</b>${p.identifier ? ` <span class="muted small">${esc(p.identifier)}</span>` : ""}
        <div class="muted small">Applies to: ${esc(p.applicability.join(" · "))}${p.requirements.length ? `<br>Requires: ${esc(p.requirements.join(" · "))}` : ""}</div>
        ${[p.note, p.reason, ...p.issues].filter(Boolean).map((t) => `<div class="small" style="color:var(--warn,#b45309)">${esc(t)}</div>`).join("")}</td>
      <td>${esc(p.cardinality)}</td><td class="num">${p.applicable.length.toLocaleString()}</td><td class="num">${p.passed.toLocaleString()}</td><td class="num">${p.failed ? `<b class="bad">${p.failed.toLocaleString()}</b>` : "0"}</td>
      <td>${p.failed || (p.cardinality === "prohibited" && p.applicable.length) ? `<button class="btn sm" data-act="ids-show" data-v="${i}">Show</button>` : ""}</td></tr>`);
    const fails = r.specs.flatMap((p) => p.failures.map((f) => ({ p, f }))).slice(0, 150);
    const failRows = fails.map(({ p, f }) => `<tr><td>${crumb(f.id)}</td><td class="muted small">${esc(r.classOf(f.id))}</td><td class="small">${esc(p.name)}</td><td class="small">${f.items.map((i) => esc(i.reason)).join("<br>")}</td></tr>`);
    const outside = Object.entries(sc.outsideByClass).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c, n]) => `${esc(c)} ${n.toLocaleString()}`).join(" · ");
    return wrap(`<div class="muted small" style="margin:4px 0">${esc(x.doc.info.title || x.name)}${x.doc.info.version ? ` · version ${esc(x.doc.info.version)}` : ""} · ${esc(x.name)} · IDS SHA-256 <span class="mono">${esc(x.sha256.slice(0, 12))}…</span> · checked as ${esc(r.schema)} in ${Math.round(r.ms)} ms</div>
      ${kpis([[`${s.passed} / ${ran}`, "Specifications met", s.invalid ? `${s.invalid} invalid` : ""], [sc.inScope.size.toLocaleString(), "Objects in the exchange"], [sc.present.toLocaleString(), "Required items present"], [sc.missing.toLocaleString(), "Required items missing or wrong", `${s.failingInstances.toLocaleString()} objects`], [sc.outside.length.toLocaleString(), "Objects outside the exchange"], [sc.propsOut.toLocaleString(), "Properties outside the exchange", `on objects in it; ${sc.propsIn.toLocaleString()} required`]])}
      <div class="toolbar" style="margin-top:8px"><button class="btn sm" data-act="ids-missing" ${s.failingInstances ? "" : "disabled"}>Show missing in graph</button><button class="btn sm" data-act="ids-scope">Show exchange graph</button><span class="grow"></span>
        <button class="btn sm" data-act="ids-csv">Report (CSV)</button><button class="btn sm" data-act="ids-json">Report (JSON)</button><button class="btn sm" data-act="ids-scope-csv" title="Every object, and every property of the objects in the exchange, marked in or outside the exchange">Scope (CSV)</button></div>
      ${table([{ label: "" }, { label: "Specification" }, { label: "Cardinality" }, { label: "Applicable", num: true }, { label: "Met", num: true }, { label: "Not met", num: true }, { label: "" }], specRows, { max: 320 })}
      ${failRows.length ? `<details><summary>First ${failRows.length} objects that do not meet the exchange</summary>${table([{ label: "Object" }, { label: "IFC class" }, { label: "Specification" }, { label: "Missing or wrong" }], failRows, { max: 300 })}</details>` : ""}
      <div class="toolbar" style="margin-top:8px"><b class="small">Exchange graph</b><span class="muted small">${sc.nodes.size.toLocaleString()} nodes: the objects in the exchange, with only the properties it requires, and the nodes its material, classification and part-of requirements refer to</span><span class="grow"></span>
        <button class="btn sm" data-act="ids-exp" data-v="rdf:ttl">Turtle</button><button class="btn sm" data-act="ids-exp" data-v="rdf:jsonld">JSON-LD</button><button class="btn sm" data-act="ids-exp" data-v="lpg:graphml">GraphML</button><button class="btn sm" data-act="ids-exp" data-v="lpg:csv">Nodes + edges CSV</button></div>
      <div class="muted small" style="margin-top:6px">Outside the exchange: ${outside || "nothing"}. IDS lists what is required; it does not close the model view, so “outside the exchange” means “not asked for by any specification”, not “not allowed”. Model view conformance itself is not checked.</div>`);
  }

  // ═════════════════════════ Enrichment ═════════════════════════
  function tabEnrich() {
    const m = P.model;
    const st = m.enrichSettings || KG.Enrich.defaults();
    const stats = m.meta.enrichment?.stats || {};
    const rules = KG.Enrich.RULES.map((r) => {
      const on = st.enabled[r.id] ?? r.default;
      const sres = stats[r.id];
      const params = r.params ? Object.entries({ ...r.params, ...(st.params?.[r.id] || {}) }).map(([k, v]) => `<label class="small">${esc(k)} <input type="number" step="any" data-rparam="${r.id}" data-k="${k}" value="${v}" style="width:70px"/></label>`).join(" ") : "";
      return `<tr><td><input type="checkbox" data-rule="${r.id}" ${on ? "checked" : ""}/></td><td class="mono">${r.id}</td><td><b>${esc(r.title)}</b><div class="muted small">${esc(r.method)}</div>${params}</td><td>${esc(r.origin)}</td><td class="muted">${esc(r.verification)}</td><td class="mono small">${sres ? esc(JSON.stringify(sres).replace(/[{}"]/g, "").replace(/,/g, ", ")) : on ? "–" : "off"}</td></tr>`;
    });
    const derived = m.edges.filter((e) => e.origin !== "explicit");
    const byRule = {};
    for (const e of derived) byRule[e.attrs?.ruleId || "?"] = (byRule[e.attrs?.ruleId || "?"] || 0) + 1;
    const sample = derived.slice(0, 120).map((e) => `<tr class="click" data-act="edge-prov" data-e="${e.id}"><td>${esc(m.nodes.get(e.s)?.label)}</td><td class="mono">${esc(e.pred)}</td><td>${esc(m.nodes.get(e.t)?.label)}</td><td>${esc(e.origin)}</td><td class="mono small">${esc(e.attrs?.ruleId || "")}</td></tr>`);
    const ev = P.adjEval;
    const evHTML = ev ? table([{ label: "Method" }, { label: "TP", num: true }, { label: "FP", num: true }, { label: "FN", num: true }, { label: "TN", num: true }, { label: "Precision", num: true }, { label: "Recall", num: true }], ["geometric", "sharedElement"].map((k) => `<tr><td>${k === "geometric" ? "Geometric facing test (R-SB-GEOM)" : "Shares any element (original rule)"}</td><td class="num">${ev[k].tp}</td><td class="num">${ev[k].fp}</td><td class="num">${ev[k].fn}</td><td class="num">${ev[k].tn}</td><td class="num">${ev[k].precision != null ? ev[k].precision.toFixed(3) : "–"}</td><td class="num">${ev[k].recall != null ? ev[k].recall.toFixed(3) : "–"}</td></tr>`)) + `<div class="muted small">${ev.pairs} internal 2nd-level boundary pairs with geometry; reference = IfcRelSpaceBoundary2ndLevel.CorrespondingBoundary.</div>` : "";
    const hasCorr = (m.boundaries || []).some((b) => b.corresponding);
    const v = P.viewer;
    const c = P.contacts;
    const co = P.contactOpts;
    const contacts = `<div class="field-row"><div class="field"><label>Contact tolerance (mm)</label><input type="number" min="0" step="0.5" data-cparam="contactMm" value="${co.contactMm}"/></div><div class="field"><label>Proximity “near” (mm, 0 = off)</label><input type="number" min="0" step="10" data-cparam="nearMm" value="${co.nearMm}"/></div></div>
      <div class="field"><label>Elements</label><select data-cparam="scope"><option value="building" ${co.scope === "building" ? "selected" : ""}>Building elements (walls, slabs, beams, columns, roofs, stairs, coverings, doors, windows …)</option><option value="all" ${co.scope === "all" ? "selected" : ""}>All physical elements incl. MEP</option></select></div>
      ${v?.ready ? `<button class="btn sm primary" data-act="contacts-run">Compute geometric contacts</button>` : `<button class="btn sm" data-act="open-3d">Open the 3D viewer first (geometry is triangulated there)</button>`}
      ${c ? `<div class="muted small" style="margin-top:6px">${c.stats.products} products · ${c.stats.candidatePairs} bounding-box candidate pairs → <b>${c.stats.intersects}</b> intersects, <b>${c.stats.touches}</b> touches, <b>${c.stats.near}</b> near · <b>${c.stats.broadPhaseOnly}</b> bounding-box overlaps rejected by the exact test · ${c.stats.skippedComplex} skipped (too complex) · ${(c.stats.ms / 1000).toFixed(1)} s · ${c.added} edges added (rule R-GEOM-CONTACT). ${c.explicit != null ? `Explicit IfcRelConnects* pairs found geometrically: ${c.explicitFound}/${c.explicit}.` : ""}</div>` : ""}`;
    const nav = KG.Profiles.navigation(m, App().state.settings.robot);
    const spaces = [...m.nodes.values()].filter((n) => n.cls === "IfcSpace" || n.kind === "Exterior").sort((a, b) => a.label.localeCompare(b.label));
    const opt = (id, cur) => spaces.map((s) => `<option value="${esc(s.id)}" ${cur === s.id ? "selected" : ""}>${esc(s.label)}</option>`).join("");
    const rt = P.route;
    const routeHTML = rt ? (rt.path ? `<div class="crumbs" style="margin-top:6px">${rt.path.map((x) => `<button class="crumb" data-goto="${esc(x.node)}">${esc(m.nodes.get(x.node)?.label)}</button>${x.via ? ` <span class="muted small">via ${esc(x.via.type)} ${esc(m.nodes.get(x.via.via)?.label || "")}</span>` : ""}`).join('<span class="sep">›</span>')}</div><div class="muted small">${rt.path.length - 1} transitions (graph hops, not metric distance); allowed assessments: ${esc(rt.allowed.join(", "))}.</div>` : `<div class="muted small" style="margin-top:6px">No route using ${esc(rt.allowed.join(" / "))} transitions.</div>`) : "";
    return `<div class="toolbar"><b>Semantic enrichment rules</b><span class="muted">Derived statements are kept apart from extracted ones and record rule, method, parameters and verification state.</span><span class="grow"></span><button class="btn sm primary" data-act="enrich-run">Re-run enrichment</button></div>
      ${table([{ label: "" }, { label: "Rule" }, { label: "What it derives" }, { label: "Origin" }, { label: "Verification" }, { label: "Last run" }], rules)}
      <div class="grid-3" style="margin-top:12px">
        ${card("Space adjacency evaluation", hasCorr ? `<button class="btn sm" data-act="adj-eval">Evaluate against CorrespondingBoundary</button>${evHTML}` : `<div class="muted">Needs 2nd-level space boundaries with CorrespondingBoundary as a reference; not present in this model.</div>`)}
        ${card("Geometric contacts <small>TOUCHES · INTERSECTS · NEAR</small>", contacts)}
        ${card("Robot navigation", `${kpis([[nav.counts.accessible, "accessible"], [nav.counts["not-accessible"], "not accessible"], [nav.counts.unknown, "unknown"]])}<div class="muted small">Robot: min. width ${nav.constraints.minClearWidthM} m · min. height ${nav.constraints.minClearHeightM} m · max. step ${nav.constraints.maxStepM} m · doors ${nav.constraints.canOpenDoors ? "yes" : "no"} · lifts ${nav.constraints.canUseLifts ? "yes" : "no"} · ramps ${nav.constraints.canUseRamps ? "yes" : "no"} · stairs ${nav.constraints.canUseStairs ? "yes" : "no"}. Edit in the Robot navigation lens.</div>
          <div class="field-row" style="margin-top:8px"><div class="field"><label>From</label><select id="routeFrom">${opt("f", rt?.from)}</select></div><div class="field"><label>To</label><select id="routeTo">${opt("t", rt?.to)}</select></div></div>
          <label class="check"><input type="checkbox" id="routeUnknown" ${rt?.allowed.includes("unknown") ? "checked" : ""}/> Also use transitions with unknown accessibility</label>
          <button class="btn sm" data-act="route">Find route</button><button class="btn sm" data-act="lens-nav">Open navigation lens</button>${routeHTML}`)}
      </div>
      <div class="card" style="margin-top:12px"><h4>Derived statements <small>${derived.length.toLocaleString()} · ${Object.entries(byRule).map(([k, v]) => `${k}: ${v}`).join(" · ")} · click for provenance</small></h4>${table([{ label: "Subject" }, { label: "Predicate" }, { label: "Object" }, { label: "Origin" }, { label: "Rule" }], sample, { max: 260 })}</div>`;
  }
  function rerunEnrichment() {
    const m = P.model;
    const st = m.enrichSettings || KG.Enrich.defaults();
    KG.Enrich.rerun(m, st);
    KG.Enrich.deriveMass(m);
    if (P.contacts?.relations) KG.Contacts.apply(m, P.contacts);
    afterModelChange();
    App().toast(`Enrichment re-run: ${m.meta.counts.derived + m.meta.counts.geometric + m.meta.counts.candidate} derived statements`);
  }
  function afterModelChange() {
    const A = App();
    const m = P.model;
    A.state.health = KG.Health.run(m);
    A.state.healthIndex = new Map();
    const rank = { error: 3, warning: 2, info: 1 };
    for (const c of A.state.health.checks) for (const id of c.affected) { const cur = A.state.healthIndex.get(id); if (!cur || rank[c.severity] > rank[cur]) A.state.healthIndex.set(id, c.severity); }
    invalidate();
    A.buildSearchIndex();
    A.renderFilters();
    A.rebuild({ fit: false });
    A.renderDrawerTabs();
    A.renderDrawer();
  }
  const BUILDING = ["IfcWall", "IfcSlab", "IfcBeam", "IfcColumn", "IfcRoof", "IfcStair", "IfcStairFlight", "IfcCovering", "IfcDoor", "IfcWindow", "IfcMember", "IfcPlate", "IfcFooting", "IfcCurtainWall", "IfcRailing", "IfcRamp", "IfcRampFlight", "IfcBuildingElementProxy", "IfcChimney", "IfcPile"];
  async function runContacts() {
    const m = P.model, v = P.viewer;
    if (!v?.ready) return;
    const S = KG.Schema;
    const prods = [];
    for (const [eid, tris] of v.triangles) {
      const n = m.nodes.get("#" + eid);
      if (!n || n.kind !== "Element" || S.isA(n.cls, "IfcFeatureElement")) continue;
      if (P.contactOpts.scope === "building" && !BUILDING.some((c) => S.isA(n.cls, c))) continue;
      prods.push({ id: n.id, cls: n.cls, tris });
    }
    busy(`Computing contacts between ${prods.length} products…`);
    const res = await KG.Contacts.compute(prods, { contactTol: P.contactOpts.contactMm / 1000, nearDist: P.contactOpts.nearMm / 1000, onProgress: () => new Promise((r) => setTimeout(r, 0)) });
    // drop earlier geometric edges, then add
    m.edges = m.edges.filter((e) => e.origin !== "geometric");
    m.edges.forEach((e, i) => (e.id = i));
    m.edgeKeys = new Set(m.edges.map((e) => e.s + "|" + e.pred + "|" + e.t));
    res.added = KG.Contacts.apply(m, res);
    const rel = new Set(res.relations.map((r) => [r.a, r.b].sort().join("|")));
    const exp = m.edges.filter((e) => e.pred === "connectedTo" && prods.some((p) => p.id === e.s) && prods.some((p) => p.id === e.t));
    res.explicit = exp.length;
    res.explicitFound = exp.filter((e) => rel.has([e.s, e.t].sort().join("|"))).length;
    P.contacts = res;
    afterModelChange();
    App().toast(`Geometric contacts: ${res.stats.intersects} intersects, ${res.stats.touches} touches, ${res.stats.near} near; ${res.stats.broadPhaseOnly} bounding-box overlaps rejected.`, 6000);
  }

  // ═════════════════════════ Advanced ═════════════════════════
  function tabAdvanced() {
    const m = P.model;
    const d = P.compare;
    let cmp = `<p class="muted">Load another version of this IFC model. Objects are matched by GlobalId (unique in both files); objects without GlobalId by class and name when unambiguous. Uncertain matches are listed, not guessed.</p>
      <div class="toolbar"><label class="check"><input type="radio" name="cmpdir" value="current-is-old" ${P.compareDirection === "current-is-old" ? "checked" : ""} data-cmpdir/> loaded model is the old version</label><label class="check"><input type="radio" name="cmpdir" value="current-is-new" ${P.compareDirection === "current-is-new" ? "checked" : ""} data-cmpdir/> loaded model is the new version</label><button class="btn sm primary" data-act="cmp-load">Choose the other IFC version…</button></div>`;
    if (d) {
      const s = d.summary;
      const ch = Object.entries(s.changesByKind).map(([k, v]) => `${k}: ${v}`).join(" · ");
      const mod = d.modified.slice(0, 150).map((x) => `<tr class="click" data-goto="${esc(P.compareDirection === "current-is-old" ? x.a : x.b)}"><td>${esc(x.name)}</td><td class="muted">${esc(x.cls)}</td><td>${x.changes.slice(0, 4).map((c) => `<div class="small"><b>${esc(c.kind)}</b> ${esc(c.field)}: <span class="muted">${esc(String(c.before ?? "∅").slice(0, 60))}</span> → ${esc(String(c.after ?? "∅").slice(0, 60))}</div>`).join("")}${x.changes.length > 4 ? `<div class="muted small">+${x.changes.length - 4} more</div>` : ""}</td></tr>`);
      const addrem = [...d.added.slice(0, 80).map((n) => `<tr><td><span class="ok">added</span></td><td>${esc(n.name)}</td><td class="muted">${esc(n.cls)}</td><td class="mono small">${esc(n.globalId || "")}</td></tr>`), ...d.removed.slice(0, 80).map((n) => `<tr><td><span class="bad">removed</span></td><td>${esc(n.name)}</td><td class="muted">${esc(n.cls)}</td><td class="mono small">${esc(n.globalId || "")}</td></tr>`)];
      const rp = (o) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(", ") || "–";
      cmp += `${kpis([[s.matched.toLocaleString(), "matched", `${s.matchedByName} by name`], [s.added, "added"], [s.removed, "removed"], [s.modified, "modified"], [s.relationshipsAdded, "relationships added"], [s.relationshipsRemoved, "relationships removed"], [s.uncertain, "uncertain"]])}
        <div class="muted small">${esc(d.a.file)} (${d.a.nodes} nodes) → ${esc(d.b.file)} (${d.b.nodes} nodes) · changes by kind: ${esc(ch || "none")} · relationships added: ${esc(rp(s.relationshipsAddedByPredicate))} · removed: ${esc(rp(s.relationshipsRemovedByPredicate))}${s.explicitOnly ? " · explicit relationships only" : ""}</div>
        <div class="toolbar"><button class="btn sm" data-act="cmp-mark">Highlight changes in graph</button><button class="btn sm" data-act="cmp-graph">Changed elements as graph</button><button class="btn sm" data-act="cmp-json">Report JSON</button><button class="btn sm" data-act="cmp-csv">Report CSV</button></div>
        <div class="grid-2">${card("Modified elements", table([{ label: "Element" }, { label: "Class" }, { label: "Changes" }], mod, { max: 300 }))}${card("Added / removed", table([{ label: "" }, { label: "Element" }, { label: "Class" }, { label: "GlobalId" }], addrem, { max: 300 }))}</div>
        ${d.uncertain.length ? `<details><summary>Uncertain matches (${d.uncertain.length})</summary>${table([{ label: "Key" }, { label: "Reason" }], d.uncertain.slice(0, 200).map((u) => `<tr><td class="mono small">${esc(u.globalId || u.key)}</td><td>${esc(u.reason)}</td></tr>`))}</details>` : ""}`;
    }
    const ts = P.tsInfo;
    const tsHTML = `<p class="muted">Attach operational metadata (sensor / meter / asset time-series references) as CSV with the columns <span class="mono">globalId, timeseriesId</span> and optionally <span class="mono">observedProperty, unit, storedAt</span>. Only references are stored in the graph; the time-series values stay in the external database. Exported with the Digital-twin profile (Brick ref:TimeseriesReference when Brick is on).</p>
      <button class="btn sm primary" data-act="ts-load">Attach CSV…</button>${ts ? ` <span class="muted small">${esc(ts.name)} · sha256 ${esc(ts.sha.slice(0, 12))}… · ${ts.rows} rows · ${ts.matched} matched · ${ts.unmatched} unmatched GlobalIds</span> <button class="btn sm ghost" data-act="ts-clear">Remove</button>` : ""}`;
    const b = P.bench;
    const benchHTML = b ? table([{ label: "Step" }, { label: "Result" }, { label: "ms", num: true }], b.rows.map((r) => `<tr><td>${esc(r.step)}</td><td class="muted">${esc(r.detail || "")}</td><td class="num">${r.ms.toFixed(1)}</td></tr>`), { max: 280 }) + `<div class="muted small">${esc(b.env)}</div>` : "";
    return `<div class="grid-2">
        ${card("Version comparison", cmp)}
        <div>
          ${card("Operational data (digital twin)", tsHTML)}
          ${card("Machine-learning dataset", `<p class="muted">Node / edge indices, edge types, categorical indices, numeric property features (SI-converted where the unit scale is known) with z-score metadata and missing masks, and the graph-index ↔ GlobalId mapping. No target labels are created.</p><div class="field-row"><div class="field"><label>Profile</label><select data-ml="profile">${KG.Profiles.PROFILES.map((p) => `<option value="${p.id}" ${P.ml.profile === p.id ? "selected" : ""}>${esc(p.short)}</option>`).join("")}</select></div><div class="field"><label>Min. feature coverage</label><input type="number" min="0" max="1" step="0.01" data-ml="minCoverage" value="${P.ml.minCoverage}"/></div></div><button class="btn sm primary" data-act="exp" data-v="ml">Export dataset (.zip)</button>`, ' style="margin-top:12px"')}
          ${card("Material passport", `<p class="muted">Components with material layers / constituents / profiles, thickness and fractions, explicit quantities with units, material properties, IFC-derived mass where density and volume are both given, classification and GlobalId. Nothing is estimated.</p><button class="btn sm primary" data-act="passport">Export material passport (JSON)</button>`, ' style="margin-top:12px"')}
          ${card("Benchmark", `<p class="muted">Times conversion steps, RDF / LPG serialisation per profile, analytics and SPARQL templates on this model in this browser.</p><button class="btn sm primary" data-act="bench">Run benchmark</button>${b ? ` <button class="btn sm" data-act="bench-json">Download JSON</button>` : ""}${benchHTML}`, ' style="margin-top:12px"')}
          ${card("Multi-model federation", `<p class="muted">Not implemented in this version. The identity policy is prepared for it (source-scoped ids and per-file IRI bases, so equal GlobalIds in different files never merge), but loading several models into one workspace, coordinate alignment and cross-model links are not available. Compare versions above or export each model separately.</p>`, ' style="margin-top:12px"')}
        </div>
      </div>`;
  }
  async function loadCompare() {
    const f = await pickFile(".ifc,.ifczip,.zip");
    if (!f) return;
    busy("Reading and converting " + f.name + "…");
    try {
      const data = await App().readFile(f);
      const step = new KG.Step.StepFile(data.text);
      await step.index();
      const hash = await KG.Prov.sha256Hex(data.bytes);
      const other = await KG.Model.buildFromIFC(step, { fileName: data.name, fileSize: data.size, sourceHash: hash, enrich: P.model.enrichSettings, modelKey: "m2" });
      P.compareModel = other;
      const [A, B] = P.compareDirection === "current-is-old" ? [P.model, other] : [other, P.model];
      P.compare = KG.Compare.diff(A, B);
      App().toast(`Compared: ${P.compare.summary.added} added, ${P.compare.summary.removed} removed, ${P.compare.summary.modified} modified`, 5000);
    } catch (e) {
      console.error(e);
      App().toast("Comparison failed: " + e.message, 6000);
    }
    App().renderDrawer();
  }
  async function loadTimeseries() {
    const f = await pickFile(".csv,.txt");
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    const rows = parseCSV(text);
    const head = rows.shift()?.map((h) => h.trim()) || [];
    const col = (n) => head.findIndex((h) => h.toLowerCase() === n.toLowerCase());
    const gi = col("globalId"), ti = col("timeseriesId");
    if (gi < 0 || ti < 0) { App().toast("CSV needs the columns globalId and timeseriesId.", 6000); return; }
    const byGuid = new Map([...P.model.nodes.values()].filter((n) => n.guid).map((n) => [n.guid, n.id]));
    const sha = await KG.Prov.sha256Hex(bytes);
    const out = [];
    let unmatched = 0;
    for (const r of rows) {
      if (!r[gi]) continue;
      const id = byGuid.get(r[gi].trim());
      if (!id) { unmatched++; continue; }
      out.push({ node: id, timeseriesId: r[ti].trim(), observedProperty: r[col("observedProperty")] || "", unit: r[col("unit")] || "", storedAt: r[col("storedAt")] || "", dataset: f.name, datasetHash: sha });
    }
    P.timeseries = out;
    P.tsInfo = { name: f.name, sha, rows: rows.filter((r) => r[gi]).length, matched: out.length, unmatched };
    invalidate();
    App().renderDrawer();
  }
  function parseCSV(t) {
    const rows = [];
    let row = [], cur = "", q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(cur); cur = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && t[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    return rows.filter((r) => r.some((x) => x !== ""));
  }
  function materialPassport() {
    const m = P.model;
    const comps = [];
    const mats = new Map();
    for (const n of m.nodes.values()) {
      if (n.kind !== "Element") continue;
      const list = n.materials?.length ? n.materials : n.materialsInherited || [];
      const q = [];
      for (const ps of m.propertySets(n)) if (ps.kind === "Q") for (const p of ps.props) if (typeof p.value === "number") q.push({ name: p.name, set: ps.name, value: p.value, unit: p.unit || null, qudt: p.unitQudt || null, unitSource: p.unitSource || null, source: "IFC quantity (" + ps.name + ")" });
      if (!list.length && !q.length) continue;
      comps.push({
        globalId: n.guid, stepId: n.ifcId, ifcClass: n.cls, name: n.label, type: n.typeId ? m.nodes.get(n.typeId)?.label : null, storey: n.storey ? m.nodes.get(n.storey)?.label : null,
        classification: (n.classRefs || []).map((c) => m.nodes.get(c)?.label),
        materialSource: n.materials?.length ? "element (IfcRelAssociatesMaterial)" : list.length ? "type object (inherited)" : null,
        materials: list.map((x) => ({ material: m.nodes.get(x.id)?.label, materialStepId: m.nodes.get(x.id)?.ifcId, layer: x.layer ?? null, thickness: x.thickness ?? null, thicknessUnit: x.thickness != null ? m.meta.units.LENGTHUNIT || null : null, fraction: x.fraction ?? null, constituent: x.constituent || null, profile: x.profile || null, set: x.setName || null })),
        quantities: q,
        derivedMass: n.derivedMass ? { valueKg: n.derivedMass.value, method: n.derivedMass.method, provenance: "derived from explicit IFC volume and material density" } : null,
      });
      for (const x of list) {
        const mn = m.nodes.get(x.id);
        if (!mn) continue;
        if (!mats.has(mn.id)) mats.set(mn.id, { material: mn.label, stepId: mn.ifcId, category: mn.category || null, massDensity: mn.massDensity || null, properties: Object.fromEntries(m.propertySets(mn).flatMap((ps) => ps.props.map((p) => [ps.name + "." + p.name, p.unit ? `${p.value} ${p.unit}` : p.value]))), components: 0 });
        mats.get(mn.id).components++;
      }
    }
    return { format: "bim2kg-material-passport", formatVersion: 1, generator: `BIM2KnowledgeGraph ${KG.Vocab.VERSION}`, source: { file: m.meta.fileName, sha256: m.meta.sourceHash, schema: m.meta.schema }, note: "Only information present in the IFC file. No densities, environmental impacts or recovery rates are assumed.", materials: [...mats.values()], components: comps };
  }
  async function runBenchmark() {
    const m = P.model;
    const rows = [];
    const time = async (step, fn) => { const t0 = performance.now(); const detail = await fn(); rows.push({ step, detail, ms: performance.now() - t0 }); };
    rows.push({ step: "IFC index + model build (at load)", detail: `${(m.meta.fileSize / 1e6).toFixed(2)} MB · ${m.meta.entityCount?.toLocaleString()} STEP instances · ${m.nodes.size.toLocaleString()} nodes · ${m.edges.length.toLocaleString()} edges`, ms: m.meta.timings?.indexAndBuildMs || m.meta.loadMs || 0 });
    for (const p of ["full", "semantic", "spatial", "systems"]) {
      let ds;
      await time(`RDF dataset · ${p}`, () => { ds = KG.RDF.buildDataset(m, { ...datasetOpts(), profile: p }); return `${ds.stats.quads.toLocaleString()} quads`; });
      await time(`Turtle · ${p}`, () => `${(KG.RDF.serialize(ds, "ttl").length / 1e6).toFixed(2)} MB`);
      await time(`LPG GraphML · ${p}`, () => { const l = KG.Export.buildLPG(m, { ...datasetOpts(), profile: p }); return `${(KG.Export.lpgGraphML(l).length / 1e6).toFixed(2)} MB`; });
    }
    await time("Analytics (current view)", () => { const a = KG.Analytics.analyze(App().state.graph); return `${a.n} nodes, ${a.m} edges`; });
    try {
      let s;
      await time("SPARQL store (full profile)", async () => { s = await KG.Sparql.createStore(m, { ...datasetOpts(), profile: "full" }); return `${s.size.toLocaleString()} quads`; });
      for (const t of KG.Sparql.templates(m)) await time(`SPARQL · ${t.title}`, () => { const r = KG.Sparql.run(s, t.query); return r.ok ? `${r.rows?.length ?? r.value} rows` : "error"; });
    } catch (e) { rows.push({ step: "SPARQL", detail: "engine unavailable: " + e.message, ms: 0 }); }
    const mem = performance.memory ? `JS heap ${(performance.memory.usedJSHeapSize / 1e6).toFixed(0)} MB (Chromium only)` : "peak memory not measurable in this browser";
    P.bench = { file: m.meta.fileName, sha256: m.meta.sourceHash, at: new Date().toISOString(), env: `${navigator.userAgent} · ${navigator.hardwareConcurrency || "?"} cores · ${mem}`, rows };
  }

  // ═════════════════════════ exports ═════════════════════════
  async function exportGraph(kind, ids) {
    const m = P.model;
    const X = KG.Export;
    const opts = datasetOpts(ids);
    const tag = `${slug()}_${opts.profile}${ids ? "_view" : ""}`;
    if (kind.startsWith("rdf:")) {
      const f = kind.slice(4);
      const ds = KG.RDF.buildDataset(m, opts);
      X.download(`${tag}.${KG.RDF.FORMATS[f].ext}`, KG.RDF.serialize(ds, f), KG.RDF.FORMATS[f].mime);
      if (ds.warnings.length) App().toast(ds.warnings.join(" "), 6000);
      return;
    }
    if (kind.startsWith("ifcowl:")) {
      const f = kind.slice(7);
      busy("Converting every STEP instance to ifcOWL…");
      try {
        const ds = await KG.IfcOwl.convert(m, { base: P.exp.base ? P.exp.base.replace(/\/?$/, "/") + "ifcowl/" : undefined });
        P.ifcowl = { stats: ds.stats, warnings: ds.warnings, schema: KG.IfcOwl.schemaKey(m.meta.schema) };
        X.download(`${slug()}_ifcowl.${KG.RDF.FORMATS[f].ext}`, KG.RDF.serialize(ds, f), KG.RDF.FORMATS[f].mime);
        App().toast(`ifcOWL: ${ds.stats.instances.toLocaleString()} instances, ${ds.quads.length.toLocaleString()} triples${ds.warnings.length ? " · " + ds.warnings.join(" ") : ""}`, 6000);
      } catch (e) { App().toast(e.message, 7000); }
      return;
    }
    if (kind.startsWith("lpg:")) {
      const f = kind.slice(4);
      const lpg = X.buildLPG(m, opts);
      if (f === "graphml") X.download(`${tag}.graphml`, X.lpgGraphML(lpg), "application/xml");
      else if (f === "gexf") X.download(`${tag}.gexf`, X.lpgGEXF(lpg), "application/xml");
      else if (f === "json") X.download(`${tag}.json`, X.lpgJSON(lpg), "application/json");
      else if (f === "cypher") X.download(`${tag}.cypher`, X.lpgCypher(lpg), "text/plain");
      else if (f === "csv") {
        const c = X.lpgCSV(lpg);
        X.download(`${tag}_nodes.csv`, c.nodes, "text/csv");
        setTimeout(() => X.download(`${tag}_edges.csv`, c.edges, "text/csv"), 400);
      }
      return;
    }
    switch (kind) {
      case "vocab": X.download("bim2kg-vocabulary.ttl", KG.RDF.vocabularyTurtle(), "text/turtle"); return;
      case "shapes": X.download("bim2kg-shapes.ttl", KG.Shapes.toTurtle(), "text/turtle"); return;
      case "validation": X.download(`${slug()}_validation.json`, JSON.stringify(validationReport(), null, 1), "application/json"); return;
      case "ml": {
        await loadJSZip();
        const r = KG.ML.build(m, { ...opts, profile: P.ml.profile, minCoverage: P.ml.minCoverage });
        const zip = new JSZip();
        for (const [n, c] of Object.entries(r.files)) zip.file(n, c);
        X.download(`${slug()}_ml_${P.ml.profile}.zip`, await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), "application/zip");
        return;
      }
      case "package": await exportPackage(ids); return;
    }
  }
  async function exportPackage(ids) {
    const m = P.model;
    const X = KG.Export;
    busy("Building export package…");
    await loadJSZip();
    const opts = datasetOpts(ids);
    const zip = new JSZip();
    const ds = KG.RDF.buildDataset(m, opts);
    const stats = {};
    for (const f of ["ttl", "jsonld", "trig"]) {
      const t0 = performance.now();
      const txt = KG.RDF.serialize(ds, f);
      zip.file(`graph/graph.${KG.RDF.FORMATS[f].ext}`, txt);
      stats[f] = { bytes: txt.length, ms: performance.now() - t0 };
    }
    const lpg = X.buildLPG(m, opts);
    const csv = X.lpgCSV(lpg);
    zip.file("graph/graph.graphml", X.lpgGraphML(lpg));
    zip.file("graph/nodes.csv", csv.nodes);
    zip.file("graph/edges.csv", csv.edges);
    zip.file("graph/graph.json", X.lpgJSON(lpg));
    if (!P.validation || P.validation.profile !== opts.profile) await runValidation();
    const counts = KG.RDF.distinctCounts(ds);
    const kinds = {}, preds = {}, origins = {};
    for (const id of ds.selection.nodes) { const k = m.nodes.get(id).kind; kinds[k] = (kinds[k] || 0) + 1; }
    for (const e of ds.selection.edges.concat(ds.selection.extraEdges)) { preds[e.pred] = (preds[e.pred] || 0) + 1; origins[e.origin] = (origins[e.origin] || 0) + 1; }
    const meta = {
      generator: "BIM2KnowledgeGraph", converterVersion: KG.Vocab.VERSION, mappingVersion: KG.Vocab.MAPPING_VERSION, createdAt: new Date().toISOString(),
      source: { file: m.meta.fileName, sha256: m.meta.sourceHash, bytes: m.meta.fileSize, schema: m.meta.schema, mvd: m.meta.header?.mvd || "", application: m.meta.application || "", included: P.includeIFC },
      profile: { id: ds.selection.profile.id, title: ds.selection.profile.title, description: ds.selection.profile.desc, omitted: ds.selection.profile.omitted, restrictedToVisible: !!ids },
      options: { ontologies: ds.ontologies, includeDerived: opts.includeDerived, includeCandidates: opts.includeCandidates, namedGraphs: opts.namedGraphs, statementProvenance: opts.statementProvenance, base: ds.base, enrichment: m.meta.enrichment?.settings, robot: opts.robot },
      namedGraphs: Object.fromEntries(Object.entries(ds.graphs).map(([k, v]) => [k, v.v])),
      files: { "graph/graph.ttl": "RDF Turtle (named graphs merged)", "graph/graph.jsonld": "JSON-LD", "graph/graph.trig": "TriG with named graphs", "graph/graph.graphml": "labelled property graph", "graph/nodes.csv": "LPG nodes", "graph/edges.csv": "LPG relationships with provenance", "graph/graph.json": "LPG JSON", "mapping.json": "ontology mapping details", "validation.json": "export validation and SHACL results", "warnings.json": "conversion and mapping warnings", "statistics.json": "graph statistics", "ontology/bim2kg-vocabulary.ttl": "vocabulary of b2kg: terms", "ontology/bim2kg-shapes.ttl": "SHACL shapes" },
      serialisation: stats,
    };
    const cov = coverage();
    zip.file("metadata.json", JSON.stringify(meta, null, 1));
    zip.file("mapping.json", JSON.stringify({ ontologies: KG.Vocab.ONTOLOGIES.filter((o) => ds.ontologies.includes(o.id)).map((o) => ({ id: o.id, name: o.name, namespace: o.ns, description: o.desc })), ifcowl: KG.Vocab.ifcowlFor(m.meta.schema), classes: cov.rows.map((r) => ({ ifcClass: r.cls, count: r.count, ifcOWL: r.ifcowl, bot: r.bot, beo: r.beo, brick: r.brick, s4bldg: r.s4bldg })), predicates: ds.mapping.predicates, unmapped: ds.mapping.unmapped, ifcowlMissing: ds.mapping.ifcowlMissing, relationships: Object.fromEntries(Object.entries(KG.Schema.REL).map(([k, v]) => [KG.Schema.canonical(k), KG.Schema.PRED[v.pred]?.rdf])) }, null, 1));
    zip.file("validation.json", JSON.stringify(validationReport(), null, 1));
    zip.file("warnings.json", JSON.stringify({ dataset: ds.warnings, conversion: m.meta.conversion, limitations: App().state.health.checks.filter((c) => c.kind === "limitation" && c.failed).map((c) => ({ title: c.title, description: c.description, count: c.failed })) }, null, 1));
    zip.file("statistics.json", JSON.stringify({ rdf: { ...counts, byGraph: ds.stats.byGraph }, lpg: { nodes: lpg.nodes.length, edges: lpg.edges.length }, nodesByKind: kinds, edgesByPredicate: preds, edgesByOrigin: origins, model: m.meta.counts }, null, 1));
    zip.file("ontology/bim2kg-vocabulary.ttl", KG.RDF.vocabularyTurtle());
    zip.file("ontology/bim2kg-shapes.ttl", KG.Shapes.toTurtle());
    zip.file("README.txt", `BIM2KnowledgeGraph ${KG.Vocab.VERSION} export package\nSource: ${m.meta.fileName} (SHA-256 ${m.meta.sourceHash})\nProfile: ${ds.selection.profile.title}\n\nSee metadata.json for options, omitted information and file list. The source IFC file is ${P.includeIFC ? "included in source/" : "not included (only its fingerprint)"}.\n`);
    if (P.includeIFC && App().state.sourceBytes) zip.file("source/" + m.meta.fileName, App().state.sourceBytes);
    X.download(`${slug()}_${opts.profile}_package.zip`, await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), "application/zip");
    App().toast("Export package ready.");
  }

  // ═════════════════════════ actions ═════════════════════════
  async function act(a, el) {
    const v = el.dataset.v;
    const A = App();
    switch (a) {
      case "exp": await exportGraph(v, null); break;
      case "open-ontologies": A.openDrawer("ontologies"); break;
      case "nl-ask": P.sparql.nl = $("nlInput").value; await ask(); break;
      case "nl-ex": P.sparql.nl = v; await ask(); break;
      case "ai-test": {
        const ai = P.sparql.ai;
        ai.busy = true;
        A.renderDrawer();
        try { ai.status = await KG.NLQ.ai.listModels(aiCfg(ai)); }
        catch (e) { ai.status = { ok: false, message: e.message }; }
        ai.busy = false;
        if (ai.status.ok) ai.models[ai.provider] = ai.status.models;
        A.renderDrawer();
        break;
      }
      case "sq-run": await runSparql(); break;
      case "sq-prefixes": P.sparql.query = Object.entries(KG.Vocab.NS).map(([p, n]) => `PREFIX ${p}: <${n}>`).join("\n") + "\n\n" + ($("sparqlText")?.value || P.sparql.query).replace(/^PREFIX[^\n]*\n/gim, ""); A.renderDrawer(); break;
      case "sq-csv": KG.Export.download(`${slug()}_sparql.csv`, KG.Sparql.toCSV(P.sparql.result), "text/csv"); break;
      case "sq-json": KG.Export.download(`${slug()}_sparql.srj`, KG.Sparql.toJSON(P.sparql.result), "application/sparql-results+json"); break;
      case "sq-status": {
        // keep unsaved editor text across the re-render
        const ta = $("sparqlText");
        if (ta) P.sparql.query = ta.value;
        P.sparql.statusFilter = P.sparql.statusFilter === v ? null : v;
        A.renderDrawer();
        break;
      }
      case "sq-graph": {
        const ids = new Set();
        const s = P.sparql.session;
        const sf = P.sparql.result.vars?.includes("status") ? P.sparql.statusFilter : null;
        for (const row of P.sparql.result.rows) if (!sf || row.status?.value === sf) for (const t of Object.values(row)) if (t?.type === "NamedNode" && s.back.has(t.value)) ids.add(s.back.get(t.value));
        if (!ids.size) { A.toast("The results contain no graph nodes."); break; }
        A.showSubgraph(ids, `SPARQL result: ${ids.size} graph nodes.`, ids);
        break;
      }
      case "val-run": busy("Validating exports and running SHACL…"); try { await runValidation(); A.toast("Validation finished."); } catch (e) { A.toast("Validation failed: " + e.message, 6000); } A.renderDrawer(); break;
      case "shacl-load": try { await loadCustomShapes(); } catch (e) { A.toast("Could not load shapes: " + e.message, 6000); } A.renderDrawer(); break;
      case "shacl-rerun": busy("Running your SHACL shapes…"); runCustomShapes(await KG.Sparql.engine(), KG.RDF.buildDataset(P.model, datasetOpts())); A.toast("Done."); A.renderDrawer(); break;
      case "shacl-clear": P.customShapes = null; A.renderDrawer(); break;
      case "ids-load": case "ids-sample": {
        try {
          let text, name, bytes;
          if (a === "ids-sample") {
            const res = await fetch("samples/sample-building-handover.ids");
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            text = await res.text();
            name = "sample-building-handover.ids";
            bytes = text.length;
          } else {
            const f = await pickFile(".ids,.xml");
            if (!f) break;
            text = await f.text();
            name = f.name;
            bytes = f.size;
          }
          busy("Checking the model against the IDS…");
          await loadExchange(text, name, bytes);
          const r = P.exchange.result;
          A.toast(r ? `IDS checked: ${r.summary.passed} of ${r.summary.specifications} specifications met.` : P.exchange.error, 5000);
        } catch (e) { A.toast("Could not load the IDS: " + e.message, 7000); }
        A.renderDrawer();
        break;
      }
      case "ids-run": runExchange(); A.toast(P.exchange?.error || "IDS checked again."); A.renderDrawer(); break;
      case "ids-clear": P.exchange = null; A.renderDrawer(); break;
      case "ids-show": case "ids-missing": case "ids-scope": {
        const x = P.exchange;
        if (!x?.result) break;
        const toNode = (id) => x.scope.nodeOf.get(id);
        let ids, title;
        if (a === "ids-scope") { ids = new Set(x.scope.nodes); title = `Exchange graph “${x.doc.info.title || x.name}”: ${x.scope.inScope.size} objects in the exchange and the nodes their requirements refer to.`; }
        else {
          const specs = a === "ids-show" ? [x.result.specs[+v]] : x.result.specs;
          ids = new Set(specs.flatMap((s) => (s.cardinality === "prohibited" ? s.applicable : s.failures.map((f) => f.id))).map(toNode).filter(Boolean));
          title = a === "ids-show" ? `IDS “${specs[0].name}”: ${ids.size} objects that do not meet it.` : `IDS “${x.doc.info.title || x.name}”: ${ids.size} objects with missing or wrong information.`;
        }
        if (!ids.size) { A.toast("No graph nodes to show."); break; }
        A.showSubgraph(ids, title, ids);
        break;
      }
      case "ids-csv": KG.Export.download(`${slug()}_ids_report.csv`, KG.Export.toCSV(KG.IDS.reportRows(P.exchange.result, P.exchange.doc)), "text/csv"); break;
      case "ids-json": KG.Export.download(`${slug()}_ids_report.json`, JSON.stringify(exchangeReport(), null, 1), "application/json"); break;
      case "ids-scope-csv": KG.Export.download(`${slug()}_exchange_scope.csv`, KG.Export.toCSV(KG.IDS.scopeRows(P.model, P.exchange.scope)), "text/csv"); break;
      case "ids-exp": exportExchange(v); break;
      case "shacl-report": {
        const ox = await KG.Sparql.engine();
        const r = new KG.SHACL.Validator(ox, KG.SHACL.TermGraph.fromDataset(KG.RDF.buildDataset(P.model, datasetOpts())), KG.SHACL.graphFromText(ox, P.customShapes.text, "text/turtle")).validate();
        KG.Export.download(`${slug()}_shacl_report.nt`, KG.SHACL.reportNTriples(r), "application/n-triples");
        break;
      }
      case "val-csv": {
        const r = validationReport();
        const rows = r.ifcQuality.flatMap((c) => (c.affected.length ? c.affected : [{}]).map((x) => ({ check: c.title, kind: c.kind, severity: c.severity, failed: c.failed, population: c.population, nodeId: x.id || "", globalId: x.globalId || "", ifcClass: x.ifcClass || "" })));
        if (P.validation) for (const x of P.validation.shacl.results) rows.push({ check: "SHACL " + x.shape, kind: "rdf", severity: x.severity, failed: "", population: "", nodeId: x.focus, globalId: "", ifcClass: x.component });
        KG.Export.download(`${slug()}_validation_findings.csv`, KG.Export.toCSV(rows), "text/csv");
        break;
      }
      case "enrich-run": rerunEnrichment(); break;
      case "adj-eval": P.adjEval = KG.Enrich.evaluateAdjacency(P.model, P.model.enrichSettings?.params?.["R-SB-GEOM"]); A.renderDrawer(); break;
      case "contacts-run": await runContacts(); break;
      case "open-3d": A.toggleViewer(); break;
      case "route": {
        const from = $("routeFrom").value, to = $("routeTo").value;
        const allowed = $("routeUnknown").checked ? ["accessible", "unknown"] : ["accessible"];
        const nav = KG.Profiles.navigation(P.model, A.state.settings.robot);
        P.route = { from, to, allowed, path: KG.Profiles.route(nav, from, to, new Set(allowed)) };
        A.renderDrawer();
        if (P.route.path) A.showSubgraph(new Set(P.route.path.map((x) => x.node).concat(P.route.path.map((x) => x.via?.via).filter(Boolean))), `Robot route ${P.model.nodes.get(from)?.label} → ${P.model.nodes.get(to)?.label}: ${P.route.path.length - 1} transitions (hops).`, new Set([from, to]));
        break;
      }
      case "lens-nav": A.setLens("navigation"); break;
      case "cmp-load": await loadCompare(); break;
      case "cmp-json": KG.Export.download(`${slug()}_comparison.json`, JSON.stringify(P.compare, null, 1), "application/json"); break;
      case "cmp-csv": KG.Export.download(`${slug()}_comparison.csv`, KG.Export.toCSV(KG.Compare.toCSVRows(P.compare)), "text/csv"); break;
      case "cmp-mark":
      case "cmp-graph": {
        const cur = P.compareDirection === "current-is-old" ? "a" : "b";
        const ids = new Set(P.compare.modified.map((x) => x[cur]));
        for (const n of cur === "a" ? P.compare.removed : P.compare.added) ids.add(n.id);
        if (a === "cmp-graph") A.showSubgraph(ids, `Changed elements (${ids.size}) in the loaded version.`, ids);
        else {
          A.renderer.marked = new Set(A.state.graph.nodes.filter((n) => ids.has(n.ref) || n.members?.some((x) => ids.has(x))).map((n) => n.id));
          A.renderer.redraw();
          A.toast(`${A.renderer.marked.size} nodes in the current view marked.`);
        }
        break;
      }
      case "ts-load": await loadTimeseries(); break;
      case "ts-clear": P.timeseries = []; P.tsInfo = null; invalidate(); A.renderDrawer(); break;
      case "passport": KG.Export.download(`${slug()}_material_passport.json`, JSON.stringify(materialPassport(), null, 1), "application/json"); break;
      case "bench": busy("Running benchmark…"); await runBenchmark(); A.toast("Benchmark finished."); A.renderDrawer(); break;
      case "bench-json": KG.Export.download(`${slug()}_benchmark.json`, JSON.stringify(P.bench, null, 1), "application/json"); break;
    }
  }

  // input changes inside the drawer (delegated once)
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (!t.closest || !t.closest("#drawerBody")) return;
    if (t.dataset.expOpt) {
      const k = t.dataset.expOpt;
      setExportOption(k, t.type === "checkbox" ? t.checked : t.value.trim());
      App().renderDrawer();
    } else if (t.dataset.onto) {
      if (t.checked) P.exp.ontologies.add(t.dataset.onto);
      else P.exp.ontologies.delete(t.dataset.onto);
      invalidate();
      App().renderDrawer();
    } else if (t.id === "sqTpl" && t.value !== "") {
      P.sparql.query = KG.Sparql.templates(P.model)[+t.value].query;
      App().renderDrawer();
    } else if (t.id === "sqProfile") {
      P.sparql.profile = t.value;
      P.sparql.session = null;
      App().renderDrawer();
    } else if (t.dataset.rule) {
      const m = P.model;
      m.enrichSettings = m.enrichSettings || KG.Enrich.defaults();
      m.enrichSettings.enabled[t.dataset.rule] = t.checked;
    } else if (t.dataset.rparam) {
      const m = P.model;
      m.enrichSettings = m.enrichSettings || KG.Enrich.defaults();
      (m.enrichSettings.params[t.dataset.rparam] = m.enrichSettings.params[t.dataset.rparam] || {})[t.dataset.k] = +t.value;
    } else if (t.dataset.cparam) {
      P.contactOpts[t.dataset.cparam] = t.type === "number" ? +t.value : t.value;
    } else if (t.dataset.ai) {
      const ai = P.sparql.ai;
      const f = t.dataset.ai;
      if (f === "provider") { ai.provider = t.value; ai.status = null; }
      else if (f === "endpoint" || f === "model" || f === "key") { ai.cfg[ai.provider][f] = t.value.trim(); ai.status = null; }
      else ai[f] = t.checked;
      saveAI(ai);
      App().renderDrawer();
    } else if (t.dataset.ml) {
      P.ml[t.dataset.ml] = t.type === "number" ? +t.value : t.value;
    } else if (t.dataset.cmpdir !== undefined) {
      P.compareDirection = t.value;
      if (P.compareModel) {
        const [A, B] = P.compareDirection === "current-is-old" ? [P.model, P.compareModel] : [P.compareModel, P.model];
        P.compare = KG.Compare.diff(A, B);
      }
      App().renderDrawer();
    }
  });

  KG.Panels = { onModel, onViewer, render, act, exportOptions, setExportOption, exportGraph, setRobot, runValidation, validationReport, materialPassport, state: P };
})((window.KG = window.KG || {}));
