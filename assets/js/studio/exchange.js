/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * exchange.js — contracted information exchange (buildingSMART IDS 1.0).
 *
 * Reads an IDS file and checks the IFC model against it on the STEP data itself, so that
 * every applicable instance is checked (occurrences, types, materials, the project …), with
 * the IDS 1.0 rules for the six facets (entity, attribute, property, classification,
 * material, partOf), simple values and xs:restrictions, conversion of measures to SI units
 * and the 1e-6 comparison tolerance. The result then sorts the knowledge graph into what the
 * exchange asks for and the file has, what it asks for and the file lacks, and what the file
 * contains outside the exchange. Every result keeps the STEP id and GlobalId it is about.
 *
 * IDS states requirements; it does not close a model view. "Outside the exchange" therefore
 * means "not asked for by any specification", not "not allowed".
 */
(function (KG) {
  "use strict";
  const { Ref, Enum, Typed, DERIVED, refId, refIds } = KG.Step;

  // ───────────────────────── XML ─────────────────────────
  /** Small namespace-agnostic XML reader (elements by local name, attributes, text). */
  function parseXML(text) {
    const root = { name: "#document", attrs: {}, children: [], text: "" };
    const stack = [root];
    const ENT = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    const decode = (s) => (s.indexOf("&") < 0 ? s : s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e) => {
      if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENT[e] ?? m;
    }));
    const local = (q) => q.slice(q.indexOf(":") + 1);
    const n = text.length;
    let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    while (i < n) {
      const lt = text.indexOf("<", i);
      const top = stack[stack.length - 1];
      if (lt < 0) { top.text += decode(text.slice(i)); break; }
      if (lt > i) top.text += decode(text.slice(i, lt));
      const end = (s, from) => { const e = text.indexOf(s, from); if (e < 0) throw new Error("The IDS file is not well-formed XML (unterminated markup)."); return e; };
      if (text.startsWith("<!--", lt)) { i = end("-->", lt + 4) + 3; continue; }
      if (text.startsWith("<![CDATA[", lt)) { const e = end("]]>", lt); top.text += text.slice(lt + 9, e); i = e + 3; continue; }
      if (text[lt + 1] === "?") { i = end("?>", lt) + 2; continue; }
      if (text[lt + 1] === "!") { i = end(">", lt) + 1; continue; }
      if (text[lt + 1] === "/") {
        const e = end(">", lt);
        const name = local(text.slice(lt + 2, e).trim());
        const open = stack.pop();
        if (!open || open.name !== name || !stack.length) throw new Error(`The IDS file is not well-formed XML (unexpected </${name}>).`);
        i = e + 1;
        continue;
      }
      let j = lt + 1;
      while (j < n && !/[\s/>]/.test(text[j])) j++;
      const el = { name: local(text.slice(lt + 1, j)), attrs: {}, children: [], text: "" };
      const re = /\s*([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')|\s*(\/?)>/y;
      re.lastIndex = j;
      let self = false;
      for (;;) {
        const m = re.exec(text);
        if (!m) throw new Error(`The IDS file is not well-formed XML (malformed <${el.name}>).`);
        if (m[1]) { el.attrs[local(m[1])] = decode(m[2] ?? m[3]); continue; }
        self = m[4] === "/";
        i = re.lastIndex;
        break;
      }
      top.children.push(el);
      if (!self) stack.push(el);
    }
    if (stack.length !== 1) throw new Error(`The IDS file is not well-formed XML (<${stack[stack.length - 1].name}> is not closed).`);
    return root;
  }
  const kids = (el, name) => (el ? el.children.filter((c) => c.name === name) : []);
  const kid = (el, name) => (el ? el.children.find((c) => c.name === name) || null : null);

  // ───────────────────────── IDS reader ─────────────────────────
  const NUM_RE = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/;
  const INT_RE = /^[-+]?\d+$/;
  const BOUNDS = ["minInclusive", "maxInclusive", "minExclusive", "maxExclusive"];
  const LENGTHS = ["length", "minLength", "maxLength"];
  const RELATIONS = ["IFCRELAGGREGATES", "IFCRELASSIGNSTOGROUP", "IFCRELCONTAINEDINSPATIALSTRUCTURE", "IFCRELNESTS", "IFCRELVOIDSELEMENT IFCRELFILLSELEMENT"];

  function parseValue(el, issues, where) {
    if (!el) return null;
    const sv = kid(el, "simpleValue");
    if (sv) return { simple: sv.text };
    const r = kid(el, "restriction");
    if (!r) { issues.push(`${where}: <${el.name}> has neither a simpleValue nor a restriction`); return { simple: el.text.trim() }; }
    const R = { base: (r.attrs.base || "").replace(/^.*:/, ""), enumeration: [], pattern: [] };
    for (const c of r.children) {
      const v = c.attrs.value;
      if (c.name === "enumeration") R.enumeration.push(v ?? "");
      else if (c.name === "pattern") R.pattern.push(v ?? "");
      else if (BOUNDS.includes(c.name)) R[c.name] = v;
      else if (LENGTHS.includes(c.name)) R[c.name] = Number(v);
      else if (c.name !== "annotation") issues.push(`${where}: unsupported restriction <${c.name}>`);
    }
    return { restriction: R };
  }

  function parseFacet(el, isReq, issues, where) {
    const pv = (name) => parseValue(kid(el, name), issues, `${where} · ${el.name}`);
    const base = { type: el.name, cardinality: isReq ? (el.attrs.cardinality || "required") : "required", instructions: el.attrs.instructions || "" };
    if (!["required", "optional", "prohibited"].includes(base.cardinality)) issues.push(`${where}: unknown cardinality “${base.cardinality}”`);
    switch (el.name) {
      case "entity": return { ...base, cardinality: "required", name: pv("name"), predefinedType: pv("predefinedType") };
      case "attribute": return { ...base, name: pv("name"), value: pv("value") };
      case "property": return { ...base, propertySet: pv("propertySet"), baseName: parseValue(kid(el, "baseName") || kid(el, "name"), issues, `${where} · property`), dataType: el.attrs.dataType || "", value: pv("value") };
      case "classification": return { ...base, system: pv("system"), value: pv("value") };
      case "material": return { ...base, value: pv("value") };
      case "partOf": {
        const ent = kid(el, "entity");
        return { ...base, relation: el.attrs.relation || "", entity: ent ? { name: parseValue(kid(ent, "name"), issues, where), predefinedType: parseValue(kid(ent, "predefinedType"), issues, where) } : null };
      }
      default:
        issues.push(`${where}: unknown facet <${el.name}>`);
        return null;
    }
  }

  /** Parse an IDS document. Throws when the file is not XML or not IDS. */
  function parse(text) {
    const root = parseXML(String(text));
    const ids = kid(root, "ids");
    if (!ids) throw new Error("This is not an IDS file: the root element is not <ids>.");
    const info = {};
    for (const c of kid(ids, "info")?.children || []) info[c.name] = c.text.trim();
    const specs = kids(kid(ids, "specifications"), "specification").map((s, k) => {
      const issues = [];
      const where = `Specification ${k + 1}`;
      const app = kid(s, "applicability");
      const req = kid(s, "requirements");
      // IDS 1.0 states the cardinality on <applicability>; IDS 0.9 on <specification>
      const occ = (a, d) => (app && app.attrs[a] != null ? app.attrs[a] : s.attrs[a] != null ? s.attrs[a] : d);
      // xs:occurs defaults: minOccurs = 1, maxOccurs = 1 (a specification is required unless stated)
      const min = Number(occ("minOccurs", "1"));
      const maxS = occ("maxOccurs", "1");
      const max = maxS === "unbounded" ? Infinity : Number(maxS);
      const cardinality = max === 0 ? "prohibited" : min >= 1 ? "required" : "optional";
      const spec = {
        index: k, name: s.attrs.name || `Specification ${k + 1}`, identifier: s.attrs.identifier || "", description: s.attrs.description || "", instructions: s.attrs.instructions || "",
        ifcVersion: (s.attrs.ifcVersion || "").split(/\s+/).filter(Boolean), cardinality, min, max,
        applicability: (app?.children || []).map((f) => parseFacet(f, false, issues, where)).filter(Boolean),
        requirements: (req?.children || []).map((f) => parseFacet(f, true, issues, where)).filter(Boolean),
        issues,
      };
      if (!spec.applicability.length) issues.push(`${where}: no applicability facet`);
      if (cardinality === "prohibited" && spec.requirements.length) issues.push(`${where}: a prohibited specification cannot have requirements`);
      return spec;
    });
    return { info, specs };
  }

  // ───────────────────────── schema ─────────────────────────
  /** Load the generated IFC schema tables (lazily in the browser; Node tests preload them). */
  function loadSchema() {
    if (KG.IdsSchema) return Promise.resolve(KG.IdsSchema);
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "assets/js/studio/ids-schema.js";
      s.onload = () => (KG.IdsSchema ? res(KG.IdsSchema) : rej(new Error("The IFC schema tables did not load.")));
      s.onerror = () => rej(new Error("Could not load the IFC schema tables."));
      document.head.appendChild(s);
    });
  }
  const schemaKey = (id) => {
    const s = String(id || "").toUpperCase();
    return /IFC4X3|IFC4X2|IFC4X1/.test(s) ? "IFC4X3" : /IFC4/.test(s) ? "IFC4" : /IFC2X3/.test(s) ? "IFC2X3" : null;
  };
  function schemaHelper(schemaId) {
    const key = schemaKey(schemaId);
    const raw = key && KG.IdsSchema?.[key];
    if (!raw) return null;
    const canon = new Map(Object.keys(raw.e).map((k) => [k.toUpperCase(), k]));
    const parent = (c) => (raw.e[c] ? raw.e[c].slice(0, raw.e[c].indexOf("|")) : "");
    const attrCache = new Map();
    const attrsOf = (c) => {
      if (!c || raw.e[c] == null) return [];
      if (attrCache.has(c)) return attrCache.get(c);
      const s = raw.e[c];
      const own = s.slice(s.indexOf("|") + 1);
      const list = own.startsWith("!") ? own.slice(1).split(",").filter(Boolean) : [...attrsOf(parent(c)), ...own.split(",").filter(Boolean)];
      attrCache.set(c, list);
      return list;
    };
    const typeCache = new Map();
    const attrTypes = (U) => {
      if (!typeCache.has(U)) {
        const o = {};
        const s = raw.m[canon.get(U)];
        if (s) for (const p of s.split(",")) { const k = p.indexOf(":"); o[p.slice(0, k)] = p.slice(k + 1).toUpperCase(); }
        typeCache.set(U, o);
      }
      return typeCache.get(U);
    };
    const isA = (U, ancestor) => {
      let c = canon.get(U);
      for (let g = 0; c && g < 40; g++) { if (c === ancestor) return true; c = parent(c); }
      return false;
    };
    return { key, canon, attrs: (U) => attrsOf(canon.get(U)), attrTypes, isA, types: new Set(raw.t.split(" ")), has: (U) => canon.has(U), name: (U) => canon.get(U) || U };
  }

  // IFC2X3 occurrences that IDS names by their IFC4 class, resolved through the type object
  // (buildingSMART IDS, ifc2x3-occurrence-type-mapping-table.md).
  const MAP_2X3 = new Map("Furniture:FurnishingElement SystemFurnitureElement:FurnishingElement Actuator:DistributionControlElement Alarm:DistributionControlElement Controller:DistributionControlElement FlowInstrument:DistributionControlElement Sensor:DistributionControlElement AirToAirHeatRecovery:EnergyConversionDevice Boiler:EnergyConversionDevice Chiller:EnergyConversionDevice Coil:EnergyConversionDevice Condenser:EnergyConversionDevice CooledBeam:EnergyConversionDevice CoolingTower:EnergyConversionDevice ElectricGenerator:EnergyConversionDevice ElectricMotor:EnergyConversionDevice EvaporativeCooler:EnergyConversionDevice Evaporator:EnergyConversionDevice HeatExchanger:EnergyConversionDevice Humidifier:EnergyConversionDevice MotorConnection:EnergyConversionDevice SpaceHeater:EnergyConversionDevice Transformer:EnergyConversionDevice TubeBundle:EnergyConversionDevice UnitaryEquipment:EnergyConversionDevice AirTerminalBox:FlowController Damper:FlowController ElectricTimeControl:FlowController FlowMeter:FlowController ProtectiveDevice:FlowController SwitchingDevice:FlowController Valve:FlowController CableCarrierFitting:FlowFitting DuctFitting:FlowFitting JunctionBox:FlowFitting PipeFitting:FlowFitting Compressor:FlowMovingDevice Fan:FlowMovingDevice Pump:FlowMovingDevice CableCarrierSegment:FlowSegment CableSegment:FlowSegment DuctSegment:FlowSegment PipeSegment:FlowSegment ElectricFlowStorageDevice:FlowStorageDevice Tank:FlowStorageDevice AirTerminal:FlowTerminal ElectricAppliance:FlowTerminal FireSuppressionTerminal:FlowTerminal Lamp:FlowTerminal LightFixture:FlowTerminal Outlet:FlowTerminal SanitaryTerminal:FlowTerminal StackTerminal:FlowTerminal WasteTerminal:FlowTerminal DuctSilencer:FlowTreatmentDevice Filter:FlowTreatmentDevice VibrationIsolator:EquipmentElement"
    .split(" ").map((p) => { const [n, o] = p.split(":"); return ["IFC" + n.toUpperCase(), { occ: "IFC" + o.toUpperCase(), type: "IFC" + n.toUpperCase() + "TYPE" }]; }));

  // Measure → unit type of the IfcUnitAssignment (IDS units table, Documentation/UserManual/units.md)
  const UNIT_OF = { IFCABSORBEDDOSEMEASURE: "ABSORBEDDOSEUNIT", IFCACCELERATIONMEASURE: "ACCELERATIONUNIT", IFCAMOUNTOFSUBSTANCEMEASURE: "AMOUNTOFSUBSTANCEUNIT", IFCANGULARVELOCITYMEASURE: "ANGULARVELOCITYUNIT", IFCAREADENSITYMEASURE: "AREADENSITYUNIT", IFCAREAMEASURE: "AREAUNIT", IFCCURVATUREMEASURE: "CURVATUREUNIT", IFCDOSEEQUIVALENTMEASURE: "DOSEEQUIVALENTUNIT", IFCDYNAMICVISCOSITYMEASURE: "DYNAMICVISCOSITYUNIT", IFCELECTRICCAPACITANCEMEASURE: "ELECTRICCAPACITANCEUNIT", IFCELECTRICCHARGEMEASURE: "ELECTRICCHARGEUNIT", IFCELECTRICCONDUCTANCEMEASURE: "ELECTRICCONDUCTANCEUNIT", IFCELECTRICCURRENTMEASURE: "ELECTRICCURRENTUNIT", IFCELECTRICRESISTANCEMEASURE: "ELECTRICRESISTANCEUNIT", IFCELECTRICVOLTAGEMEASURE: "ELECTRICVOLTAGEUNIT", IFCENERGYMEASURE: "ENERGYUNIT", IFCFORCEMEASURE: "FORCEUNIT", IFCFREQUENCYMEASURE: "FREQUENCYUNIT", IFCHEATFLUXDENSITYMEASURE: "HEATFLUXDENSITYUNIT", IFCHEATINGVALUEMEASURE: "HEATINGVALUEUNIT", IFCILLUMINANCEMEASURE: "ILLUMINANCEUNIT", IFCINDUCTANCEMEASURE: "INDUCTANCEUNIT", IFCINTEGERCOUNTRATEMEASURE: "INTEGERCOUNTRATEUNIT", IFCIONCONCENTRATIONMEASURE: "IONCONCENTRATIONUNIT", IFCISOTHERMALMOISTURECAPACITYMEASURE: "ISOTHERMALMOISTURECAPACITYUNIT", IFCKINEMATICVISCOSITYMEASURE: "KINEMATICVISCOSITYUNIT", IFCLENGTHMEASURE: "LENGTHUNIT", IFCLINEARFORCEMEASURE: "LINEARFORCEUNIT", IFCLINEARMOMENTMEASURE: "LINEARMOMENTUNIT", IFCLINEARSTIFFNESSMEASURE: "LINEARSTIFFNESSUNIT", IFCLINEARVELOCITYMEASURE: "LINEARVELOCITYUNIT", IFCLUMINOUSFLUXMEASURE: "LUMINOUSFLUXUNIT", IFCLUMINOUSINTENSITYDISTRIBUTIONMEASURE: "LUMINOUSINTENSITYDISTRIBUTIONUNIT", IFCLUMINOUSINTENSITYMEASURE: "LUMINOUSINTENSITYUNIT", IFCMAGNETICFLUXDENSITYMEASURE: "MAGNETICFLUXDENSITYUNIT", IFCMAGNETICFLUXMEASURE: "MAGNETICFLUXUNIT", IFCMASSDENSITYMEASURE: "MASSDENSITYUNIT", IFCMASSFLOWRATEMEASURE: "MASSFLOWRATEUNIT", IFCMASSMEASURE: "MASSUNIT", IFCMASSPERLENGTHMEASURE: "MASSPERLENGTHUNIT", IFCMODULUSOFELASTICITYMEASURE: "MODULUSOFELASTICITYUNIT", IFCMODULUSOFLINEARSUBGRADEREACTIONMEASURE: "MODULUSOFLINEARSUBGRADEREACTIONUNIT", IFCMODULUSOFROTATIONALSUBGRADEREACTIONMEASURE: "MODULUSOFROTATIONALSUBGRADEREACTIONUNIT", IFCMODULUSOFSUBGRADEREACTIONMEASURE: "MODULUSOFSUBGRADEREACTIONUNIT", IFCMOISTUREDIFFUSIVITYMEASURE: "MOISTUREDIFFUSIVITYUNIT", IFCMOLECULARWEIGHTMEASURE: "MOLECULARWEIGHTUNIT", IFCMOMENTOFINERTIAMEASURE: "MOMENTOFINERTIAUNIT", IFCNONNEGATIVELENGTHMEASURE: "LENGTHUNIT", IFCPHMEASURE: "PHUNIT", IFCPLANARFORCEMEASURE: "PLANARFORCEUNIT", IFCPLANEANGLEMEASURE: "PLANEANGLEUNIT", IFCPOSITIVELENGTHMEASURE: "LENGTHUNIT", IFCPOSITIVEPLANEANGLEMEASURE: "PLANEANGLEUNIT", IFCPOWERMEASURE: "POWERUNIT", IFCPRESSUREMEASURE: "PRESSUREUNIT", IFCRADIOACTIVITYMEASURE: "RADIOACTIVITYUNIT", IFCROTATIONALFREQUENCYMEASURE: "ROTATIONALFREQUENCYUNIT", IFCROTATIONALMASSMEASURE: "ROTATIONALMASSUNIT", IFCROTATIONALSTIFFNESSMEASURE: "ROTATIONALSTIFFNESSUNIT", IFCSECTIONALAREAINTEGRALMEASURE: "SECTIONALAREAINTEGRALUNIT", IFCSECTIONMODULUSMEASURE: "SECTIONMODULUSUNIT", IFCSHEARMODULUSMEASURE: "SHEARMODULUSUNIT", IFCSOLIDANGLEMEASURE: "SOLIDANGLEUNIT", IFCSOUNDPOWERLEVELMEASURE: "SOUNDPOWERLEVELUNIT", IFCSOUNDPOWERMEASURE: "SOUNDPOWERUNIT", IFCSOUNDPRESSURELEVELMEASURE: "SOUNDPRESSURELEVELUNIT", IFCSOUNDPRESSUREMEASURE: "SOUNDPRESSUREUNIT", IFCSPECIFICHEATCAPACITYMEASURE: "SPECIFICHEATCAPACITYUNIT", IFCTEMPERATUREGRADIENTMEASURE: "TEMPERATUREGRADIENTUNIT", IFCTEMPERATURERATEOFCHANGEMEASURE: "TEMPERATURERATEOFCHANGEUNIT", IFCTHERMALADMITTANCEMEASURE: "THERMALADMITTANCEUNIT", IFCTHERMALCONDUCTIVITYMEASURE: "THERMALCONDUCTANCEUNIT", IFCTHERMALEXPANSIONCOEFFICIENTMEASURE: "THERMALEXPANSIONCOEFFICIENTUNIT", IFCTHERMALRESISTANCEMEASURE: "THERMALRESISTANCEUNIT", IFCTHERMALTRANSMITTANCEMEASURE: "THERMALTRANSMITTANCEUNIT", IFCTHERMODYNAMICTEMPERATUREMEASURE: "THERMODYNAMICTEMPERATUREUNIT", IFCTIMEMEASURE: "TIMEUNIT", IFCTORQUEMEASURE: "TORQUEUNIT", IFCVAPORPERMEABILITYMEASURE: "VAPORPERMEABILITYUNIT", IFCVOLUMEMEASURE: "VOLUMEUNIT", IFCVOLUMETRICFLOWRATEMEASURE: "VOLUMETRICFLOWRATEUNIT", IFCWARPINGCONSTANTMEASURE: "WARPINGCONSTANTUNIT", IFCWARPINGMOMENTMEASURE: "WARPINGMOMENTUNIT" };
  const QUANTITY_MEASURE = { IFCQUANTITYLENGTH: "IFCLENGTHMEASURE", IFCQUANTITYAREA: "IFCAREAMEASURE", IFCQUANTITYVOLUME: "IFCVOLUMEMEASURE", IFCQUANTITYCOUNT: "IFCCOUNTMEASURE", IFCQUANTITYWEIGHT: "IFCMASSMEASURE", IFCQUANTITYTIME: "IFCTIMEMEASURE", IFCQUANTITYNUMBER: "IFCNUMERICMEASURE" };
  const INTEGER_TYPES = new Set(["IFCINTEGER", "IFCCOUNTMEASURE", "IFCPOSITIVEINTEGER", "IFCINTEGERCOUNTRATEMEASURE", "IFCDAYINMONTHNUMBER", "IFCDAYINWEEKNUMBER", "IFCMONTHINYEARNUMBER", "IFCHOURINDAY", "IFCMINUTEINHOUR", "IFCDIMENSIONCOUNT", "IFCCARDINALPOINTREFERENCE", "IFCDAYLIGHTSAVINGHOUR"]);
  const STRINGISH = new Set(["IFCDESCRIPTIVEMEASURE", "IFCDATE", "IFCDATETIME", "IFCTIME", "IFCDURATION", "IFCTIMESTAMP"]);
  const isNumericType = (dt) => INTEGER_TYPES.has(dt) || (/MEASURE$|^IFCREAL$|^IFCPARAMETERVALUE$|^IFCSPECULAR(EXPONENT|ROUGHNESS)$|^IFCSECONDINMINUTE$/.test(dt) && !STRINGISH.has(dt));
  const PREFIX = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12, FEMTO: 1e-15, ATTO: 1e-18 };

  // ───────────────────────── value matching ─────────────────────────
  const EPS = 1e-6;
  /** IDS equality of floating-point numbers: x within v ± (|v|·ε + ε), ε = 1e-6 (the limits themselves pass, as in the official test cases). */
  const eqNum = (x, v) => {
    const tol = Math.abs(v) * EPS + EPS + 8 * Number.EPSILON * Math.max(1, Math.abs(v)); // + a few ulps of rounding
    return x >= v - tol && x <= v + tol;
  };
  const parseNum = (s) => (NUM_RE.test(String(s).trim()) ? Number(String(s).trim()) : null);
  const rxCache = new Map();
  function xsdRegex(p) {
    if (!rxCache.has(p)) {
      let r = null;
      // XSD patterns are implicitly anchored; \i and \c are XML name characters
      const js = p.replace(/\\i/g, "[A-Za-z_:]").replace(/\\c/g, "[-.0-9A-Za-z_:]");
      try { r = new RegExp("^(?:" + js + ")$", "u"); } catch { r = null; }
      rxCache.set(p, r);
    }
    return rxCache.get(p);
  }
  /** Compare an IDS lexical value to an IFC value (s string · n number · b boolean). */
  function eqSimple(s, val) {
    switch (val.k) {
      case "s": return s === val.v;
      case "b": return s === (val.v ? "true" : "false");
      case "n": { const x = parseNum(s); return x != null && eqNum(val.v, x); }
      default: return false;
    }
  }
  const hasBounds = (R) => BOUNDS.some((b) => R[b] != null);
  function matchV(V, val) {
    if (!V) return true;
    if (!val) return false;
    if (V.simple != null) return eqSimple(V.simple, val);
    const R = V.restriction;
    if (R.enumeration.length && !R.enumeration.some((e) => eqSimple(e, val))) return false;
    if (R.pattern.length && (val.k !== "s" || !R.pattern.some((p) => xsdRegex(p)?.test(val.v)))) return false;
    if (hasBounds(R)) {
      if (val.k !== "n") return false;
      const b = (k) => (R[k] != null ? parseNum(R[k]) : null);
      const x = val.v;
      if (b("minInclusive") != null && !(x >= b("minInclusive"))) return false;
      if (b("maxInclusive") != null && !(x <= b("maxInclusive"))) return false;
      if (b("minExclusive") != null && !(x > b("minExclusive"))) return false;
      if (b("maxExclusive") != null && !(x < b("maxExclusive"))) return false;
    }
    if (LENGTHS.some((k) => R[k] != null)) {
      if (val.k !== "s") return false;
      const L = [...val.v].length;
      if (R.length != null && L !== R.length) return false;
      if (R.minLength != null && L < R.minLength) return false;
      if (R.maxLength != null && L > R.maxLength) return false;
    }
    return true;
  }
  const matchStr = (V, s) => matchV(V, typeof s === "string" ? { k: "s", v: s } : null);
  const showVal = (v) => (!v ? "∅" : v.k === "s" ? `“${v.v}”` : v.k === "n" ? String(+v.v.toPrecision(12)) : v.k === "b" ? String(v.v) : v.k === "o" ? `#${v.v}` : "(list)");

  /** Human-readable text of a value matcher. */
  function vText(V) {
    if (!V) return "any";
    if (V.simple != null) return `“${V.simple}”`;
    const R = V.restriction;
    const parts = [];
    if (R.enumeration.length) parts.push("one of " + R.enumeration.map((e) => `“${e}”`).join(", "));
    if (R.pattern.length) parts.push("pattern " + R.pattern.map((p) => `/${p}/`).join(" or "));
    if (R.minInclusive != null) parts.push("≥ " + R.minInclusive);
    if (R.minExclusive != null) parts.push("> " + R.minExclusive);
    if (R.maxInclusive != null) parts.push("≤ " + R.maxInclusive);
    if (R.maxExclusive != null) parts.push("< " + R.maxExclusive);
    if (R.length != null) parts.push(`length ${R.length}`);
    if (R.minLength != null) parts.push(`length ≥ ${R.minLength}`);
    if (R.maxLength != null) parts.push(`length ≤ ${R.maxLength}`);
    return parts.join(", ") || "any";
  }
  /** One-line description of a facet. */
  function describeFacet(f) {
    switch (f.type) {
      case "entity": return `IFC class ${vText(f.name)}${f.predefinedType ? ` with predefined type ${vText(f.predefinedType)}` : ""}`;
      case "attribute": return `Attribute ${vText(f.name)}${f.value ? ` = ${vText(f.value)}` : ""}`;
      case "property": return `Property ${vText(f.propertySet)} · ${vText(f.baseName)}${f.dataType ? ` (${f.dataType})` : ""}${f.value ? ` = ${vText(f.value)}` : ""}`;
      case "classification": return `Classification${f.system ? ` in ${vText(f.system)}` : ""}${f.value ? ` with code ${vText(f.value)}` : ""}`;
      case "material": return `Material${f.value ? ` ${vText(f.value)}` : ""}`;
      case "partOf": return `Part of ${f.entity ? vText(f.entity.name) : "?"}${f.entity?.predefinedType ? ` (${vText(f.entity.predefinedType)})` : ""}${f.relation ? ` via ${f.relation}` : ""}`;
      default: return f.type;
    }
  }

  // ───────────────────────── validation of the IDS against the IFC schema ─────────────────────────
  function validateSpec(spec, Sc) {
    const issues = [];
    const where = `Specification ${spec.index + 1}`;
    const entityOk = (V, label) => {
      if (!V || V.simple == null) return;
      const s = V.simple;
      if (s !== s.toUpperCase()) issues.push(`${where}: ${label} “${s}” must be written in upper case`);
      else if (!Sc.has(s) && !(Sc.key === "IFC2X3" && MAP_2X3.has(s))) issues.push(`${where}: ${label} “${s}” is not an IFC class of ${Sc.key}`);
    };
    for (const f of [...spec.applicability, ...spec.requirements]) {
      if (f.type === "entity") entityOk(f.name, "IFC class");
      if (f.type === "partOf") {
        if (f.relation && !RELATIONS.includes(f.relation)) issues.push(`${where}: unknown partOf relation “${f.relation}”`);
        if (f.entity) entityOk(f.entity.name, "partOf entity");
        else issues.push(`${where}: partOf without an entity`);
      }
      if (f.type === "property") {
        const dt = f.dataType;
        if (f.value && !dt) issues.push(`${where}: a property value needs a dataType`);
        if (dt && !Sc.types.has(dt)) issues.push(`${where}: “${dt}” is not an IFC data type of ${Sc.key}`);
        if (dt && f.value) lexicalCheck(dt, f.value, issues, where);
      }
      if (f.type === "attribute" && f.name?.simple != null) {
        if (![...Sc.canon.keys()].some((U) => Sc.attrs(U).includes(f.name.simple))) issues.push(`${where}: “${f.name.simple}” is not an IFC attribute of ${Sc.key}`);
        else if (f.value) {
          // the attribute's own type, when the specification names its IFC class
          for (const e of spec.applicability) {
            const dt = e.type === "entity" && e.name?.simple != null ? Sc.attrTypes(e.name.simple)[f.name.simple] : null;
            if (dt) { lexicalCheck(dt, f.value, issues, where); break; }
          }
        }
      }
    }
    return issues;
  }
  /** Values written for a typed IFC value must use the lexical form of its XML base type. */
  function lexicalCheck(dt, V, issues, where) {
    const lexical = V.simple != null ? [V.simple] : [...V.restriction.enumeration, ...BOUNDS.map((b) => V.restriction[b]).filter((x) => x != null)];
    for (const s of lexical) {
      if (INTEGER_TYPES.has(dt) && !INT_RE.test(s)) issues.push(`${where}: “${s}” is not an integer (${dt})`);
      else if (isNumericType(dt) && !NUM_RE.test(s)) issues.push(`${where}: “${s}” is not a number (${dt})`);
      else if (dt === "IFCBOOLEAN" && !/^(true|false)$/.test(s)) issues.push(`${where}: booleans are written “true” or “false” (got “${s}”)`);
    }
    if (V.restriction?.pattern.length && (isNumericType(dt) || dt === "IFCBOOLEAN")) issues.push(`${where}: a pattern restriction only applies to text values (${dt})`);
  }

  // ───────────────────────── checker ─────────────────────────
  /**
   * Check a STEP file against a parsed IDS document. Requires loadSchema().
   * Returns { schema, specs:[…], pass, invalid, summary, perInstance: Map(stepId → [{spec, facet, ok, …}]), usedProps }.
   */
  function check(step, doc, opts = {}) {
    const Sc = schemaHelper(step.schema);
    if (!Sc) throw new Error(`IDS checking supports IFC2X3, IFC4 and IFC4X3; this file declares “${step.schema || "no schema"}”.`);
    const t0 = (typeof performance !== "undefined" ? performance : Date).now();
    const T = (id) => step.type(id);
    const A = (id) => step.args(id);
    const get = (id, name) => { const i = Sc.attrs(T(id)).indexOf(name); return i < 0 ? undefined : A(id)[i]; };
    const strOf = (v) => (typeof v === "string" ? v : v instanceof Typed && typeof v.value === "string" ? v.value : null);

    // ── inverse relationships ──
    const push = (m, k, v) => { let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(v); };
    const byProps = new Map(), typeOf = new Map(), mats = new Map(), classes = new Map(), parents = new Map(), matProps = new Map();
    const each = (type, fn) => { for (const id of step.ofType(type)) fn(id, A(id)); };
    each("IFCRELDEFINESBYPROPERTIES", (id, a) => {
      const defs = refIds(a[5] instanceof Typed ? a[5].value : a[5]);
      for (const o of refIds(a[4])) for (const d of defs) push(byProps, o, d);
    });
    each("IFCRELDEFINESBYTYPE", (id, a) => { const t = refId(a[5]); for (const o of refIds(a[4])) typeOf.set(o, t); });
    each("IFCRELASSOCIATESMATERIAL", (id, a) => { const x = refId(a[5]); for (const o of refIds(a[4])) push(mats, o, x); });
    each("IFCRELASSOCIATESCLASSIFICATION", (id, a) => { const x = refId(a[5]); for (const o of refIds(a[4])) push(classes, o, x); });
    each("IFCEXTERNALREFERENCERELATIONSHIP", (id, a) => { const x = refId(a[2]); for (const o of refIds(a[3])) push(classes, o, x); });
    const rel = (type, whole, parts, key) => each(type, (id, a) => { const w = refId(a[whole]); for (const p of refIds(a[parts])) push(parents, p, { rel: key, whole: w }); });
    rel("IFCRELAGGREGATES", 4, 5, "IFCRELAGGREGATES");
    rel("IFCRELNESTS", 4, 5, "IFCRELNESTS");
    rel("IFCRELCONTAINEDINSPATIALSTRUCTURE", 5, 4, "IFCRELCONTAINEDINSPATIALSTRUCTURE");
    rel("IFCRELASSIGNSTOGROUP", 6, 4, "IFCRELASSIGNSTOGROUP");
    rel("IFCRELASSIGNSTOGROUPBYFACTOR", 6, 4, "IFCRELASSIGNSTOGROUP");
    rel("IFCRELVOIDSELEMENT", 4, 5, "IFCRELVOIDSELEMENT IFCRELFILLSELEMENT");
    rel("IFCRELFILLSELEMENT", 4, 5, "IFCRELVOIDSELEMENT IFCRELFILLSELEMENT");
    each("IFCMATERIALPROPERTIES", (id, a) => { if (Sc.key !== "IFC2X3") push(matProps, refId(a[3]), id); });
    each("IFCEXTENDEDMATERIALPROPERTIES", (id, a) => push(matProps, refId(a[0]), id));

    // ── units: every measure is compared in SI units ──
    const unitCache = new Map();
    const describeUnit = (id, d = 0) => {
      if (!id || d > 6) return null;
      if (unitCache.has(id)) return unitCache.get(id);
      const t = T(id), a = A(id);
      let u = null;
      const num = (v) => (typeof v === "number" ? v : v instanceof Typed && typeof v.value === "number" ? v.value : null);
      if (t === "IFCSIUNIT") {
        const name = a[3] instanceof Enum ? a[3].v : "", prefix = a[2] instanceof Enum ? a[2].v : "";
        let s = prefix ? PREFIX[prefix] ?? 1 : 1;
        if (name === "SQUARE_METRE") s = s * s;
        else if (name === "CUBIC_METRE") s = s * s * s;
        if (name === "GRAM") s /= 1000;
        u = { type: a[1] instanceof Enum ? a[1].v : "", scale: s, offset: name === "DEGREE_CELSIUS" ? -273.15 : 0 };
      } else if (t === "IFCCONVERSIONBASEDUNIT" || t === "IFCCONVERSIONBASEDUNITWITHOFFSET") {
        const mwu = refId(a[3]);
        if (mwu) {
          const ma = A(mwu);
          const v = num(ma[0]);
          const base = describeUnit(refId(ma[1]), d + 1);
          if (v != null && base) u = { type: a[1] instanceof Enum ? a[1].v : "", scale: v * base.scale, offset: t === "IFCCONVERSIONBASEDUNITWITHOFFSET" && typeof a[4] === "number" ? a[4] : 0 };
        }
      } else if (t === "IFCDERIVEDUNIT") {
        let s = 1;
        for (const el of refIds(a[0])) {
          const ea = A(el);
          const b = describeUnit(refId(ea[0]), d + 1);
          if (!b || typeof ea[1] !== "number") { s = null; break; }
          s *= Math.pow(b.scale, ea[1]);
        }
        if (s != null) u = { type: a[1] instanceof Enum ? a[1].v : "", scale: s, offset: 0 };
      }
      unitCache.set(id, u);
      return u;
    };
    const projectUnits = {};
    for (const type of ["IFCPROJECT", "IFCPROJECTLIBRARY"]) for (const pid of step.ofType(type)) {
      const ua = refId(get(pid, "UnitsInContext"));
      if (ua) for (const uid of refIds(A(ua)[0])) { const u = describeUnit(uid); if (u?.type && !projectUnits[u.type]) projectUnits[u.type] = u; }
    }
    const toSI = (x, measure, unitRef) => {
      const u = unitRef ? describeUnit(unitRef) : projectUnits[UNIT_OF[measure]];
      return u ? (x - u.offset) * u.scale : x;
    };
    /** STEP value → { k, v, t } (null when empty: $, *, '', (), .U.). */
    const toVal = (v, measure, unitRef) => {
      if (v == null || v === DERIVED) return null;
      if (v instanceof Typed) {
        const tn = String(v.type).toUpperCase();
        const inner = toVal(v.value, tn, unitRef);
        if (inner) inner.t = tn;
        return inner;
      }
      if (v instanceof Enum) return v.v === "T" ? { k: "b", v: true } : v.v === "F" ? { k: "b", v: false } : v.v === "U" ? null : { k: "s", v: v.v };
      if (typeof v === "number") return { k: "n", v: measure && UNIT_OF[measure] ? toSI(v, measure, unitRef) : v, t: measure || null };
      if (typeof v === "string") return v === "" ? null : { k: "s", v };
      if (v instanceof Ref) return { k: "o", v: v.id };
      if (Array.isArray(v)) return v.length ? { k: "l", v } : null;
      return null;
    };
    const typeName = (v) => (v instanceof Typed ? String(v.type).toUpperCase() : null);
    const arr = (v) => (Array.isArray(v) ? v : []);

    // ── entity and predefined type ──
    const byOccType = new Map();
    for (const [idsName, m] of MAP_2X3) byOccType.set(m.occ + "|" + m.type, idsName);
    const entityNames = (id) => {
      const t = T(id);
      const out = [t];
      if (Sc.key === "IFC2X3" && typeOf.has(id)) { const n = byOccType.get(t + "|" + T(typeOf.get(id))); if (n) out.push(n); }
      return out;
    };
    const ownPredefined = (id) => {
      const pt = get(id, "PredefinedType");
      const v = pt instanceof Enum ? pt.v : null;
      if (!v) return null;
      if (v !== "USERDEFINED") return [v];
      const user = ["ObjectType", "ElementType", "ProcessType", "ResourceType"].map((n) => strOf(get(id, n))).find((s) => s);
      return user ? [user, v] : [v];
    };
    const predefinedTypes = (id) => {
      const t = typeOf.get(id);
      if (t) { const p = ownPredefined(t); if (p && p[p.length - 1] !== "NOTDEFINED") return p; }
      return ownPredefined(id) || [];
    };
    const entityMatch = (ef, id) => entityNames(id).some((n) => matchStr(ef.name, n)) && (!ef.predefinedType || predefinedTypes(id).some((p) => matchStr(ef.predefinedType, p)));

    // ── properties ──
    const psetCache = new Map();
    const propOf = (pid) => {
      const t = T(pid), a = A(pid);
      const name = strOf(a[0]) || "";
      switch (t) {
        case "IFCPROPERTYSINGLEVALUE": return { name, kind: "single", values: [toVal(a[2], null, refId(a[3]))], dts: [typeName(a[2])] };
        case "IFCPROPERTYENUMERATEDVALUE": return { name, kind: "multi", values: arr(a[2]).map((x) => toVal(x)), dts: arr(a[2]).map(typeName) };
        case "IFCPROPERTYLISTVALUE": return { name, kind: "multi", values: arr(a[2]).map((x) => toVal(x, null, refId(a[3]))), dts: arr(a[2]).map(typeName) };
        case "IFCPROPERTYTABLEVALUE": {
          const x = [...arr(a[2]).map((v) => [v, refId(a[5])]), ...arr(a[3]).map((v) => [v, refId(a[6])])];
          return { name, kind: "multi", values: x.map(([v, u]) => toVal(v, null, u)), dts: x.map(([v]) => typeName(v)) };
        }
        case "IFCPROPERTYBOUNDEDVALUE": {
          const u = refId(a[4]);
          const upper = toVal(a[2], null, u), lower = toVal(a[3], null, u), setPoint = toVal(a[5], null, u);
          return { name, kind: "bounded", lower, upper, setPoint, values: [lower, upper, setPoint], dts: [typeName(a[3]), typeName(a[2]), typeName(a[5])].filter(Boolean) };
        }
        default:
          if (QUANTITY_MEASURE[t]) {
            const mt = QUANTITY_MEASURE[t];
            const raw = a[3] instanceof Typed ? a[3].value : a[3];
            return { name, kind: "single", values: [typeof raw === "number" ? { k: "n", v: UNIT_OF[mt] ? toSI(raw, mt, refId(a[2])) : raw, t: mt } : null], dts: [mt] };
          }
          return { name, kind: "unsupported", values: [], dts: [] }; // IfcComplexProperty, IfcPropertyReferenceValue
      }
    };
    const psetProps = (pid) => {
      if (psetCache.has(pid)) return psetCache.get(pid);
      const t = T(pid), a = A(pid);
      let r;
      if (t === "IFCPROPERTYSET") r = { name: strOf(a[2]) || "", props: refIds(a[4]).map(propOf) };
      else if (t === "IFCELEMENTQUANTITY") r = { name: strOf(a[2]) || "", props: refIds(a[5]).map(propOf) };
      else if (t === "IFCMATERIALPROPERTIES" && Sc.key !== "IFC2X3") r = { name: strOf(a[0]) || "", props: refIds(a[2]).map(propOf) };
      else if (t === "IFCEXTENDEDMATERIALPROPERTIES") r = { name: strOf(a[3]) || "", props: refIds(a[1]).map(propOf) };
      else {
        // predefined property set (IfcDoorLiningProperties …): its typed attributes are its properties
        const names = Sc.attrs(t);
        const types = Sc.attrTypes(t);
        const props = [];
        names.forEach((n, i) => {
          if (i < 4 || !types[n]) return;
          props.push({ name: n, kind: "single", values: [toVal(a[i], types[n])], dts: [types[n]] });
        });
        r = { name: strOf(a[2]) || "", props };
      }
      psetCache.set(pid, r);
      return r;
    };
    const propCache = new Map();
    const propsOf = (id) => {
      if (propCache.has(id)) return propCache.get(id);
      const t = T(id);
      let own = [], fromType = [];
      if (Sc.isA(t, "IfcTypeObject")) own = refIds(get(id, "HasPropertySets"));
      else if (t === "IFCMATERIAL" || Sc.isA(t, "IfcMaterialDefinition")) own = matProps.get(id) || [];
      else {
        own = byProps.get(id) || [];
        const ty = typeOf.get(id);
        if (ty) fromType = refIds(get(ty, "HasPropertySets"));
      }
      const out = [];
      const seen = new Set();
      const psets = new Set();
      for (const pid of own) { const ps = psetProps(pid); psets.add(ps.name); for (const p of ps.props) { out.push({ pset: ps.name, ...p }); seen.add(ps.name + "\u0000" + p.name); } }
      for (const pid of fromType) { const ps = psetProps(pid); psets.add(ps.name); for (const p of ps.props) if (!seen.has(ps.name + "\u0000" + p.name)) out.push({ pset: ps.name, ...p, inherited: true }); }
      out.psets = psets;
      propCache.set(id, out);
      return out;
    };
    // Bounded values: a simple value must equal one of the stated values (lower, upper, set point),
    // as in the official test cases; a range restriction must contain both bounds.
    const boundedOk = (V, lo, up, setPoint) => {
      if (!lo && !up) return false;
      if (V.simple != null) return [lo, up, setPoint].filter(Boolean).some((b) => matchV(V, b));
      const R = V.restriction;
      if (hasBounds(R)) {
        if ((R.minInclusive != null || R.minExclusive != null) && !lo) return false;
        if ((R.maxInclusive != null || R.maxExclusive != null) && !up) return false;
        return [lo, up].filter(Boolean).every((b) => matchV(V, b));
      }
      return [lo, up].filter(Boolean).some((b) => matchV(V, b));
    };

    // ── classifications and materials ──
    const classRef = (rid) => {
      const t = T(rid);
      if (t === "IFCCLASSIFICATION") return { system: strOf(get(rid, "Name")), codes: [] };
      if (t !== "IFCCLASSIFICATIONREFERENCE") return null;
      const codes = [];
      let system = null, cur = rid;
      for (let g = 0; cur && g < 50; g++) {
        const ct = T(cur);
        if (ct === "IFCCLASSIFICATIONREFERENCE") {
          const code = strOf(get(cur, "Identification")) ?? strOf(get(cur, "ItemReference"));
          if (code) codes.push(code);
          cur = refId(get(cur, "ReferencedSource"));
        } else {
          if (ct === "IFCCLASSIFICATION") system = strOf(get(cur, "Name"));
          break;
        }
      }
      return { system, codes };
    };
    const classesOf = (id) => {
      const refsOf = (o) => (classes.get(o) || []).map(classRef).filter(Boolean);
      const own = refsOf(id);
      const ty = typeOf.get(id);
      if (ty) { const sys = new Set(own.map((c) => c.system)); for (const c of refsOf(ty)) if (!sys.has(c.system)) own.push(c); }
      return own;
    };
    const materialNames = (id) => {
      let sel = mats.get(id);
      if (!sel?.length && typeOf.has(id)) sel = mats.get(typeOf.get(id));
      if (!sel?.length) return null;
      const names = [];
      const add = (v) => { const s = strOf(v); if (s) names.push(s); };
      const walk = (x, d = 0) => {
        if (!x || d > 8) return;
        const t = T(x);
        const sub = (attr) => walk(refId(get(x, attr)), d + 1);
        const many = (attr) => refIds(get(x, attr)).forEach((y) => walk(y, d + 1));
        if (t === "IFCMATERIAL") { add(get(x, "Name")); add(get(x, "Category")); }
        else if (t === "IFCMATERIALLIST") many("Materials");
        else if (t === "IFCMATERIALLAYERSETUSAGE") sub("ForLayerSet");
        else if (t === "IFCMATERIALLAYERSET") { add(get(x, "LayerSetName")); many("MaterialLayers"); }
        else if (t === "IFCMATERIALLAYER" || t === "IFCMATERIALLAYERWITHOFFSETS") { add(get(x, "Name")); add(get(x, "Category")); sub("Material"); }
        else if (t === "IFCMATERIALPROFILESETUSAGE" || t === "IFCMATERIALPROFILESETUSAGETAPERING") sub("ForProfileSet");
        else if (t === "IFCMATERIALPROFILESET") { add(get(x, "Name")); many("MaterialProfiles"); }
        else if (t === "IFCMATERIALPROFILE" || t === "IFCMATERIALPROFILEWITHOFFSETS") { add(get(x, "Name")); add(get(x, "Category")); sub("Material"); }
        else if (t === "IFCMATERIALCONSTITUENTSET") { add(get(x, "Name")); many("MaterialConstituents"); }
        else if (t === "IFCMATERIALCONSTITUENT") { add(get(x, "Name")); add(get(x, "Category")); sub("Material"); }
      };
      sel.forEach((s) => walk(s));
      return names;
    };

    // ── facet probes: { exists, ok, reason, actual, used } ──
    const label = (id) => `${Sc.name(T(id))} #${id}${strOf(get(id, "Name")) ? ` “${strOf(get(id, "Name"))}”` : ""}`;
    function probe(f, id) {
      switch (f.type) {
        case "entity": {
          const ok = entityMatch(f, id);
          return { exists: ok, ok, reason: ok ? "" : `is ${Sc.name(T(id))}${predefinedTypes(id).length ? ` (${predefinedTypes(id).join(" / ")})` : ""}, expected ${vText(f.name)}${f.predefinedType ? ` (${vText(f.predefinedType)})` : ""}` };
        }
        case "attribute": {
          const names = Sc.attrs(T(id));
          const types = Sc.attrTypes(T(id));
          const hits = names.map((n, i) => [n, i]).filter(([n]) => matchStr(f.name, n));
          if (!hits.length) return { exists: false, ok: false, reason: `${Sc.name(T(id))} has no attribute ${vText(f.name)}` };
          const a = A(id);
          let exists = false, ok = false, reason = "", actual = "";
          for (const [n, i] of hits) {
            const raw = a[i];
            if (raw == null || raw === DERIVED) { reason = reason || `${n} is not set`; continue; }
            exists = true;
            const v = toVal(raw, types[n]);
            if (!v) { reason = `${n} is empty`; continue; }
            if (f.value && (v.k === "o" || v.k === "l")) { reason = `${n} refers to an object or list, which cannot be compared to a value`; continue; }
            if (f.value && !matchV(f.value, v)) { reason = `${n} is ${showVal(v)}, expected ${vText(f.value)}`; actual = showVal(v); continue; }
            ok = true;
            actual = showVal(v);
          }
          return { exists, ok, reason: ok ? "" : reason, actual };
        }
        case "property": {
          const list = propsOf(id);
          const all = list.filter((p) => matchStr(f.propertySet, p.pset) && matchStr(f.baseName, p.name));
          const used = all.map((p) => [p.pset, p.name, !!p.inherited]);
          if (!all.length) return { exists: false, ok: false, reason: `no property ${vText(f.propertySet)} · ${vText(f.baseName)}`, used };
          // every matching property set must hold the property
          for (const ps of list.psets) if (matchStr(f.propertySet, ps) && !all.some((p) => p.pset === ps)) return { exists: true, ok: false, reason: `property set ${ps} has no ${vText(f.baseName)}`, used };
          for (const p of all) {
            const key = `${p.pset}.${p.name}`;
            if (p.kind === "unsupported") return { exists: true, ok: false, reason: `${key} is a complex or reference property, which IDS does not check`, used };
            let vals = p.values.filter(Boolean);
            if (!vals.length) return { exists: true, ok: false, reason: `${key} has no value`, used };
            if (f.dataType) {
              if (p.kind === "multi") {
                // lists, enumerations and tables: the values of the requested type are compared
                const typed = p.values.map((v, i) => (v && p.dts[i] === f.dataType ? v : null)).filter(Boolean);
                if (!typed.length) return { exists: true, ok: false, reason: `${key} has no ${f.dataType} value (${[...new Set(p.dts.filter(Boolean))].join(" / ") || "untyped"})`, used, actual: vals.map(showVal).join(", ") };
                vals = typed;
              } else if (!p.dts.length || p.dts.some((d) => d !== f.dataType)) return { exists: true, ok: false, reason: `${key} is ${p.dts.filter(Boolean).join(" / ") || "untyped"}, expected ${f.dataType}`, used, actual: vals.map(showVal).join(", ") };
            }
            if (f.value) {
              let ok;
              if (p.kind === "bounded") ok = boundedOk(f.value, p.lower, p.upper, p.setPoint);
              else if (p.kind === "multi") ok = f.value.restriction && hasBounds(f.value.restriction) ? vals.every((v) => matchV(f.value, v)) : vals.some((v) => matchV(f.value, v));
              else ok = matchV(f.value, vals[0]);
              if (!ok) return { exists: true, ok: false, reason: `${key} is ${vals.map(showVal).join(", ")}, expected ${vText(f.value)}`, used, actual: vals.map(showVal).join(", ") };
            }
          }
          return { exists: true, ok: true, used, actual: all.map((p) => p.values.filter(Boolean).map(showVal).join(", ")).join("; ") };
        }
        case "classification": {
          const list = classesOf(id);
          const inSystem = f.system ? list.filter((c) => c.system != null && matchStr(f.system, c.system)) : list;
          const exists = inSystem.length > 0;
          const ok = exists && (!f.value || inSystem.some((c) => c.codes.some((code) => matchStr(f.value, code))));
          const actual = list.map((c) => `${c.system ?? "?"}${c.codes.length ? " " + c.codes[0] : ""}`).join("; ");
          return { exists, any: list.length > 0, ok, actual, reason: ok ? "" : !list.length ? "not classified" : !exists ? `no classification in ${vText(f.system)} (has ${actual})` : `code is ${inSystem.map((c) => c.codes[0] || "∅").join(", ")}, expected ${vText(f.value)}` };
        }
        case "material": {
          const names = materialNames(id);
          const exists = names != null;
          const ok = exists && (!f.value || names.some((n) => matchStr(f.value, n)));
          return { exists, ok, actual: (names || []).join(", "), reason: ok ? "" : !exists ? "no material" : `materials are ${names.length ? names.map((n) => `“${n}”`).join(", ") : "unnamed"}, expected ${vText(f.value)}` };
        }
        case "partOf": {
          const want = f.relation || null;
          const seen = new Set([id]);
          let frontier = [id];
          while (frontier.length) {
            const next = [];
            for (const x of frontier) for (const p of parents.get(x) || []) {
              if (want && p.rel !== want) continue;
              if (!p.whole || seen.has(p.whole)) continue;
              seen.add(p.whole);
              if (f.entity && entityMatch(f.entity, p.whole)) return { exists: true, ok: true, actual: label(p.whole), whole: p.whole };
              next.push(p.whole);
            }
            frontier = next;
          }
          return { exists: false, ok: false, reason: `not part of ${f.entity ? vText(f.entity.name) : "?"}${want ? ` via ${want}` : ""}` };
        }
      }
      return { exists: false, ok: false, reason: `unsupported facet ${f.type}` };
    }
    const hasValueConstraint = (f) => (f.type === "property" ? !!(f.value || f.dataType) : f.type === "partOf" ? false : !!f.value);
    function evalRequirement(f, id) {
      const r = probe(f, id);
      if (f.type === "entity") return { ...r, ok: r.ok };
      if (f.cardinality === "prohibited") {
        const bad = hasValueConstraint(f) ? r.ok : r.exists;
        return { ...r, ok: !bad, reason: bad ? `prohibited, but present${r.actual ? ` (${r.actual})` : ""}` : "" };
      }
      if (f.cardinality === "optional") return { ...r, ok: !(r.any ?? r.exists) || r.ok };
      return r;
    }

    // ── candidate instances for a specification ──
    const allTypes = [...step.byType.keys()];
    const objectTypes = allTypes.filter((t) => Sc.isA(t, "IfcObjectDefinition") || Sc.isA(t, "IfcMaterialDefinition") || t === "IFCMATERIAL");
    function candidates(spec) {
      const ent = spec.applicability.find((f) => f.type === "entity");
      if (!ent) return objectTypes.flatMap((t) => step.ofType(t));
      const types = new Set(allTypes.filter((t) => matchStr(ent.name, t)));
      if (Sc.key === "IFC2X3") for (const [n, m] of MAP_2X3) if (matchStr(ent.name, n)) types.add(m.occ);
      return [...types].flatMap((t) => step.ofType(t));
    }

    // ── run ──
    const perInstance = new Map();
    const specs = doc.specs.map((spec) => {
      const issues = [...spec.issues, ...validateSpec(spec, Sc)];
      const versions = spec.ifcVersion.map((v) => v.toUpperCase());
      const applies = !versions.length || versions.some((v) => schemaKey(v) === Sc.key);
      const note = applies ? "" : `Written for ${spec.ifcVersion.join(", ")}; the model is ${Sc.key}. Checked anyway.`;
      const base = { note, index: spec.index, name: spec.name, identifier: spec.identifier, description: spec.description, cardinality: spec.cardinality, ifcVersion: spec.ifcVersion, issues, requirements: spec.requirements.map(describeFacet), applicability: spec.applicability.map(describeFacet) };
      const applicable = candidates(spec).filter((id) => spec.applicability.every((f) => probe(f, id).ok)).sort((a, b) => a - b);
      const failures = [];
      let passed = 0;
      if (spec.cardinality !== "prohibited") {
        for (const id of applicable) {
          const items = spec.requirements.map((f, k) => {
            const r = evalRequirement(f, id);
            const rec = { spec: spec.index, facet: k, type: f.type, cardinality: f.cardinality, ok: r.ok, exists: r.exists, reason: r.reason || "", actual: r.actual || "", used: r.used, whole: r.whole };
            push(perInstance, id, rec);
            return rec;
          });
          const bad = items.filter((x) => !x.ok);
          if (bad.length) failures.push({ id, items: bad });
          else passed++;
        }
      }
      let status, reason = "";
      if (spec.cardinality === "prohibited") { status = applicable.length ? "fail" : "pass"; if (applicable.length) reason = `${applicable.length} instance(s) match a prohibited specification.`; }
      else if (spec.cardinality === "required" && !applicable.length) { status = "fail"; reason = "Required specification, but no instance in the model is applicable."; }
      else status = failures.length ? "fail" : "pass";
      if (issues.length) status = "invalid";
      return { ...base, status, reason, applicable, passed, failed: failures.length, failures };
    });
    const ran = specs.filter((s) => s.status !== "skipped");
    const failingIds = new Set(specs.flatMap((s) => s.failures.map((f) => f.id)));
    return {
      schema: Sc.key, specs, perInstance, label,
      invalid: specs.some((s) => s.status === "invalid"),
      pass: ran.every((s) => s.status === "pass"),
      summary: {
        specifications: specs.length, passed: specs.filter((s) => s.status === "pass").length, failed: specs.filter((s) => s.status === "fail").length,
        invalid: specs.filter((s) => s.status === "invalid").length, skipped: specs.filter((s) => s.status === "skipped").length,
        applicableInstances: new Set(specs.flatMap((s) => s.applicable)).size, failingInstances: failingIds.size,
        requirementChecks: [...perInstance.values()].reduce((a, l) => a + l.length, 0),
        requirementFailures: [...perInstance.values()].reduce((a, l) => a + l.filter((x) => !x.ok).length, 0),
      },
      ms: (typeof performance !== "undefined" ? performance : Date).now() - t0,
      nameOf: (id) => strOf(get(id, "Name")) || "",
      guidOf: (id) => strOf(A(id)[0]) && Sc.isA(T(id), "IfcRoot") ? strOf(A(id)[0]) : "",
      classOf: (id) => Sc.name(T(id)),
    };
  }

  // ───────────────────────── graph scope ─────────────────────────
  // Graph predicates that carry the information a satisfied facet refers to.
  const FACET_PREDS = {
    material: new Set(["hasMaterial"]),
    classification: new Set(["hasClassification"]),
    partOf: new Set(["aggregates", "contains", "nests", "memberOf", "inSystem", "hasOpening", "fills", "assignedTo"]),
  };
  /**
   * Sort the knowledge graph by the exchange: nodes in scope (applicable to a specification), the
   * information each requirement asks for (present / missing), and what lies outside the exchange.
   */
  function scope(model, result) {
    const nodeOf = new Map();
    for (const n of model.nodes.values()) if (n.ifcId != null && !nodeOf.has(n.ifcId)) nodeOf.set(n.ifcId, n.id);
    const inScope = new Set();
    const unmapped = new Set();
    for (const s of result.specs) {
      if (s.status === "skipped" || s.cardinality === "prohibited") continue;
      for (const id of s.applicable) { const nid = nodeOf.get(id); if (nid) inScope.add(nid); else unmapped.add(id); }
    }
    let present = 0, missing = 0;
    const usedKeys = new Map(); // node id → Set("Pset\0Prop")
    const addKey = (nid, k) => { let s = usedKeys.get(nid); if (!s) usedKeys.set(nid, (s = new Set())); s.add(k); };
    const okTypes = new Map(); // node id → Set(facet type) satisfied
    for (const [id, items] of result.perInstance) {
      const nid = nodeOf.get(id);
      for (const it of items) {
        if (it.cardinality === "prohibited") continue;
        if (it.ok && it.exists) present++;
        else if (!it.ok) missing++;
        if (!nid) continue;
        if (it.ok && it.exists) { let s = okTypes.get(nid); if (!s) okTypes.set(nid, (s = new Set())); s.add(it.type); }
        for (const [pset, name, inherited] of it.used || []) {
          addKey(nid, pset + "\u0000" + name);
          if (inherited) { const ty = model.nodes.get(nid)?.typeId; if (ty) addKey(ty, pset + "\u0000" + name); }
        }
      }
    }
    // the exchange graph: in-scope objects, the type objects that carry required properties,
    // and the nodes reached through satisfied material / classification / partOf requirements
    const nodes = new Set(inScope);
    for (const nid of usedKeys.keys()) nodes.add(nid);
    for (const nid of inScope) {
      const ok = okTypes.get(nid);
      if (!ok) continue;
      for (const e of [...model.outE(nid), ...model.inE(nid)]) {
        const other = e.s === nid ? e.t : e.s;
        for (const ft of ok) if (FACET_PREDS[ft]?.has(e.pred)) nodes.add(other);
      }
    }
    const anyKey = new Set([...usedKeys.values()].flatMap((s) => [...s]));
    const propFilter = (n, ps, p) => {
      const k = ps.name + "\u0000" + p.name;
      if (!n) return anyKey.has(k);
      return usedKeys.get(n.id)?.has(k) || false;
    };
    // what the file contains outside the exchange
    const OBJECT_KINDS = new Set(["Element", "Spatial", "Type", "System", "Zone", "Group", "Process", "Resource", "Control", "Actor", "Document", "Project"]);
    const outside = [];
    let propsIn = 0, propsOut = 0;
    for (const n of model.nodes.values()) {
      if (!OBJECT_KINDS.has(n.kind) || n.virtual) continue;
      if (!inScope.has(n.id)) { outside.push(n.id); continue; }
      const keys = usedKeys.get(n.id);
      for (const ps of model.propertySets(n)) for (const p of ps.props) (keys?.has(ps.name + "\u0000" + p.name) ? propsIn++ : propsOut++);
    }
    const outsideByClass = {};
    for (const id of outside) { const c = model.nodes.get(id).cls || model.nodes.get(id).kind; outsideByClass[c] = (outsideByClass[c] || 0) + 1; }
    return { inScope, nodes, present, missing, outside, outsideByClass, propsIn, propsOut, propFilter, usedKeys, unmappedInstances: unmapped.size, nodeOf };
  }

  // ───────────────────────── reports ─────────────────────────
  /** One row per specification × applicable instance × requirement, plus specification-level rows. */
  function reportRows(result, doc) {
    const rows = [];
    for (const s of result.specs) {
      const spec = doc.specs[s.index];
      const head = { specification: s.name, identifier: s.identifier, specificationStatus: s.status, cardinality: s.cardinality };
      if (s.status === "skipped" || s.status === "invalid" || s.reason) rows.push({ ...head, stepId: "", globalId: "", ifcClass: "", name: "", requirement: "", requirementCardinality: "", result: s.status, detail: [s.reason, ...s.issues].filter(Boolean).join(" · ") });
      if (s.cardinality === "prohibited") {
        for (const id of s.applicable) rows.push({ ...head, stepId: id, globalId: result.guidOf(id), ifcClass: result.classOf(id), name: result.nameOf(id), requirement: "(prohibited specification)", requirementCardinality: "", result: "prohibited, but present", detail: "" });
        continue;
      }
      for (const id of s.applicable) {
        for (const it of (result.perInstance.get(id) || []).filter((x) => x.spec === s.index)) {
          rows.push({
            ...head, stepId: id, globalId: result.guidOf(id), ifcClass: result.classOf(id), name: result.nameOf(id),
            requirement: describeFacet(spec.requirements[it.facet]), requirementCardinality: it.cardinality,
            result: it.ok ? (it.exists ? "present" : "not present (allowed)") : it.cardinality === "prohibited" ? "prohibited, but present" : "missing or wrong",
            detail: it.ok ? it.actual : it.reason,
          });
        }
      }
    }
    return rows;
  }
  /** Every object of the graph and every property of the in-scope objects, with its place in the exchange. */
  function scopeRows(model, sc) {
    const rows = [];
    for (const n of model.nodes.values()) {
      if (!sc.inScope.has(n.id) && !sc.outside.includes(n.id)) continue;
      const base = { globalId: n.guid || "", stepId: n.ifcId ?? "", ifcClass: n.cls, name: n.label };
      if (!sc.inScope.has(n.id)) { rows.push({ ...base, item: "(object)", scope: "outside the exchange" }); continue; }
      rows.push({ ...base, item: "(object)", scope: "in the exchange" });
      const keys = sc.usedKeys.get(n.id);
      for (const ps of model.propertySets(n)) for (const p of ps.props) rows.push({ ...base, item: `${ps.name}.${p.name}`, scope: keys?.has(ps.name + "\u0000" + p.name) ? "required by the exchange" : "outside the exchange" });
    }
    return rows;
  }

  /** SHA-256 of a string (hex), for the provenance of the IDS file. */
  async function sha256(text) {
    const c = typeof crypto !== "undefined" ? crypto : null;
    if (!c?.subtle) return "";
    const buf = await c.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  KG.IDS = { parse, loadSchema, check, scope, reportRows, scopeRows, describeFacet, sha256, schemaKey, parseXML };
})((window.KG = window.KG || {}));
