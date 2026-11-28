/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * nlq.js — natural-language questions → SPARQL, entirely local and rule-based.
 * A question is matched against a small set of patterns; names of storeys,
 * classes, materials, systems and elements are resolved against the loaded
 * model. The generated query is always shown and executed on the real graph.
 * Unmatched questions and unresolved names are reported, never guessed.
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
    if (/\b(ground|entrance)\b/.test(t)) return { node: storeys[b0], note: `“ground floor” interpreted as the lowest storey at or above elevation 0: “${storeys[b0].label}”` };
    if (/\bbasement\b/.test(t)) return b0 > 0 ? { node: storeys[b0 - 1], note: `“basement” interpreted as the storey below “${storeys[b0].label}”: “${storeys[b0 - 1].label}”` } : { error: "No storey below elevation 0 in this model." };
    if (/\b(top|highest|upper ?most)\b/.test(t)) return { node: storeys[storeys.length - 1], note: `“top floor” = highest storey by elevation: “${storeys[storeys.length - 1].label}”` };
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

  /** Translate a question. Returns { ok, query, interpretation:[...], notes:[...] } or { ok:false, message, suggestions }. */
  function translate(question, m) {
    const raw = String(question || "").trim();
    const t = raw.toLowerCase();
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

    // components containing a material
    mm = /(contain|containing|contains|made of|made from|use|using|uses|with) (the material )?([a-z0-9][\w\s-]*?)\??$/.exec(t);
    const highest = /(highest|largest|most|biggest|greatest).*(quantit|volume|amount)/.test(t);
    if (mm && /(component|element|object|which|what|show|list)/.test(t) && !/missing|without/.test(t) && !highest) {
      const word = mm[3].trim();
      const mats = findNode(m, word, (n) => n.kind === "Material");
      if (!mats.length) return { ok: false, message: `No material whose name contains “${word}” exists in this model. Materials present: ${[...m.nodes.values()].filter((n) => n.kind === "Material").slice(0, 12).map((n) => n.label).join(", ") || "none"}.`, suggestions: examples() };
      return { ok: true, interpretation: [`elements associated (directly or through their type) with material ${mats.map((x) => "“" + x.label + "”").join(", ")}`], notes, query: `SELECT DISTINCT ?element ?name ?class ?material WHERE {
  ?m b2kg:stepId ?_in ; rdfs:label ?material .
  { ?element b2kg:hasMaterial ?m } UNION { ?element b2kg:isTypedBy/b2kg:hasMaterial ?m }
  ?element a b2kg:Element ; rdfs:label ?name ; b2kg:ifcClass ?class .
  VALUES ?_in { ${mats.map((x) => x.ifcId).join(" ")} }
} ORDER BY ?class ?name` };
    }

    // highest quantities of a material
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

    // equipment of a system
    mm = /(belong|belongs|part of|in|of|members? of) (to )?(the )?([\w\s-]+?) system/.exec(t);
    if (mm && /(equipment|component|element|member|what|which|show|list)/.test(t)) {
      const word = mm[4].trim();
      let sys = [...m.nodes.values()].filter((n) => n.kind === "System" && [n.label, n.name, n.longName, n.predefinedType, n.objectType].some((v) => v && norm(v).includes(norm(word))));
      const disc = Object.keys(S.DOMAINS).find((d) => norm(d) === norm(word) || (norm(word) === "fire" && d === "Fire Protection"));
      if (!sys.length && disc) {
        sys = [...m.nodes.values()].filter((n) => n.kind === "System" && n.memberDomain === disc);
        if (sys.length) notes.push(`“${word}” matched no system name, so systems classified as ${disc} were used (from their PredefinedType / name, or the dominant discipline of their members).`);
      }
      if (!sys.length) return { ok: false, message: `No system matching “${word}” (by name, PredefinedType or ObjectType). Systems present: ${[...m.nodes.values()].filter((n) => n.kind === "System").slice(0, 12).map((n) => n.label).join(", ") || "none"}.`, suggestions: examples() };
      return { ok: true, interpretation: [`members (IfcRelAssignsToGroup) of ${sys.length} system${sys.length > 1 ? "s" : ""}: ${sys.slice(0, 6).map((s) => "“" + s.label + "”").join(", ")}${sys.length > 6 ? " …" : ""}`], notes, query: `SELECT ?system ?component ?class WHERE {
  ?s b2kg:stepId ?_in ; rdfs:label ?system .
  ?c b2kg:memberOf ?s ; rdfs:label ?component ; b2kg:ifcClass ?class .
  VALUES ?_in { ${sys.map((s) => s.ifcId).join(" ")} }
} ORDER BY ?system ?class` };
    }

    // missing material / missing property
    if (/(missing|without|no|lack(ing)?) (any )?material/.test(t)) {
      return { ok: true, interpretation: ["physical elements (bot:Element) with no material on the element or its type"], notes, query: `SELECT ?element ?name ?class WHERE {
  ?element a bot:Element ; rdfs:label ?name ; b2kg:ifcClass ?class .
  MINUS { ?element b2kg:hasMaterial ?m }
  MINUS { ?element b2kg:isTypedBy/b2kg:hasMaterial ?m }
} ORDER BY ?class ?name` };
    }
    mm = /(missing|without|lack(ing)?) (the |a |an )?([a-z][\w]*)( property)?/.exec(t);
    if (mm && !/material/.test(mm[4])) {
      const word = mm[4];
      const keys = [...m.catalog.props.values()].filter((p) => norm(p.name).replace(/ /g, "") === word.replace(/[^a-z0-9]/g, ""));
      if (!keys.length) return { ok: false, message: `No property named “${word}” occurs anywhere in this model, so every element lacks it. Try a property from the property catalogue.`, suggestions: examples() };
      const cls = findClasses(t);
      notes.push("Needs property-set nodes: answered on the L0 full-fidelity store.");
      return { ok: true, needsProfile: "full", interpretation: [`${cls ? cls.word : "elements"} without a “${keys[0].name}” property in their own or their type's property sets`], notes, query: `SELECT ?element ?name ?class WHERE {
  ?element a bot:Element ; rdfs:label ?name ; b2kg:ifcClass ?class .
  ${cls ? values(cls.classes).replace("?_in", "?class") : ""}
  MINUS { ?element b2kg:hasPropertySet/b2kg:hasProperty/b2kg:propertyName ${lit(keys[0].name)} }
  MINUS { ?element b2kg:isTypedBy/b2kg:hasPropertySet/b2kg:hasProperty/b2kg:propertyName ${lit(keys[0].name)} }
} ORDER BY ?class ?name LIMIT 1000` };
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

    // class [on storey]
    const cls = findClasses(t);
    if (cls) {
      const present = cls.classes.filter((c) => m.catalog.classCount.get(c));
      if (!present.length) return { ok: false, message: `The model contains no ${cls.classes.join(" / ")} instances.`, suggestions: examples() };
      const st = findStorey(m, t);
      if (st?.error) return { ok: false, message: st.error, suggestions: examples() };
      const count = /\bhow many\b|\bcount\b|\bnumber of\b/.test(t);
      const interp = [`IFC class ${present.join(" / ")}`];
      if (st?.node) notes.push(st.note);
      const sel = count ? "(COUNT(DISTINCT ?element) AS ?count)" : "?element ?name ?class ?globalId";
      const storeyPat = st?.node ? `
  ?storey b2kg:stepId ${st.node.ifcId} .
  { ?storey b2kg:contains ?element } UNION { ?storey b2kg:aggregates ?element } UNION { ?storey b2kg:aggregates ?sp . ?sp b2kg:contains ?element }` : "";
      if (st?.node) interp.push(`contained in storey “${st.node.label}” (directly, as a space of the storey, or contained in such a space)`);
      return { ok: true, interpretation: interp, notes, query: `SELECT ${sel} WHERE {${storeyPat}
  ?element b2kg:ifcClass ?class ; rdfs:label ?name .
  OPTIONAL { ?element b2kg:globalId ?globalId }
  ${values(present).replace("?_in", "?class")}
}${count ? "" : " ORDER BY ?name LIMIT 2000"}` };
    }
    return { ok: false, message: "This question did not match a supported pattern. The translator is rule-based and only answers the question types listed below.", suggestions: examples() };
  }

  function examples() {
    return ["Show all walls on the second floor", "How many doors are on the ground floor?", "Which rooms are connected by door D102?", "Which building components contain concrete?", "Which equipment belongs to the HVAC system?", "Which elements have missing material?", "Which walls are missing FireRating?", "Which rooms are connected to the elevator?", "Which components have the highest quantities of steel?", "Rooms adjacent to Office 101"];
  }

  KG.NLQ = { translate, examples, findStorey, findClasses };
})((window.KG = window.KG || {}));
