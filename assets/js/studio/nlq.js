/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * nlq.js — natural-language questions → SPARQL, entirely local and rule-based.
 * A question is matched against a small set of patterns; names of storeys,
 * classes, materials, systems and elements are resolved against the loaded
 * model. The generated query is always shown and executed on the real graph.
 * Unmatched questions and unresolved names are reported, never guessed.
 * Optional AI translator for other questions: Claude, OpenAI, Gemini or any OpenAI-compatible
 * endpoint, with the user's own key and any model name.
 */
(function (KG) {
  "use strict";
  const S = KG.Schema;

  const CLASS_WORDS = [
    [/\bwalls?\b/, ["IfcWall", "IfcWallStandardCase", "IfcWallElementedCase"]],
    [/\bdoors?\b/, ["IfcDoor", "IfcDoorStandardCase"]],
    [/\bwindows?\b/, ["IfcWindow", "IfcWindowStandardCase"]],
    [/\bslabs?\b/, ["IfcSlab", "IfcSlabStandardCase"]],
    [/\bcolumns?\b/, ["IfcColumn", "IfcColumnStandardCase"]],
    [/\bbeams?\b/, ["IfcBeam", "IfcBeamStandardCase"]],
    [/\bstairs?\b|\bstaircases?\b/, ["IfcStair", "IfcStairFlight"]],
    [/\broofs?\b/, ["IfcRoof"]],
    [/\b(rooms?|spaces?)\b/, ["IfcSpace"]],
    [/\bpipes?\b/, ["IfcPipeSegment", "IfcPipeFitting"]],
    [/\bducts?\b/, ["IfcDuctSegment", "IfcDuctFitting"]],
    [/\bsensors?\b/, ["IfcSensor"]],
    [/\bpumps?\b/, ["IfcPump"]],
    [/\bfans?\b/, ["IfcFan"]],
    [/\bvalves?\b/, ["IfcValve"]],
    [/\b(furniture|furnishings?)\b/, ["IfcFurniture", "IfcFurnishingElement", "IfcSystemFurnitureElement"]],
    [/\bcoverings?\b|\bceilings?\b/, ["IfcCovering"]],
    [/\brailings?\b/, ["IfcRailing"]],
    [/\b(elevators?|lifts?)\b/, ["IfcTransportElement"]],
    [/\b(air terminals?|diffusers?)\b/, ["IfcAirTerminal"]],
    [/\b(lights?|luminaires?|light fixtures?)\b/, ["IfcLightFixture", "IfcLamp"]],
    [/\bmembers?\b/, ["IfcMember", "IfcMemberStandardCase"]],
    [/\bplates?\b/, ["IfcPlate", "IfcPlateStandardCase"]],
    [/\bfootings?\b/, ["IfcFooting"]],
    [/\bopenings?\b/, ["IfcOpeningElement", "IfcOpeningStandardCase"]],
    [/\bproxies\b|\bproxy\b/, ["IfcBuildingElementProxy"]],
  ];
  const ORD = { first: 1, "1st": 1, second: 2, "2nd": 2, third: 3, "3rd": 3, fourth: 4, "4th": 4, fifth: 5, "5th": 5, sixth: 6, "6th": 6, seventh: 7, "7th": 7, eighth: 8, "8th": 8, ninth: 9, "9th": 9, tenth: 10, "10th": 10 };
  const lit = (s) => '"' + String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  function findClasses(text) {
    for (const [re, classes] of CLASS_WORDS) if (re.test(text)) return { word: re.exec(text)[0], classes };
    return null;
  }
  /** Storey by name, or by ordinal / "ground" relative to elevation 0. Returns { node, note } or { error }. */
  function findStorey(m, text) {
    const storeys = m.storeys.map((id) => m.nodes.get(id));
    if (!storeys.length) return { error: "The model has no IfcBuildingStorey." };
    const t = norm(text);
    const byName = storeys.filter((s) => s.label && t.includes(norm(s.label)) && norm(s.label).length > 1).sort((a, b) => norm(b.label).length - norm(a.label).length)[0];
    if (byName) return { node: byName, note: `storey “${byName.label}” matched by name` };
    const base = storeys.findIndex((s) => typeof s.elevation === "number" && s.elevation >= -1e-6);
    const b0 = base < 0 ? 0 : base;
    if (/\b(ground|entrance)\b/.test(t) || /\b(level|floor|storey|story)\s+0\b/.test(t)) return { node: storeys[b0], note: `“ground floor” interpreted as the lowest storey at or above elevation 0: “${storeys[b0].label}”` };
    if (/\bbasement\b/.test(t)) return b0 > 0 ? { node: storeys[b0 - 1], note: `“basement” interpreted as the storey below “${storeys[b0].label}”: “${storeys[b0 - 1].label}”` } : { error: "No storey below elevation 0 in this model." };
    if (/\b(top|highest|upper ?most)\s+(floor|storey|story|level)\b/.test(t)) return { node: storeys[storeys.length - 1], note: `“top floor” = highest storey by elevation: “${storeys[storeys.length - 1].label}”` };
    const om = /\b(first|1st|second|2nd|third|3rd|fourth|4th|fifth|5th|sixth|6th|seventh|7th|eighth|8th|ninth|9th|tenth|10th)\b\s+(floor|storey|story|level)/.exec(t) || /\b(floor|storey|story|level)\s+(\d+)\b/.exec(t);
    if (om) {
      const k = ORD[om[1]] || +om[2];
      const idx = b0 + k - 1;
      if (idx >= storeys.length || idx < 0) return { error: `The model has ${storeys.length} storeys; “${om[0]}” does not exist.` };
      return { node: storeys[idx], note: `“${om[0]}” interpreted by counting storeys upward from “${storeys[b0].label}” (1st = lowest storey at or above elevation 0): “${storeys[idx].label}”. In some conventions the first floor is the one above the ground floor.` };
    }
    return null;
  }
  function findNode(m, text, pred) {
    const t = norm(text);
    if (!t) return [];
    const cands = [...m.nodes.values()].filter(pred);
    const exact = cands.filter((n) => [n.label, n.name, n.tag, n.guid, n.longName].some((v) => v && norm(v) === t));
    if (exact.length) return exact;
    return cands.filter((n) => [n.label, n.name, n.tag, n.longName].some((v) => v && norm(v).includes(t)));
  }
  const values = (vs) => "VALUES ?_in { " + vs.map(lit).join(" ") + " }";

  // ── Compositional planner ──────────────────────────────────────────────
  // A question is reduced to slots; any combination of slots compiles to one SPARQL query
  // over the L0 graph (property-set nodes), so property conditions see type properties too.
  const UNIT = {
    mm: ["L", 1e-3], cm: ["L", 1e-2], m: ["L", 1], km: ["L", 1e3], metre: ["L", 1], meter: ["L", 1], metres: ["L", 1], meters: ["L", 1],
    mm2: ["A", 1e-6], cm2: ["A", 1e-4], m2: ["A", 1], "m²": ["A", 1], sqm: ["A", 1], "square metres": ["A", 1], "square meters": ["A", 1],
    m3: ["V", 1], "m³": ["V", 1], "cubic metres": ["V", 1], "cubic meters": ["V", 1], l: ["V", 1e-3], litres: ["V", 1e-3],
    kg: ["M", 1], g: ["M", 1e-3], t: ["M", 1e3], tonnes: ["M", 1e3],
    w: ["P", 1], kw: ["P", 1e3],
  };
  const DIM = { LENGTHUNIT: "L", AREAUNIT: "A", VOLUMEUNIT: "V", MASSUNIT: "M", POWERUNIT: "P" };
  const DIM_NAME = { L: "length", A: "area", V: "volume", M: "mass", P: "power" };
  const OPS = [
    [/(?:>=|at least|no less than|minimum of)/, ">="], [/(?:<=|at most|no more than|maximum of)/, "<="],
    [/(?:>|greater than|more than|larger than|bigger than|wider than|higher than|taller than|longer than|thicker than|over|above|exceeding)/, ">"],
    [/(?:<|less than|smaller than|narrower than|lower than|shorter than|thinner than|under|below)/, "<"],
    [/(?:=|equals?|equal to|is|of)/, "="],
  ];
  // comparative words with an implied property, tried in this order against the property catalogue
  const IMPLIED = [[/wider|narrower|width/, ["OverallWidth", "Width", "NominalWidth", "ClearWidth"]], [/taller|higher|height|lower than/, ["OverallHeight", "Height", "NominalHeight", "ClearHeight"]], [/longer|shorter|length/, ["Length", "NominalLength"]], [/thicker|thinner|thickness/, ["Width", "Thickness", "NominalThickness"]], [/larger|bigger|smaller|area/, ["NetFloorArea", "GrossFloorArea", "NetArea", "GrossArea", "NetSideArea", "GrossSideArea", "Area"]], [/volume|heavier/, ["NetVolume", "GrossVolume", "Volume"]]];
  const BOOL_ADJ = [[/\b(non[- ]?load[- ]?bearing)\b/, "LoadBearing", false], [/\bload[- ]?bearing\b/, "LoadBearing", true], [/\b(external|exterior|outside|outer|facade|façade|ext)\b/, "IsExternal", true], [/\b(internal|interior|inside)\b/, "IsExternal", false]];
  // function words and question scaffolding that carry no constraint of their own
  const STOP = new Set(("which what who whose where when show list find give get display tell return me us all any every each the of in on at to into from with without and or but not that this these those there here is are was were be been being has have had do does did how many much number count per by for as than more less most least please can could would will you we our its it their them they located placed situated inside within model building buildings project ifc exist exists existing present contained containing also only just same other others total level levels floor floors storey storeys story stories ground basement top upper uppermost highest lowest first second third fourth fifth sixth seventh eighth ninth tenth 1st 2nd 3rd 4th 5th 6th 7th 8th 9th 10th entrance mm2 cm2 sqm kg kw").split(" "));
  const GENERIC = /\b(elements?|components?|objects?|products?|things|items|parts|equipment|devices?)\b/;
  // IFC attributes that behave like properties in questions (stored as b2kg:overallWidth … on the node)
  const ATTRS = { OverallWidth: { pred: "b2kg:overallWidth", classes: ["IfcDoor", "IfcWindow", "IfcDoorStandardCase", "IfcWindowStandardCase"] }, OverallHeight: { pred: "b2kg:overallHeight", classes: ["IfcDoor", "IfcWindow", "IfcDoorStandardCase", "IfcWindowStandardCase"] }, Elevation: { pred: "b2kg:elevation", classes: ["IfcBuildingStorey"] } };

  /** A property of the model's catalogue by (normalised) name, preferring ones used by the target classes. */
  function findProperty(m, words, classes) {
    const same = (a, b) => norm(a).replace(/ /g, "") === norm(b).replace(/ /g, "");
    for (const w of words) {
      const an = Object.keys(ATTRS).find((a) => same(a, w));
      if (an && classes && classes.some((c) => ATTRS[an].classes.includes(c)) && [...m.nodes.values()].some((n) => n[an[0].toLowerCase() + an.slice(1)] != null && classes.includes(n.cls)))
        return { attr: true, name: an, key: `${an} (IFC attribute)`, pred: ATTRS[an].pred, datatypes: new Set(["IfcPositiveLengthMeasure"]), min: 0, classes: new Map(classes.map((c) => [c, 1])) };
    }
    let cands = [...m.catalog.props.values()].filter((p) => words.some((w) => same(p.name, w)));
    if (classes) cands = cands.filter((p) => classes.some((c) => p.classes.has(c)));
    if (!cands.length) {
      // “width” / “height” of doors and windows: the IFC attributes OverallWidth / OverallHeight
      const an = Object.keys(ATTRS).find((a) => a !== "Elevation" && words.some((w) => same(a.replace(/^Overall/, ""), w)));
      return an ? findProperty(m, [an], classes) : null;
    }
    const score = (p) => (classes ? classes.reduce((s, c) => s + (p.classes.get(c) || 0), 0) : p.count);
    const rank = (p) => words.findIndex((w) => same(w, p.name));
    // same property name in several sets: the standard Pset_*Common first, then other Pset_ / Qto_ sets, then custom sets
    const psetPref = (p) => (/^Pset_\w*Common$/.test(p.pset || "") ? 0 : /^(Pset_|Qto_)/.test(p.pset || "") ? 1 : 2);
    cands.sort((a, b) => rank(a) - rank(b) || psetPref(a) - psetPref(b) || score(b) - score(a));
    return cands[0];
  }
  /** Unit metadata of a catalogue property (from one of its values). */
  function propUnit(m, key) {
    if (/\(IFC attribute\)$/.test(key)) {
      const u = m.meta.unitInfo?.LENGTHUNIT;
      return u ? { symbol: u.symbol, scale: u.scale, type: "LENGTHUNIT" } : null;
    }
    for (const n of m.nodes.values()) {
      if (!["Element", "Spatial", "Type"].includes(n.kind)) continue;
      for (const ps of m.propertySets(n)) for (const p of ps.props) if (ps.name + "." + p.name === key) return { symbol: p.unit, scale: p.unitScale, type: p.unitType };
    }
    return null;
  }
  function parseNumber(s) {
    const mm = /(-?\d+(?:[.,]\d+)?)\s*(square metres|square meters|cubic metres|cubic meters|mm2|cm2|m2|m²|sqm|m3|m³|mm|cm|km|kg|kw|metres|meters|metre|meter|tonnes|litres|m|l|g|t|w)?(?![a-z0-9²³])/i.exec(s);
    if (!mm) return null;
    return { value: parseFloat(mm[1].replace(",", ".")), unit: mm[2] ? mm[2].toLowerCase() : null, text: mm[0] };
  }

  function compose(t, raw, m) {
    const notes = [], interp = [];
    const spans = []; // text the planner consumed (for the coverage check)
    const use = (x) => { if (x) spans.push(String(x)); return x; };
    const P = { classes: null, generic: false, storey: null, space: null, materials: null, systems: null, conds: [], missing: [], agg: null, groupBy: null, order: null, limit: null };
    // what
    const cls = findClasses(t);
    if (cls) {
      const present = cls.classes.filter((c) => m.catalog.classCount.get(c));
      if (!present.length) notes.push(`The model contains no ${cls.classes.join(" / ")} instances, so the answer is empty / zero.`);
      P.classes = present.length ? present : cls.classes;
      use(cls.word);
      interp.push(`IFC class ${present.join(" / ")}`);
    } else if (GENERIC.test(t)) {
      P.generic = true;
      use(GENERIC.exec(t)[0]);
      interp.push("all physical elements (b2kg:Element)");
    }
    // aggregation
    if (/\bhow many\b|\bcount\b|\bnumber of\b/.test(t)) P.agg = { fn: "COUNT" };
    const aggM = /\b(total|sum of|summed|average|mean|avg)\b\s*(?:the\s+)?(?!(?:number|count|amount)\b)([a-z][a-z ]*?)\b(?:of|for|per|on|in|by|$)/.exec(t);
    if (aggM) {
      use(aggM[0]);
      const q = findProperty(m, [aggM[2].trim(), aggM[2].trim().replace(/ /g, ""), ...(/area/.test(aggM[2]) ? ["NetFloorArea", "GrossFloorArea", "NetArea", "GrossArea", "NetSideArea"] : []), ...(/volume/.test(aggM[2]) ? ["NetVolume", "GrossVolume"] : []), ...(/length/.test(aggM[2]) ? ["Length"] : [])], P.classes);
      if (!q) return { ok: false, message: `No quantity or property named “${aggM[2].trim()}” exists in this model, so it cannot be ${/avg|average|mean/.test(aggM[1]) ? "averaged" : "summed"}.`, suggestions: examples() };
      P.agg = { fn: /avg|average|mean/.test(aggM[1]) ? "AVG" : "SUM", prop: q, unit: propUnit(m, q.key) };
    }
    const top = /\b(?:top|first)\s+(\d+)\b|\b(\d+)\s+(?:largest|biggest|smallest|highest|lowest|widest|longest)\b/.exec(t);
    const ord = /\b(largest|biggest|highest|widest|longest|tallest|heaviest|smallest|lowest|narrowest|shortest|lightest)\b/.exec(t);
    if (ord && !P.agg) {
      const desc = /largest|biggest|highest|widest|longest|tallest|heaviest/.test(ord[1]);
      const implied = IMPLIED.find(([re]) => re.test(ord[1].replace(/est$/, "er")) || re.test(ord[1]))?.[1] || ["NetVolume", "GrossVolume", "NetFloorArea", "GrossFloorArea"];
      const q = findProperty(m, implied, P.classes);
      if (!q) return { ok: false, message: `None of the properties ${implied.join(", ")} exist in this model, so “${ord[1]}” cannot be ranked.`, suggestions: examples() };
      P.order = { prop: q, dir: desc ? "DESC" : "ASC", unit: propUnit(m, q.key) };
      use(ord[0]); use(top?.[0]);
      P.limit = top ? +(top[1] || top[2]) : 10;
      interp.push(`ranked by ${q.key} (${desc ? "largest" : "smallest"} first, ${P.limit} results)`);
    }
    const gb = /\b(?:per|by|(?:for|on|in|at)? ?(?:each|every)|grouped by|broken down by)\s+(storey|floor|level|class|type|material|system)\b/.exec(t);
    if (gb) { P.groupBy = /storey|floor|level/.test(gb[1]) ? "storey" : gb[1]; use(gb[0]); }
    // “<quantity> by floor” without total / sum: a numeric quantity grouped by something is summed
    if (gb && !P.agg) {
      let phrase = t.slice(0, gb.index).trim();
      for (let k = 0; k < 4; k++) phrase = phrase.replace(/^(?:what is|what's|show me|show|list|give me|the)\s+/, "");
      const q = phrase && findProperty(m, [phrase, phrase.replace(/ /g, "")], P.classes);
      if (q && q.min !== Infinity && [...q.datatypes].some((d) => /Measure|Quantity|REAL|INTEGER|IfcReal|IfcInteger|IfcCount/i.test(d))) {
        P.agg = { fn: "SUM", prop: q, unit: propUnit(m, q.key) };
        use(phrase);
        notes.push(`“${phrase}” grouped by ${gb[1]} is read as the sum of ${q.key}.`);
      }
    }
    // where
    const st = findStorey(m, t);
    if (st?.error) return { ok: false, message: st.error, suggestions: examples() };
    if (st?.node) { P.storey = st.node; notes.push(st.note); interp.push(`on storey “${st.node.label}”`); use(st.node.label); }
    const spM = /\bin (?:the )?(?:room|space) ([\w .-]+?)(?:\s+(?:with|that|which|where|having|on|made|of)\b|\?|$)/.exec(t);
    if (spM) {
      const sp = findNode(m, spM[1], (n) => n.cls === "IfcSpace");
      if (!sp.length) return { ok: false, message: `No space named “${spM[1]}”.`, suggestions: examples() };
      P.space = sp;
      use(spM[0]);
      interp.push(`contained in space ${sp.map((x) => "“" + x.label + "”").join(", ")}`);
    }
    // material: “made of / of / with material X” or a material name used as an adjective (“concrete walls”)
    const mats = [...m.nodes.values()].filter((n) => n.kind === "Material" && n.label);
    const matM = /\b(?:made of|made from|of material|with material|containing|contains?|uses?|using)\s+(?:the material\s+)?([a-z][\w -]+?)(?:\s+(?:on|in|with|that|which|where|per|by)\b|\?|$)/.exec(t);
    let matHit = matM ? mats.filter((x) => norm(x.label).includes(norm(matM[1]))) : [];
    if (!matHit.length) {
      // a material word used as an adjective directly before the class word: “concrete walls”, “brick elements”
      const head = cls ? cls.word : (GENERIC.exec(t) || [])[0];
      if (head) {
        const words = t.replace(/[^a-z0-9 ]+/g, " ").split(/\s+/);
        const at = words.indexOf(head.replace(/[^a-z0-9 ]+/g, " ").trim().split(/\s+/)[0]);
        const before = at > 0 ? words[at - 1] : null;
        if (before && before.length >= 4) matHit = mats.filter((x) => norm(x.label).split(" ").includes(before));
        if (matHit.length) use(before);
      }
    }
    if (matM && !matHit.length && !/\b(room|space|storey|floor|level|system)\b/.test(matM[1])) return { ok: false, message: `No material whose name contains “${matM[1]}” exists in this model. Materials present: ${mats.slice(0, 12).map((x) => x.label).join(", ") || "none"}.`, suggestions: examples() };
    if (matHit.length && matM) use(matM[0]);
    if (matHit.length) { P.materials = matHit; interp.push(`with material ${matHit.slice(0, 5).map((x) => "“" + x.label + "”").join(", ")}${matHit.length > 5 ? " …" : ""} (element or type)`); }
    const sysM = /\b(?:in|of|belongs? to|part of|members? of) (?:the )?([\w -]+?) system\b/.exec(t);
    if (sysM) {
      const w = sysM[1].trim();
      let sys = [...m.nodes.values()].filter((n) => n.kind === "System" && [n.label, n.name, n.longName, n.predefinedType, n.objectType].some((v) => v && norm(v).includes(norm(w))));
      if (!sys.length) {
        sys = [...m.nodes.values()].filter((n) => n.kind === "System" && norm(n.memberDomain || "") === norm(w));
        if (sys.length) notes.push(`“${w}” matched no system name, so systems classified as ${sys[0].memberDomain} were used (from their PredefinedType / name, or the dominant discipline of their members).`);
      }
      if (!sys.length) return { ok: false, message: `No system matching “${w}”.`, suggestions: examples() };
      P.systems = sys;
      use(sysM[0]);
      interp.push(`member of ${sys.length} system${sys.length > 1 ? "s" : ""} (${sys.slice(0, 4).map((x) => "“" + x.label + "”").join(", ")})`);
    }
    // boolean adjectives
    for (const [re, name, val] of BOOL_ADJ) {
      if (!re.test(t) || P.conds.some((c) => c.prop.name === name)) continue;
      use(re.exec(t)[0]);
      const q = findProperty(m, [name], P.classes);
      if (!q) { notes.push(`“${re.exec(t)[0]}” was not applied: the model has no ${name} property.`); continue; }
      P.conds.push({ prop: q, op: "=", value: val });
      interp.push(`${q.key} = ${val}`);
    }
    // missing information
    const miss = /\b(?:missing|without|lacking|with no|that have no|that lack|no)\s+(?:a |an |any |the )?([a-z][\w ]*?)(?:\s+(?:property|value|information|data))?(?:\s+(?:on|in|per|by|that|which)\b|\?|$)/.exec(t);
    if (miss) {
      use(miss[0]);
      const w = miss[1].trim();
      if (/^materials?/.test(w)) { P.missing.push({ kind: "material" }); interp.push("without a material (element or type)"); }
      else if (/^types?/.test(w)) { P.missing.push({ kind: "type" }); interp.push("without a type object"); }
      else if (/^classifications?/.test(w)) { P.missing.push({ kind: "classification" }); interp.push("without a classification reference"); }
      else if (/^systems?/.test(w)) { P.missing.push({ kind: "system" }); interp.push("not assigned to a system"); }
      else {
        let q = findProperty(m, [w, w.replace(/ /g, "")], P.classes);
        if (!q && P.classes) {
          q = findProperty(m, [w, w.replace(/ /g, "")], null);
          if (q) notes.push(`${q.key} occurs in this model, but never on ${P.classes.join(" / ")}; every one of them lacks it.`);
        }
        if (!q) return { ok: false, message: `No property named “${w}” occurs anywhere in this model, so every element lacks it. Try a property from the property catalogue.`, suggestions: examples() };
        P.missing.push({ kind: "property", prop: q });
        interp.push(`without a “${q.name}” property in their own or their type's property sets`);
      }
      if (!P.classes && !P.generic) { P.generic = true; interp.unshift("all physical elements (b2kg:Element)"); }
    }
    // explicit property conditions: “with <prop> <op> <value>”, “where <prop> is <value>”, “<prop> > 20 m2”
    // Verbs of compliance (“meet / satisfy / comply with / rated”) read “of <value>” as a minimum (>=).
    // Values may be a rating code: letters, optional space or hyphen, number (“ei 60”, “rei-120”, “fd30”).
    const condRe = /\b(with|where|having|whose|have|has|meets?|satisf(?:y|ies)|compl(?:y|ies) with|rated)\s+(?:a |an |the |for |by )?(?!(?:no|not|any)\b)([a-z][a-z ]*?)\s+((?:of\s+)?(?:greater than|more than|larger than|less than|smaller than|at least|at most|above|below|over|under|>=|<=|>|<)|=|is|equals?|of)\s+("[^"]+"|[a-z]{1,4}[ -]?\d+(?:\.\d+)?(?![\w.])|[\w.,²³-]+(?:\s*(?:m2|m²|m3|m³|mm|cm|m|kg|kw|hours?|hrs?|h)(?![a-z0-9²³]))?)/g;
    for (const cm of t.matchAll(condRe)) {
      const pname = cm[2].trim();
      const q = findProperty(m, [pname, pname.replace(/ /g, "")], P.classes);
      if (!q) return { ok: false, message: `No property named “${pname}” exists in this model.`, suggestions: examples() };
      use(cm[0]);
      const opText = cm[3].replace(/^of\s+(?=\S)/, "");
      let op = OPS.find(([re]) => new RegExp("^" + re.source + "$").test(opText))[1];
      if (opText === "of" && /^(meets?|satisf|compl|rated)/.test(cm[1])) {
        op = ">=";
        notes.push(`“${cm[1]} … of ${cm[4]}” is read as ${q.key} at least ${cm[4]}.`);
      }
      P.conds.push(cond(m, q, op, cm[4], notes));
      interp.push(`${q.key} ${op} ${cm[4]}`);
    }
    // “with <prop> <value>” without an operator: longest leading word sequence that names a property
    for (const wm of t.matchAll(/\b(?:with|having|whose|where)\s+(?:a |an |the )?([a-z][\w ]*?)\s+("[^"]+"|[a-z]{1,4}[ -]\d+(?:\.\d+)?|[a-z0-9][\w.,-]*)(?=\s+(?:on|in|and|per|by|that|which)\b|\?|$)/g)) {
      const words = (wm[1] + " " + wm[2]).split(" ");
      for (let k = words.length - 1; k >= 1; k--) {
        const pname = words.slice(0, k).join(" ");
        if (/^(a )?material$/.test(pname)) break;
        const q = findProperty(m, [pname, pname.replace(/ /g, "")], P.classes);
        if (!q || P.conds.some((c) => c.prop === q)) continue;
        const val = words.slice(k).join(" ");
        if (/^(more|less|greater|larger|smaller|at|of|than)$/.test(val)) break;
        P.conds.push(cond(m, q, "=", val, notes));
        interp.push(`${q.key} = ${val}`);
        use(wm[0]);
        break;
      }
    }
    // comparative with implied property and a number: “wider than 900 mm”, “larger than 20 m2”
    const cmp = /\b(wider|narrower|taller|higher|lower|longer|shorter|thicker|thinner|larger|bigger|smaller|heavier)\s+than\s+([\d.,]+\s*(?:mm2|cm2|m2|m²|m3|m³|sqm|[a-z]+)?)/.exec(t);
    if (cmp) {
      const implied = IMPLIED.find(([re]) => re.test(cmp[1]))[1];
      const q = findProperty(m, implied, P.classes);
      if (!q) return { ok: false, message: `None of the properties ${implied.join(", ")} exist in this model, so “${cmp[1]} than” cannot be evaluated.`, suggestions: examples() };
      const op = /narrower|lower|shorter|thinner|smaller/.test(cmp[1]) ? "<" : ">";
      use(cmp[0]);
      P.conds.push(cond(m, q, op, cmp[2], notes));
      interp.push(`${q.key} ${op} ${cmp[2]}`);
    }
    const target = P.agg?.prop || P.order?.prop;
    if (!P.classes && !P.generic && target) {
      P.classes = [...target.classes.keys()];
      interp.unshift(`objects carrying ${target.key} (${P.classes.join(", ")})`);
    }
    const bad = P.conds.find((c) => c.error);
    if (bad) return { ok: false, message: bad.error, suggestions: examples() };
    if (reviewMode(P)) {
      notes.push(`Review: every candidate ${P.agg ? "is counted in one of three groups" : "is listed with a ?status"}: “match” (every condition holds), “non-match” (at least one condition fails), “not evaluated” (no condition fails, but at least one cannot be decided: the property is missing or empty, a boolean is neither true nor false, or the value cannot be compared). Missing data is never counted as a failure.${P.agg ? " ?count is the number of matches; ?nonMatching and ?notEvaluated are given beside it." : ""}`);
    }
    if (P.conds.some((c) => c.kind === "text")) notes.push("Text equality ignores case, spaces and punctuation (“EI-60” = “ei 60”). A text value without any digit is not evaluated against a value that has one.");
    if (P.conds.some((c) => c.kind === "textnum")) notes.push("Text-number rule: a comparison on a text property compares the number inside the text. The value must contain exactly one number and no hour unit (h, hr, hour), and when the threshold has a letter code before its number (e.g. “EI 60”) the value's code must be the same (“E 60” or “REI 60” against “EI 60” is left for a person to decide). Anything else is not evaluated.");
    if (!P.classes && !P.generic && !P.materials && !P.systems && !P.conds.length) return null;
    if (!P.classes && !P.generic) { P.generic = true; interp.unshift("all physical elements (b2kg:Element)"); }
    // coverage: every content word must be explained by a slot, a matched name or a function word.
    // Otherwise the planner would silently answer a different, narrower question.
    const props = [P.agg?.prop, P.order?.prop, ...P.conds.map((c) => c.prop), ...P.missing.map((x) => x.prop)].filter(Boolean);
    for (const q of props) use(q.name.replace(/([a-z])([A-Z])/g, "$1 $2") + " " + q.name + " " + (q.pset || ""));
    for (const x of [...(P.materials || []), ...(P.systems || []), ...(P.space || [])]) use(x.label);
    const known = new Set(spans.flatMap((x) => norm(x).split(" ")));
    const unexplained = [...new Set(norm(t).split(" "))].filter((w) => w.length > 2 && !/^\d/.test(w) && !STOP.has(w) && !known.has(w) && !known.has(w.replace(/s$/, "")) && !known.has(w + "s"));
    if (unexplained.length) {
      return { ok: false, partial: interp, message: `Part of the question was not understood: ${unexplained.map((w) => "“" + w + "”").join(", ")}. Understood so far: ${interp.join("; ")}. The local translator combines element class, storey, space, material, system, property conditions, missing information, counts / sums / averages, ranking and grouping; it does not guess the rest.`, suggestions: examples() };
    }
    return { ok: true, needsProfile: "full", interpretation: interp, notes, query: compile(P), plan: P };
  }

  /** A property condition; numbers with units are converted into the property's own unit. */
  function cond(m, q, op, text, notes) {
    const isBool = [...q.datatypes].some((d) => /BOOLEAN|IfcBoolean|IfcLogical/i.test(d));
    if (isBool) {
      const v = /^(true|yes|1|t)$/i.test(String(text).replace(/"/g, ""));
      return { prop: q, op: "=", value: v, kind: "bool" };
    }
    if (HOURS.test(String(text))) return { error: `“${text}” is given in hours; durations are not compared by the local translator, so ${q.key} is not evaluated against it.` };
    const num = parseNumber(String(text));
    const isNum = q.min !== Infinity && [...q.datatypes].some((d) => /Measure|Quantity|REAL|INTEGER|IfcReal|IfcInteger|IfcCount/i.test(d));
    if (num && isNum) {
      let value = num.value;
      const pu = propUnit(m, q.key);
      if (num.unit) {
        const [dim, scale] = UNIT[num.unit] || [];
        const pdim = DIM[pu?.type];
        if (!dim) return { error: `Unit “${num.unit}” is not supported.` };
        if (pdim && dim !== pdim) return { error: `“${text}” is ${/^[aeiou]/.test(DIM_NAME[dim]) ? "an" : "a"} ${DIM_NAME[dim]} but ${q.key} is a ${DIM_NAME[pdim] || "different quantity"} (${pu.symbol || "no unit"}); values of different dimensions are not compared.` };
        if (pu?.scale == null) return { error: `${q.key} has no convertible unit in this model, so “${text}” cannot be compared safely.` };
        value = (num.value * scale) / pu.scale;
        if (Math.abs(value - num.value) > 1e-12) notes.push(`${num.text} = ${+value.toPrecision(10)} ${pu.symbol} (the unit of ${q.key} in this model).`);
      } else if (pu?.symbol) notes.push(`No unit given for ${num.value}; compared in the property's unit (${pu.symbol}).`);
      return { prop: q, op, value, kind: "num" };
    }
    const value = String(text).replace(/^"|"$/g, "");
    if (op === "=") {
      // normalised text: lowercase, letters and digits only (“EI-60” = “ei 60”)
      const key = value.toLowerCase().replace(/[^a-z0-9]+/g, "");
      if (!key) return { error: `“${value}” contains no letters or digits, so it cannot be compared with ${q.key}.` };
      return { prop: q, op, value, kind: "text", key, needsDigit: /\d/.test(key) };
    }
    // >, >=, <, <= on a text property: the single number inside the text (text-number rule)
    const nums = value.match(/\d+(?:\.\d+)?/g) || [];
    if (nums.length !== 1) return { error: `“${value}” must contain exactly one number to be compared with the text property ${q.key}.` };
    const code = (/([a-z]*)[ -]?\d/i.exec(value)[1] || "").toLowerCase();
    return { prop: q, op, value, kind: "textnum", num: +nums[0], code };
  }
  const HOURS = /\d\s*(?:h|hr|hrs|hour|hours)(?![a-z])/i;

  /** Plan in review mode: conditions classify every candidate instead of filtering (lists and counts). */
  const reviewMode = (P) => P.conds.length > 0 && !P.order && (!P.agg || P.agg.fn === "COUNT");

  /** SPARQL expression for one condition on ?v → "pass" | "fail" | "unknown" (unbound or type errors → "unknown"). */
  function condState(c, v) {
    const S = `STR(${v})`;
    let e;
    if (c.kind === "bool" || typeof c.value === "boolean") {
      const T = `LCASE(${S})`;
      const [yes, no] = c.value ? ['"pass"', '"fail"'] : ['"fail"', '"pass"'];
      e = `IF(${T} IN ("true", "t", "yes", "1"), ${yes}, IF(${T} IN ("false", "f", "no", "0"), ${no}, "unknown"))`;
    } else if (c.kind === "num" || typeof c.value === "number") {
      e = `IF(${v} ${c.op} ${c.value}, "pass", "fail")`;
    } else if (c.kind === "textnum") {
      const ok = [`REGEX(${S}, "^[^0-9]*[0-9]+([.][0-9]+)?[^0-9]*$")`, `!REGEX(${S}, "[0-9] *(h|hr|hrs|hour|hours)([^a-z]|$)", "i")`];
      if (c.code) ok.push(`LCASE(REPLACE(${S}, "^[^0-9]*?([A-Za-z]*)[ -]?[0-9]+([.][0-9]+)?[^0-9]*$", "$1")) = ${lit(c.code)}`);
      const N = `xsd:double(REPLACE(${S}, "^[^0-9]*([0-9]+([.][0-9]+)?)[^0-9]*$", "$1"))`;
      e = `IF(${ok.join(" && ")}, IF(${N} ${c.op} ${c.num}, "pass", "fail"), "unknown")`;
    } else {
      const K = `REPLACE(LCASE(${S}), "[^a-z0-9]", "")`;
      e = `IF(STRLEN(${K}) = 0${c.needsDigit ? ` || !REGEX(${S}, "[0-9]")` : ""}, "unknown", IF(${K} = ${lit(c.key)}, "pass", "fail"))`;
    }
    return `COALESCE(${e}, "unknown")`;
  }

  // storey → element: the chain the model uses for an element's storey (doors and windows reach theirs through the opening they fill)
  const ON_STOREY = "(b2kg:contains|b2kg:aggregates|b2kg:nests|b2kg:hasOpening|^b2kg:fills|b2kg:coveredBy|b2kg:hasPort)+";
  function compile(P) {
    const L = [];
    const vars = ["?element", "?name", "?class"];
    // occurrence property, else the type's (IFC: the occurrence value overrides the type value), so no value is counted twice
    const propPat = (v, q) => (q.attr ? `?element ${q.pred} ${v} .` : `{ ?element b2kg:hasPropertySet ${v}s } UNION { ?element b2kg:isTypedBy/b2kg:hasPropertySet ${v}s FILTER NOT EXISTS { ?element b2kg:hasPropertySet ${v}o . ${v}o rdfs:label ${lit(q.pset)} ; b2kg:hasProperty/b2kg:propertyName ${lit(q.name)} } }\n  ${v}s rdfs:label ${lit(q.pset)} ; b2kg:hasProperty ${v}p .\n  ${v}p b2kg:propertyName ${lit(q.name)} ; b2kg:value ${v} .`);
    L.push(P.classes ? `?element b2kg:ifcClass ?class ; rdfs:label ?name .\n  ${values(P.classes).replace("?_in", "?class")}` : `?element a b2kg:Element ; b2kg:ifcClass ?class ; rdfs:label ?name .`);
    if (P.storey) L.push(`?storey b2kg:stepId ${P.storey.ifcId} ; ${ON_STOREY} ?element .`);
    if (P.space) L.push(`?space b2kg:contains ?element ; b2kg:stepId ?spaceId .\n  ${values(P.space.map((s) => s.ifcId)).replace("?_in", "?spaceId").replace(/"/g, "")}`);
    if (P.materials) L.push(`{ ?element b2kg:hasMaterial ?mat } UNION { ?element b2kg:isTypedBy/b2kg:hasMaterial ?mat }\n  ?mat b2kg:stepId ?matId ; rdfs:label ?material .\n  ${values(P.materials.map((x) => x.ifcId)).replace("?_in", "?matId").replace(/"/g, "")}`);
    if (P.systems) L.push(`?element b2kg:memberOf ?sys . ?sys b2kg:stepId ?sysId ; rdfs:label ?system .\n  ${values(P.systems.map((x) => x.ifcId)).replace("?_in", "?sysId").replace(/"/g, "")}`);
    // conditions: review mode classifies every candidate (OPTIONAL value + state); filter mode keeps only "pass".
    // Both use the same state expression, so they compare values the same way.
    const review = reviewMode(P);
    const states = [];
    P.conds.forEach((c, i) => {
      const v = `?c${i}`;
      if (review) {
        L.push(`OPTIONAL { ${propPat(v, c.prop)} }`);
        L.push(`BIND (${condState(c, v)} AS ?state${i})`);
        states.push(`?state${i}`);
      } else {
        L.push(propPat(v, c.prop));
        L.push(`FILTER (${condState(c, v)} = "pass")`);
      }
      if (!P.agg) vars.push(v);
    });
    if (review) {
      L.push(`BIND (IF(${states.map((s) => `${s} = "fail"`).join(" || ")}, "non-match", IF(${states.map((s) => `${s} = "unknown"`).join(" || ")}, "not evaluated", "match")) AS ?status)`);
      if (!P.agg) { vars.unshift("?status"); vars.splice(4, 0, "?globalId"); L.push("OPTIONAL { ?element b2kg:globalId ?globalId }"); }
    }
    for (const mi of P.missing) {
      if (mi.kind === "material") L.push("MINUS { ?element b2kg:hasMaterial ?_m }\n  MINUS { ?element b2kg:isTypedBy/b2kg:hasMaterial ?_m }");
      if (mi.kind === "type") L.push("FILTER NOT EXISTS { ?element b2kg:isTypedBy ?_t }");
      if (mi.kind === "classification") L.push("MINUS { ?element b2kg:hasClassification ?_c }\n  MINUS { ?element b2kg:isTypedBy/b2kg:hasClassification ?_c }");
      if (mi.kind === "system") L.push("FILTER NOT EXISTS { ?element b2kg:memberOf ?_s . ?_s b2kg:kind \"System\" }");
      if (mi.kind === "property") L.push(`MINUS { ?element b2kg:hasPropertySet/b2kg:hasProperty/b2kg:propertyName ${lit(mi.prop.name)} }\n  MINUS { ?element b2kg:isTypedBy/b2kg:hasPropertySet/b2kg:hasProperty/b2kg:propertyName ${lit(mi.prop.name)} }`);
    }
    if (P.order) { L.push(propPat("?rank", P.order.prop)); vars.push("?rank"); }
    if (P.agg?.prop) L.push(propPat("?q", P.agg.prop));
    const groupVar = { storey: "?storeyName", class: "?class", type: "?typeName", material: "?material", system: "?system" }[P.groupBy];
    if (P.groupBy === "storey") L.push(`OPTIONAL { ?_st b2kg:ifcClass "IfcBuildingStorey" ; rdfs:label ?storeyName ; ${ON_STOREY} ?element . }`);
    if (P.groupBy === "type") L.push("OPTIONAL { ?element b2kg:isTypedBy/rdfs:label ?typeName }");
    if (P.groupBy === "material" && !P.materials) L.push("OPTIONAL { { ?element b2kg:hasMaterial/rdfs:label ?material } UNION { ?element b2kg:isTypedBy/b2kg:hasMaterial/rdfs:label ?material } }");
    if (P.groupBy === "system" && !P.systems) L.push("OPTIONAL { ?element b2kg:memberOf ?_g . ?_g b2kg:kind \"System\" ; rdfs:label ?system }");
    const where = "WHERE {\n  " + L.join("\n  ") + "\n}";
    if (P.agg && review) {
      // one row per candidate element (and group), then the three groups side by side; ?count = matches
      const g = groupVar ? " " + groupVar : "";
      const sum = (s, as) => `(SUM(IF(?status = "${s}", 1, 0)) AS ?${as})`;
      return `SELECT${g} ${sum("match", "count")} ${sum("non-match", "nonMatching")} ${sum("not evaluated", "notEvaluated")} WHERE {\n  { SELECT DISTINCT ?element ?status${g} ${where.replace(/\n/g, "\n  ")} }\n}${groupVar ? ` GROUP BY ${groupVar} ORDER BY ${groupVar}` : ""}`;
    }
    if (P.agg) {
      const expr = P.agg.fn === "COUNT" ? "(COUNT(DISTINCT ?element) AS ?count)" : `(${P.agg.fn}(?q) AS ?${P.agg.fn === "SUM" ? "total" : "average"}) (COUNT(DISTINCT ?element) AS ?elements)`;
      const unitNote = P.agg.unit?.symbol ? ` # ${P.agg.prop.key} in ${P.agg.unit.symbol}` : "";
      return `SELECT ${groupVar ? groupVar + " " : ""}${expr} ${where}${groupVar ? ` GROUP BY ${groupVar} ORDER BY ${groupVar}` : ""}${unitNote}`;
    }
    if (groupVar && !vars.includes(groupVar)) vars.push(groupVar);
    const orderBy = review ? ' ORDER BY (IF(?status = "match", 0, IF(?status = "non-match", 1, 2))) ?class ?name LIMIT 2000' : " ORDER BY ?class ?name LIMIT 2000";
    return `SELECT DISTINCT ${vars.join(" ")} ${where}${P.order ? ` ORDER BY ${P.order.dir}(?rank) LIMIT ${P.limit}` : orderBy}`;
  }

  /** Translate a question. Returns { ok, query, interpretation:[...], notes:[...] } or { ok:false, message, suggestions }. */
  function translate(question, m) {
    const raw = String(question || "").trim();
    const t = raw.toLowerCase().replace(/[\s?!.]+$/, "");
    const notes = [];
    if (!raw) return { ok: false, message: "Type a question.", suggestions: examples() };

    // rooms connected by a door
    let mm = /(rooms?|spaces?).*(connected|linked|joined) (by|through|via) (the )?(door )?(.+?)\??$/.exec(t);
    if (mm) {
      const name = mm[6].replace(/^door\s+/, "");
      const doors = findNode(m, name, (n) => S.isA(n.cls, "IfcDoor") || n.kind === "Opening");
      if (!doors.length) return { ok: false, message: `No door named or tagged “${name}” was found in this model.`, suggestions: examples() };
      if (doors.length > 1) notes.push(`${doors.length} doors match “${name}”; all are included.`);
      return { ok: true, interpretation: [`spaces whose access relation (rule R-ACCESS) passes through door ${doors.map((d) => d.label).join(", ")}`], notes, query: `SELECT ?door ?roomA ?roomB ?verification WHERE {
  ?st rdf:predicate b2kg:accessTo ; rdf:subject ?a ; rdf:object ?b ; b2kg:viaElement ?d ; b2kg:verificationState ?verification .
  ?d b2kg:stepId ?_in ; rdfs:label ?door .
  ?a rdfs:label ?roomA . ?b rdfs:label ?roomB .
  VALUES ?_in { ${doors.map((d) => d.ifcId).join(" ")} }
}` };
    }

    // rooms connected to the elevator / stairs
    mm = /(rooms?|spaces?).*(connected|adjacent|next) to (the )?(elevators?|lifts?|stairs?|staircases?)/.exec(t);
    if (mm) {
      const lift = /elevator|lift/.test(mm[4]);
      const classes = lift ? ["IfcTransportElement"] : ["IfcStair", "IfcStairFlight"];
      const els = [...m.nodes.values()].filter((x) => classes.some((c) => S.isA(x.cls, c)));
      if (!els.length) return { ok: false, message: `The model contains no ${classes.join(" / ")} instances, so this cannot be answered.`, suggestions: examples() };
      const bounded = els.filter((x) => m.inE(x.id, "boundedBy").length);
      if (!bounded.length) return { ok: false, message: `The model contains ${els.length} ${classes.join(" / ")} instance${els.length > 1 ? "s" : ""} (${els.slice(0, 3).map((x) => "“" + x.label + "”").join(", ")}), but no space boundary (IfcRelSpaceBoundary) references ${els.length > 1 ? "them" : "it"}. Which rooms connect to it is therefore not stated in the model; nothing is inferred from names or proximity.`, suggestions: examples() };
      notes.push(`Uses space boundaries (IfcRelSpaceBoundary) of ${classes.join(" / ")} and the derived access relation.`);
      return { ok: true, interpretation: [`spaces bounded by or accessed through ${classes.join(" / ")}`], notes, query: `SELECT DISTINCT ?space ?name ?element ?elementClass WHERE {
  ?space b2kg:ifcClass "IfcSpace" ; rdfs:label ?name ; b2kg:boundedBy ?e .
  ?e b2kg:ifcClass ?elementClass ; rdfs:label ?element .
  ${values(classes).replace("?_in", "?elementClass")}
} ORDER BY ?name` };
    }

    // highest quantities of a material
    const highest = /(highest|largest|most|biggest|greatest).*(quantit|volume|amount)/.test(t);
    mm = /(of|in) ([a-z0-9][\w\s-]*?)\??$/.exec(t);
    if (highest && mm) {
      const word = mm[2].trim();
      const mats = findNode(m, word, (n) => n.kind === "Material");
      if (!mats.length) return { ok: false, message: `No material whose name contains “${word}” exists in this model.`, suggestions: examples() };
      notes.push("Ranked by the element's explicit NetVolume / GrossVolume quantity; values are compared only within the same unit. For layered elements the volume is the whole element, not the material share.");
      return { ok: true, interpretation: [`elements with material ${mats.map((x) => "“" + x.label + "”").join(", ")} ranked by volume quantity`], notes, query: `SELECT ?element ?name ?class ?quantity ?volume ?unit WHERE {
  ?m b2kg:stepId ?_in .
  { ?element b2kg:hasMaterial ?m } UNION { ?element b2kg:isTypedBy/b2kg:hasMaterial ?m }
  ?element a b2kg:Element ; rdfs:label ?name ; b2kg:ifcClass ?class ; b2kg:hasQuantity ?q .
  ?q b2kg:propertyName ?quantity ; qudt:numericValue ?volume .
  OPTIONAL { ?q qudt:hasUnit ?unit }
  FILTER (?quantity IN ("NetVolume", "GrossVolume"))
  VALUES ?_in { ${mats.map((x) => x.ifcId).join(" ")} }
} ORDER BY ?unit DESC(?volume) LIMIT 50` };
    }

    // adjacency to a room
    mm = /(rooms?|spaces?) (adjacent|next) to (room |space )?(.+?)\??$/.exec(t);
    if (mm) {
      const sp = findNode(m, mm[4], (n) => n.cls === "IfcSpace");
      if (!sp.length) return { ok: false, message: `No space named “${mm[4]}”.`, suggestions: examples() };
      return { ok: true, interpretation: [`spaces adjacent to ${sp.map((s) => "“" + s.label + "”").join(", ")} (any adjacency rule, with its verification state)`], notes, query: `SELECT ?space ?other ?rule ?verification WHERE {
  ?s b2kg:stepId ?_in ; rdfs:label ?space .
  ?st rdf:predicate ?p ; b2kg:ruleId ?rule ; b2kg:verificationState ?verification .
  VALUES ?p { b2kg:adjacentTo b2kg:sharesBoundaryElement }
  { ?st rdf:subject ?s ; rdf:object ?o } UNION { ?st rdf:object ?s ; rdf:subject ?o }
  ?o rdfs:label ?other .
  VALUES ?_in { ${sp.map((s) => s.ifcId).join(" ")} }
}` };
    }

    // number of storeys (“how many floors / levels does the building have”)
    if (/\b(how many|number of|count)\b/.test(t) && /\b(storeys|stories|floors|levels)\b/.test(t) && !findClasses(t) && !GENERIC.test(t) && !/\b(per|each|every)\b/.test(t)) {
      return { ok: true, interpretation: ["number of storeys (IfcBuildingStorey)"], notes, query: `SELECT (COUNT(DISTINCT ?storey) AS ?count) WHERE {\n  ?storey b2kg:ifcClass "IfcBuildingStorey" .\n}` };
    }

    // everything else: compositional planner (class × location × material × system × property conditions × missing × aggregation)
    const plan = compose(t, raw, m);
    if (plan) return plan;
    return { ok: false, message: "The local translator found nothing it can query in this question (no element class, location, material, system or property from this model). It combines those with conditions, counts, sums, averages, ranking and grouping; see the examples below, or enable the optional AI translator.", suggestions: examples() };
  }

  function examples() {
    return ["Show all walls on the second floor", "How many doors are on the ground floor?", "External walls made of concrete with a width of more than 300 mm", "Total net floor area per storey", "Which elements have no classification?", "Top 5 largest spaces", "Which rooms are connected by door D102?", "Which building components contain concrete?", "Which equipment belongs to the HVAC system?", "Which elements have missing material?", "Which walls are missing FireRating?", "Which rooms are connected to the elevator?", "Which components have the highest quantities of steel?", "Rooms adjacent to Office 101"];
  }

  // ── Optional: AI translator (user's own endpoint, key and model; off by default) ──
  // Providers: Anthropic (Claude), OpenAI, Google Gemini, and any OpenAI-compatible endpoint
  // (OpenRouter, Azure OpenAI, Mistral, Groq, DeepSeek, Together, Ollama, LM Studio, vLLM …).
  // Sent: the question and a schema summary (prefixes, predicates, class / storey / space / material /
  // system names, property names). Not sent: the IFC file or any element data. The returned query is
  // executed on the local graph; only the query result is shown as the answer.
  const PROVIDERS = {
    anthropic: { label: "Claude (Anthropic)", endpoint: "https://api.anthropic.com", model: "claude-opus-5-5", keyHint: "sk-ant-…", keyRequired: true, models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"] },
    openai: { label: "OpenAI", endpoint: "https://api.openai.com/v1", model: "gpt-5-mini", keyHint: "sk-…", keyRequired: true, models: ["gpt-5", "gpt-5-mini", "gpt-5-nano", "gpt-4.1", "gpt-4.1-mini", "gpt-4o", "gpt-4o-mini", "o4-mini", "o3"] },
    gemini: { label: "Google Gemini", endpoint: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash", keyHint: "AIza…", keyRequired: true, models: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"] },
    compatible: { label: "OpenAI-compatible (any endpoint)", endpoint: "http://localhost:11434/v1", model: "", keyHint: "API key (optional for local servers)", keyRequired: false, models: [] },
  };
  const AI = {
    PROVIDERS,
    MAX_TOKENS: 4096, // fits every current and older model; a query plus a sentence is far below it
    _fetch: null, // tests may inject a stand-in for window.fetch
    _plain: new Set(), // provider|endpoint|model combinations that rejected JSON mode: skip it next time
    SCHEMA: {
      type: "object",
      additionalProperties: false,
      required: ["answerable", "sparql", "interpretation", "reason"],
      properties: {
        answerable: { type: "boolean", description: "false when the graph does not contain the information needed" },
        sparql: { type: "string", description: "one SPARQL 1.1 SELECT or ASK query; empty when not answerable" },
        interpretation: { type: "string", description: "one sentence: how the question was mapped onto the graph" },
        reason: { type: "string", description: "when not answerable: what information is missing; otherwise empty" },
      },
    },
  };
  /** Compact, deterministic description of the loaded graph (stable across questions so it caches). */
  function schemaSummary(m) {
    const by = (arr, n) => arr.slice(0, n).join("; ");
    const nodes = [...m.nodes.values()];
    const classes = [...m.catalog.classCount.entries()].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} (${n})`);
    const storeys = m.storeys.map((id) => { const s = m.nodes.get(id); return `${s.label} [stepId ${s.ifcId}, elevation ${s.elevation ?? "?"}]`; });
    const names = (pred, n) => [...new Set(nodes.filter(pred).map((x) => x.label))].sort().slice(0, n);
    const props = [...m.catalog.props.values()].sort((a, b) => b.count - a.count).slice(0, 400).map((p) => `${p.pset}.${p.name} [${[...p.datatypes].join("/")}${p.units.size ? ", " + [...p.units].join("/") : ""}; on ${[...p.classes.keys()].slice(0, 4).join(", ")}]`);
    const preds = Object.entries(KG.Vocab.B2KG_PROPS).map(([k, [d]]) => `b2kg:${k} — ${d}`);
    return [
      `IFC schema: ${m.meta.schema}. Length unit: ${m.meta.units.LENGTHUNIT || "unknown"}; area: ${m.meta.units.AREAUNIT || "unknown"}; volume: ${m.meta.units.VOLUMEUNIT || "unknown"}.`,
      `Prefixes: ${Object.entries(KG.Vocab.NS).map(([p, n]) => `${p}: <${n}>`).join(" ")}`,
      "Graph patterns (L0 profile, named graphs queried as one union graph):",
      "- every node: rdfs:label, b2kg:ifcClass \"IfcWall\", b2kg:stepId (integer), b2kg:globalId, b2kg:kind (Element, Spatial, Type, Material, System, Zone …); physical elements are also a bot:Element, storeys bot:Storey, spaces bot:Space.",
      "- spatial: storey b2kg:aggregates space; storey/space b2kg:contains element; element b2kg:isTypedBy type; element or type b2kg:hasMaterial material; element b2kg:memberOf system/zone; space b2kg:boundedBy element.",
      "- properties: ?x b2kg:hasPropertySet ?ps . ?ps rdfs:label \"Pset_WallCommon\" ; b2kg:hasProperty ?p . ?p b2kg:propertyName \"FireRating\" ; b2kg:value ?v . Type properties: ?x b2kg:isTypedBy/b2kg:hasPropertySet/b2kg:hasProperty ?p. Values are in the units listed with each property.",
      "- derived statements: ?st a rdf:Statement ; rdf:subject ?a ; rdf:predicate b2kg:accessTo|b2kg:adjacentTo|b2kg:sharesBoundaryElement ; rdf:object ?b ; b2kg:viaElement ?door ; b2kg:origin ; b2kg:verificationState ; b2kg:ruleId.",
      "- door and window dimensions: b2kg:overallWidth, b2kg:overallHeight (length unit); storey: b2kg:elevation.",
      `Predicates:\n${preds.join("\n")}`,
      `IFC classes present: ${by(classes, 200)}`,
      `Storeys (bottom to top): ${by(storeys, 60)}`,
      `Spaces: ${by(names((n) => n.cls === "IfcSpace", 200), 200)}`,
      `Materials: ${by(names((n) => n.kind === "Material", 150), 150)}`,
      `Systems: ${by(names((n) => n.kind === "System", 100), 100)}; zones: ${by(names((n) => n.kind === "Zone", 50), 50)}`,
      `Properties (set.name [datatype, unit; classes]):\n${props.join("\n")}`,
    ].join("\n");
  }
  const INSTRUCTIONS = `You translate questions about one building information model into a single SPARQL 1.1 query over its knowledge graph, which is described below. Use only the prefixes, predicates, classes and names listed; never invent them. Prefer DISTINCT results with ?element ?name ?class columns for lists. Convert numeric thresholds into the unit listed for the property. If the graph does not contain what the question needs, set answerable to false and say what is missing instead of guessing.
Answer with one JSON object only (no prose, no code fences) with exactly these keys:
{"answerable": true or false, "sparql": "one SPARQL 1.1 SELECT or ASK query, empty when not answerable", "interpretation": "one sentence: how the question was mapped onto the graph", "reason": "when not answerable: what information is missing, otherwise empty"}`;

  // ── endpoint handling: a base URL or a full request URL is accepted for every provider ──
  const trimSlash = (u) => String(u || "").trim().replace(/\/+$/, "");
  const splitUrl = (u) => { const i = u.indexOf("?"); return i < 0 ? [u, ""] : [u.slice(0, i), u.slice(i)]; };
  const bareHost = (u) => { try { return new URL(u).pathname.replace(/\/+$/, "") === ""; } catch (e) { return false; } };
  const hostOf = (u) => { try { return new URL(u).host; } catch (e) { return u; } };
  const isAzure = (u) => /\.(openai\.azure\.com|azure-api\.net|cognitiveservices\.azure\.com|services\.ai\.azure\.com)$/i.test(hostOf(u));
  function anthropicUrl(endpoint, suffix) {
    let [path, qs] = splitUrl(endpoint);
    path = trimSlash(path).replace(/\/(messages|models)$/, "");
    if (!/\/v1$/.test(path)) path += "/v1";
    return path + suffix + qs;
  }
  function openaiUrl(endpoint, suffix) {
    let [path, qs] = splitUrl(endpoint);
    path = trimSlash(path).replace(/\/(chat\/completions|completions|models)$/, "");
    if (bareHost(path)) path += "/v1";
    return path + suffix + qs;
  }
  function geminiUrl(endpoint, model) {
    let [path, qs] = splitUrl(endpoint);
    path = trimSlash(path).replace(/\/(models|tunedModels)\/[^/]+:\w+$/, "").replace(/\/models$/, "");
    if (bareHost(path)) path += "/v1beta";
    if (model == null) return path + "/models" + (qs ? qs + "&" : "?") + "pageSize=1000";
    const id = model.replace(/^models\//, "");
    return path + (id.includes("/") ? "/" + id : "/models/" + id) + ":generateContent" + qs;
  }

  /** Effective settings: unknown provider → anthropic; empty endpoint / model → the provider's default. */
  function resolve(cfg = {}) {
    const provider = PROVIDERS[cfg.provider] ? cfg.provider : "anthropic";
    const D = PROVIDERS[provider];
    return { provider, endpoint: trimSlash(cfg.endpoint) || D.endpoint, model: String(cfg.model || "").trim() || D.model, key: String(cfg.key || "").trim() };
  }
  function authHeaders(r, json) {
    const h = json ? { "content-type": "application/json" } : {};
    if (r.provider === "anthropic") return Object.assign(h, { "x-api-key": r.key, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" });
    if (r.provider === "gemini") return Object.assign(h, { "x-goog-api-key": r.key });
    if (r.key) { if (isAzure(r.endpoint)) h["api-key"] = r.key; else h.authorization = "Bearer " + r.key; }
    return h;
  }
  /** One chat request. jsonMode asks the provider for structured / JSON output; plain mode relies on the instructions only. */
  function buildRequest(r, system, messages, jsonMode) {
    const headers = authHeaders(r, true);
    if (r.provider === "anthropic") {
      const body = { model: r.model, max_tokens: AI.MAX_TOKENS, system: jsonMode ? [{ type: "text", text: system, cache_control: { type: "ephemeral" } }] : system, messages: messages.map((x) => ({ role: x.role, content: x.content })) };
      if (jsonMode) body.output_config = { format: { type: "json_schema", schema: AI.SCHEMA } };
      return { url: anthropicUrl(r.endpoint, "/messages"), headers, body };
    }
    if (r.provider === "gemini") {
      const contents = messages.map((x, i) => ({ role: x.role === "assistant" ? "model" : "user", parts: [{ text: !jsonMode && i === 0 ? system + "\n\nQuestion: " + x.content : x.content }] }));
      const body = { contents };
      if (jsonMode) Object.assign(body, { systemInstruction: { parts: [{ text: system }] }, generationConfig: { responseMimeType: "application/json" } });
      return { url: geminiUrl(r.endpoint, r.model), headers, body };
    }
    // OpenAI and OpenAI-compatible chat completions
    const body = { model: r.model, messages: [{ role: "system", content: system }, ...messages.map((x) => ({ role: x.role, content: x.content }))] };
    if (r.provider === "compatible") body.max_tokens = AI.MAX_TOKENS; // OpenAI reasoning models reject max_tokens; their default limit is ample
    if (jsonMode) body.response_format = r.provider === "openai" ? { type: "json_schema", json_schema: { name: "sparql_translation", strict: true, schema: AI.SCHEMA } } : { type: "json_object" };
    return { url: openaiUrl(r.endpoint, "/chat/completions"), headers, body };
  }
  /** Normalised reply: { text, model, stop: "ok" | "length" | "refusal", detail }. */
  function parseReply(r, d) {
    if (r.provider === "anthropic") {
      const text = (d.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
      return { text, model: d.model || r.model, stop: d.stop_reason === "max_tokens" ? "length" : d.stop_reason === "refusal" ? "refusal" : "ok", detail: d.stop_details?.explanation };
    }
    if (r.provider === "gemini") {
      if (d.promptFeedback?.blockReason) return { text: "", model: r.model, stop: "refusal", detail: "blocked: " + d.promptFeedback.blockReason };
      const c = (d.candidates || [])[0] || {};
      const text = (c.content?.parts || []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
      const fr = c.finishReason || "";
      return { text, model: d.modelVersion || r.model, stop: fr === "MAX_TOKENS" ? "length" : /SAFETY|RECITATION|BLOCKLIST|PROHIBITED|SPII/.test(fr) ? "refusal" : "ok", detail: fr };
    }
    const c = (d.choices || [])[0] || {};
    const msg = c.message || {};
    const text = typeof msg.content === "string" ? msg.content : Array.isArray(msg.content) ? msg.content.map((p) => p.text || "").join("") : "";
    if (msg.refusal) return { text, model: d.model || r.model, stop: "refusal", detail: msg.refusal };
    return { text, model: d.model || r.model, stop: c.finish_reason === "length" ? "length" : c.finish_reason === "content_filter" ? "refusal" : "ok" };
  }

  const doFetch = (url, opts) => (AI._fetch || globalThis.fetch.bind(globalThis))(url, opts);
  const errText = (d, raw) => (d && (d.error?.message || (typeof d.error === "string" && d.error) || d.message || d.detail)) || String(raw || "").slice(0, 300);
  const keyRejected = (status, msg) => status === 401 || status === 403 || /api[ _-]?key (not valid|invalid)|invalid[ _-]api[ _-]key|incorrect api key|unauthori[sz]ed|authentication/i.test(msg);
  function httpMessage(status, d, raw) {
    const msg = errText(d, raw);
    if (keyRejected(status, msg)) return `The API key was rejected (HTTP ${status}): ${msg}`;
    if (status === 429) return `Rate limited or out of quota (HTTP 429): ${msg}`;
    if (status === 404) return `Not found (HTTP 404); check the endpoint URL and the model name: ${msg}`;
    return `API error ${status}: ${msg}`;
  }
  const networkMessage = (url, e) => `Could not reach ${hostOf(url)} (${e.message || e}). Check the endpoint URL and the network. The endpoint must also accept requests from a web page (CORS); for a local server allow this site's origin, e.g. OLLAMA_ORIGINS for Ollama.`;

  /** POST one chat request; when the provider rejects JSON mode (400 / 422), retry once in plain mode and remember that. */
  async function chat(r, system, messages) {
    const tag = `${r.provider}|${r.endpoint}|${r.model}`;
    let jsonMode = !AI._plain.has(tag);
    for (;;) {
      const req = buildRequest(r, system, messages, jsonMode);
      let resp;
      try { resp = await doFetch(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body) }); }
      catch (e) { return { ok: false, message: networkMessage(req.url, e) }; }
      const raw = await resp.text();
      let d = null;
      try { d = JSON.parse(raw); } catch (e) {}
      if (!resp.ok) {
        if (jsonMode && (resp.status === 400 || resp.status === 422) && !keyRejected(resp.status, errText(d, raw))) { AI._plain.add(tag); jsonMode = false; continue; }
        return { ok: false, message: httpMessage(resp.status, d, raw) };
      }
      if (!d) return { ok: false, message: `${hostOf(req.url)} did not answer with JSON; check that the endpoint is a ${PROVIDERS[r.provider].label} API URL.` };
      return Object.assign({ ok: true, jsonMode }, parseReply(r, d));
    }
  }

  /** The model's answer as { answerable, sparql, interpretation, reason }, tolerant of fences, <think> blocks and bare queries. */
  function extractAnswer(text) {
    const t = String(text || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
    const tries = [t];
    const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
    if (fence) tries.push(fence[1]);
    const i = t.indexOf("{"), j = t.lastIndexOf("}");
    if (i >= 0 && j > i) tries.push(t.slice(i, j + 1));
    for (const c of tries) {
      try {
        const o = JSON.parse(c.trim());
        if (o && typeof o === "object" && !Array.isArray(o)) {
          const sparql = String(o.sparql ?? o.query ?? "").replace(/^```(?:sparql)?\s*|```\s*$/gi, "").trim();
          const answerable = o.answerable == null ? !!sparql : o.answerable === true || /^(true|yes)$/i.test(String(o.answerable));
          return { answerable, sparql, interpretation: String(o.interpretation || ""), reason: String(o.reason || "") };
        }
      } catch (e) {}
    }
    // no JSON object: accept a bare query (```sparql fence, or the whole reply)
    const q = /```(?:sparql)?\s*((?:PREFIX|BASE|SELECT|ASK)\b[\s\S]*?)```/i.exec(t) || /^((?:PREFIX|BASE|SELECT|ASK)\b[\s\S]*)$/i.exec(t);
    return q ? { answerable: true, sparql: q[1].trim(), interpretation: "", reason: "", bare: true } : null;
  }

  /** Translate with the configured AI provider. cfg: { provider, endpoint, model, key, run }; run(sparql) → { ok, error } executes on the local store (one repair round). */
  async function aiTranslate(question, m, cfg) {
    const r = resolve(cfg);
    const run = cfg.run;
    const D = PROVIDERS[r.provider];
    if (!r.model) return { ok: false, message: "Enter the model name for the AI translator." };
    if (D.keyRequired && !r.key) return { ok: false, message: `Enter your ${D.label} API key.` };
    const system = INSTRUCTIONS + "\n\n" + schemaSummary(m);
    const messages = [{ role: "user", content: question }];
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await chat(r, system, messages);
      if (!res.ok) return { ok: false, message: res.message };
      if (res.stop === "refusal") return { ok: false, message: "The model declined this request." + (res.detail ? " " + res.detail : "") };
      if (res.stop === "length") return { ok: false, message: "The model's answer was cut off (output token limit)." };
      const out = extractAnswer(res.text);
      if (!out) return { ok: false, message: "The model returned neither the requested JSON object nor a SPARQL query." + (res.text ? ` It answered: “${res.text.slice(0, 200)}${res.text.length > 200 ? "…" : ""}”` : " The reply was empty.") };
      if (!out.answerable || !out.sparql) return { ok: false, ai: true, message: `Not answerable from this graph: ${out.reason || "no reason given"}` };
      const check = run(out.sparql);
      if (!check.ok && attempt === 0) {
        messages.push({ role: "assistant", content: res.text });
        messages.push({ role: "user", content: `The query failed in Oxigraph with: ${check.error}. Return a corrected query in the same JSON object.` });
        continue;
      }
      const who = `${D.label}, model ${res.model}`;
      return { ok: check.ok, ai: true, provider: r.provider, model: res.model, query: out.sparql, interpretation: [out.interpretation || "query written by the AI translator"], notes: [`Query written by ${who} from your question and the schema summary${attempt ? " after one correction" : ""}${res.jsonMode ? "" : " (plain-text mode: this endpoint did not accept a JSON output setting)"}. The answer below is the result of running it on the graph; check the query before relying on it.`], message: check.ok ? undefined : `The generated query failed: ${check.error}` };
    }
    return { ok: false, message: "No valid query after one correction." };
  }
  /** Model ids the endpoint offers (also a connection / key test). → { ok, models } or { ok: false, message }. */
  async function listModels(cfg) {
    const r = resolve(cfg);
    if (r.provider === "openai" || r.provider === "compatible") { if (isAzure(r.endpoint)) return { ok: false, message: "Azure endpoints name a deployment in the URL; type the deployment name as the model." }; }
    const url = r.provider === "anthropic" ? anthropicUrl(r.endpoint, "/models?limit=1000") : r.provider === "gemini" ? geminiUrl(r.endpoint, null) : openaiUrl(r.endpoint, "/models");
    let resp;
    try { resp = await doFetch(url, { method: "GET", headers: authHeaders(r, false) }); }
    catch (e) { return { ok: false, message: networkMessage(url, e) }; }
    const raw = await resp.text();
    let d = null;
    try { d = JSON.parse(raw); } catch (e) {}
    if (!resp.ok) return { ok: false, message: httpMessage(resp.status, d, raw) };
    let ids = [];
    if (r.provider === "gemini") ids = (d?.models || []).filter((x) => !x.supportedGenerationMethods || x.supportedGenerationMethods.includes("generateContent")).map((x) => String(x.name || "").replace(/^models\//, ""));
    else ids = (d?.data || d?.models || []).map((x) => x.id || x.name || x.model);
    ids = [...new Set(ids.filter(Boolean))].sort();
    return ids.length ? { ok: true, models: ids } : { ok: false, message: "The endpoint answered but listed no models; type the model name yourself." };
  }

  KG.NLQ = { translate, examples, findStorey, findClasses, compose, ai: { translate: aiTranslate, listModels, resolve, extractAnswer, buildRequest, schemaSummary, providers: PROVIDERS, config: AI } };
})((window.KG = window.KG || {}));
