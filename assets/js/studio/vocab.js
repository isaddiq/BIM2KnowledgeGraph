/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * vocab.js — ontology profiles, namespaces and class / predicate mappings.
 *
 * Every external IRI used here was checked against the published ontology
 * (see docs/MAPPING.md, "Vocabulary verification"). Mappings are guarded by
 * domain checks so that, for example, bot:hasStorey is only emitted between a
 * bot:Building and a bot:Storey. Anything that cannot be mapped is reported as
 * a mapping warning instead of being given an invented IRI.
 */
(function (KG) {
  "use strict";
  const S = KG.Schema;

  const VERSION = "2.0.0";            // converter version (semantic versioning)
  const MAPPING_VERSION = "2026-11-27"; // version of the mapping tables below

  const NS = {
    rdf: "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    rdfs: "http://www.w3.org/2000/01/rdf-schema#",
    owl: "http://www.w3.org/2002/07/owl#",
    xsd: "http://www.w3.org/2001/XMLSchema#",
    dcterms: "http://purl.org/dc/terms/",
    prov: "http://www.w3.org/ns/prov#",
    sh: "http://www.w3.org/ns/shacl#",
    b2kg: "https://isaddiq.github.io/BIM2KnowledgeGraph/ontology#",
    bot: "https://w3id.org/bot#",
    beo: "https://pi.pauwel.be/voc/buildingelement#",
    brick: "https://brickschema.org/schema/Brick#",
    rec: "https://w3id.org/rec#",
    ref: "https://brickschema.org/schema/Brick/ref#",
    props: "https://w3id.org/props#",
    qudt: "http://qudt.org/schema/qudt/",
    unit: "http://qudt.org/vocab/unit/",
    quantitykind: "http://qudt.org/vocab/quantitykind/",
    opm: "https://w3id.org/opm#",
    schema: "http://schema.org/",
    omg: "https://w3id.org/omg#",
    fog: "https://w3id.org/fog#",
    sosa: "http://www.w3.org/ns/sosa/",
    ssn: "http://www.w3.org/ns/ssn/",
    geo: "http://www.opengis.net/ont/geosparql#",
    s4bldg: "https://saref.etsi.org/saref4bldg/",
  };

  // ifcOWL: one ontology per IFC release. Class lists come from the
  // buildingSMART ifcOWL files (ifcowl-classes.js). IFC4x3 has no published
  // ifcOWL ontology, so ifcOWL typing is switched off for IFC4X3 models.
  const IFCOWL = {
    IFC2X3: { ns: "https://standards.buildingsmart.org/IFC/DEV/IFC2x3/TC1/OWL#", classes: "IFC2X3_TC1", label: "ifcOWL IFC2X3_TC1" },
    IFC4: { ns: "https://standards.buildingsmart.org/IFC/DEV/IFC4/ADD2_TC1/OWL#", classes: "IFC4_ADD2", label: "ifcOWL IFC4_ADD2_TC1" },
  };
  function ifcowlFor(schemaId) {
    const s = String(schemaId || "").toUpperCase();
    if (/IFC4X3|IFC4X2|IFC4X1/.test(s)) return null;
    if (/IFC2X3/.test(s)) return IFCOWL.IFC2X3;
    if (/IFC4/.test(s)) return IFCOWL.IFC4;
    return null;
  }

  // ── Ontology profiles the user can switch on and off ──
  const ONTOLOGIES = [
    { id: "bot", name: "BOT", title: "Building Topology Ontology", ns: NS.bot, default: true, core: true,
      desc: "W3C LBD CG core topology: bot:Site, Building, Storey, Space, Zone, Element with hasBuilding, hasStorey, hasSpace, containsZone, containsElement, adjacentElement, adjacentZone and hasSubElement." },
    { id: "ifcowl", name: "ifcOWL", title: "ifcOWL class alignment", ns: "(per IFC release)", default: true,
      desc: "Adds rdf:type to the ifcOWL class of the IFC release (IFC2X3_TC1 or IFC4_ADD2_TC1) when that class exists in the ontology. The complete ifcOWL graph (every STEP instance and attribute, IFCtoRDF conventions) is a separate export: Export → ifcOWL. No ifcOWL ontology exists for IFC4x3." },
    { id: "beo", name: "BEO", title: "Building Element Ontology", ns: NS.beo, default: false,
      desc: "Element classes (beo:Wall, beo:Door …) for IFC element classes with a BEO equivalent. Predefined-type subclasses are not emitted." },
    { id: "props", name: "PROPS", title: "LBD properties (level 1)", ns: NS.props, default: true,
      desc: "Property values as direct literals (props:fireRating \"EI60\"), following the LBD CG PROPS naming convention. The w3id.org/props namespace is a naming convention, not a closed vocabulary, and it did not dereference when checked." },
    { id: "qudt", name: "QUDT", title: "Quantities, units and datatypes", ns: NS.qudt, default: true,
      desc: "Quantities with a known unit become qudt:QuantityValue nodes with qudt:numericValue, qudt:hasUnit and qudt:hasQuantityKind." },
    { id: "prov", name: "PROV-O", title: "Provenance", ns: NS.prov, default: true, core: true,
      desc: "Source file entity (SHA-256), conversion activity, software agent and prov:wasDerivedFrom links from every graph node to its source." },
    { id: "brick", name: "Brick", title: "Brick Schema 1.4 (+ RealEstateCore locations)", ns: NS.brick, default: false,
      desc: "Equipment, systems and sensor points with brick:feeds, isPartOf, hasLocation and isPointOf. Brick 1.4 deprecates its location classes, so sites, buildings, storeys and spaces use rec:Site, rec:Building, rec:Level and rec:Space." },
    { id: "opm", name: "OPM", title: "Ontology for Property Management", ns: NS.opm, default: false,
      desc: "Level-3 property pattern: every property value becomes an opm:Property with an opm:CurrentPropertyState holding schema:value and generation time." },
    { id: "sosa", name: "SOSA/SSN", title: "Sensors and observations", ns: NS.sosa, default: false,
      desc: "IfcSensor as sosa:Sensor hosted (sosa:isHostedBy) by the flow element it controls (IfcRelFlowControlElements), observable properties from the sensor PredefinedType." },
    { id: "geo", name: "GeoSPARQL", title: "Site location", ns: NS.geo, default: false,
      desc: "IfcSite reference latitude / longitude as a geo:Geometry with a WKT point (CRS84, longitude latitude)." },
    { id: "omg", name: "OMG", title: "Ontology for Managing Geometry", ns: NS.omg, default: false,
      desc: "omg:hasGeometry from each product to a geometry node that references the IFC shape representation (STEP id) via fog:asIfc. Geometry itself is not embedded." },
    { id: "s4bldg", name: "SAREF4BLDG", title: "SAREF for buildings", ns: NS.s4bldg, default: false,
      desc: "s4bldg:Building, BuildingSpace, BuildingObject and the device classes Pump, Fan, Valve, Sensor, Boiler, Chiller and Damper. SAREF4BLDG has no construction element classes (walls, doors …)." },
  ];

  // ── BOT ──
  function botClass(n) {
    switch (n.cls) {
      case "IfcSite": return "bot:Site";
      case "IfcBuilding": return "bot:Building";
      case "IfcBuildingStorey": return "bot:Storey";
      case "IfcSpace": return "bot:Space";
    }
    if (n.kind === "Zone" || S.isA(n.cls, "IfcSpatialZone") || (n.kind === "Spatial" && S.isA(n.cls, "IfcSpatialElement"))) return "bot:Zone";
    if (isBotElement(n)) return "bot:Element";
    return null;
  }
  /** Physical elements only: features (openings), virtual elements, ports and annotations are not bot:Element. */
  function isBotElement(n) {
    if (n.kind !== "Element") return false;
    if (!S.isA(n.cls, "IfcElement") && n.cls !== "IfcProxy") return false;
    return !S.isA(n.cls, "IfcFeatureElement") && !S.isA(n.cls, "IfcVirtualElement");
  }
  const isZone = (c) => c === "bot:Site" || c === "bot:Building" || c === "bot:Storey" || c === "bot:Space" || c === "bot:Zone";

  /** BOT predicate for a graph edge, honouring the BOT domain / range. */
  function botPredicate(e, a, b) {
    const ca = botClass(a);
    const cb = botClass(b);
    if (!ca || !cb) return null;
    switch (e.pred) {
      case "aggregates":
      case "nests":
        if (isZone(ca) && cb === "bot:Building") return "bot:hasBuilding";
        if (isZone(ca) && cb === "bot:Storey") return "bot:hasStorey";
        if (isZone(ca) && cb === "bot:Space") return "bot:hasSpace";
        if (isZone(ca) && isZone(cb)) return "bot:containsZone";
        if (ca === "bot:Element" && cb === "bot:Element") return "bot:hasSubElement";
        return null;
      case "contains":
        return isZone(ca) && cb === "bot:Element" ? "bot:containsElement" : null;
      case "locatedIn": // element → building; BOT states it from the zone side (leading ^ = inverse)
        return ca === "bot:Element" && isZone(cb) ? "^bot:containsElement" : null;
      case "boundedBy":
        return isZone(ca) && cb === "bot:Element" ? "bot:adjacentElement" : null;
      case "adjacentTo":
        return isZone(ca) && isZone(cb) ? "bot:adjacentZone" : null;
      case "hosts":
        return ca === "bot:Element" && cb === "bot:Element" ? "bot:hasSubElement" : null;
    }
    return null;
  }

  // ── BEO (classes verified against the published ontology.ttl) ──
  const BEO = new Set(["Beam", "Chimney", "Column", "Covering", "CurtainWall", "Door", "Wall", "Window", "Slab", "Roof", "Stair", "StairFlight", "Railing", "Ramp", "RampFlight", "Footing", "Member", "Plate", "Pile", "ShadingDevice", "BuildingElementPart", "DiscreteAccessory", "Fastener"]);
  function beoClass(n) {
    if (n.kind !== "Element") return null;
    let c = n.cls;
    for (let i = 0; i < 4 && c; i++) {
      const base = c.replace(/^Ifc/, "").replace(/(StandardCase|ElementedCase)$/, "");
      if (BEO.has(base)) return "beo:" + base;
      c = S.PARENT[c];
    }
    return null;
  }

  // ── Brick 1.4 + RealEstateCore ──
  const BRICK_EQUIP = {
    IfcPump: "Pump", IfcFan: "Fan", IfcBoiler: "Boiler", IfcChiller: "Chiller", IfcValve: "Valve", IfcDamper: "Damper",
    IfcFilter: "Filter", IfcCoil: "Coil", IfcHeatExchanger: "Heat_Exchanger", IfcFlowMeter: "Meter", IfcCoolingTower: "Cooling_Tower",
    IfcLightFixture: "Luminaire", IfcCompressor: "Compressor", IfcTransformer: "Transformer", IfcHumidifier: "Humidifier",
    IfcElectricMotor: "Motor", IfcTank: "Tank", IfcSensor: "Sensor", IfcController: "Controller",
  };
  function brickClass(n) {
    switch (n.cls) {
      case "IfcSite": return "rec:Site";
      case "IfcBuilding": return "rec:Building";
      case "IfcBuildingStorey": return "rec:Level";
      case "IfcSpace": return "rec:Space";
    }
    if (n.kind === "Zone" || n.cls === "IfcSpatialZone") return "rec:Zone";
    if (n.cls === "IfcUnitaryEquipment") return n.predefinedType === "AIRHANDLER" ? "brick:Air_Handling_Unit" : "brick:HVAC_Equipment";
    if (n.cls === "IfcAirTerminal" && n.predefinedType === "DIFFUSER") return "brick:Air_Diffuser";
    if (S.isA(n.cls, "IfcTransportElement") && /ELEVATOR|LIFT/.test(n.predefinedType || "")) return "brick:Elevator";
    if (BRICK_EQUIP[n.cls]) return "brick:" + BRICK_EQUIP[n.cls];
    if (n.kind === "System" && S.isA(n.cls, "IfcSystem") && n.kind !== "Zone") return brickSystem(n);
    // Pipes, ducts, cables and fittings have no Brick class; other distribution flow elements are equipment.
    if (S.isA(n.cls, "IfcDistributionFlowElement") && !S.isA(n.cls, "IfcFlowSegment") && !S.isA(n.cls, "IfcFlowFitting")) return "brick:Equipment";
    return null;
  }
  function brickSystem(n) {
    const pt = (n.predefinedType || "").toUpperCase();
    if (/AIRCONDITIONING|HEATING|VENTILATION|EXHAUST|REFRIGERATION|CHILLEDWATER|CONDENSERWATER/.test(pt)) return "brick:HVAC_System";
    if (pt === "LIGHTING") return "brick:Lighting_System";
    if (/ELECTRICAL|POWERGENERATION|EARTHING/.test(pt)) return "brick:Electrical_System";
    if (pt === "FIREPROTECTION") return "brick:Fire_Safety_System";
    if (/DOMESTICCOLDWATER|DOMESTICHOTWATER|WATERSUPPLY/.test(pt)) return "brick:Water_System";
    return "brick:System";
  }
  const isBrickEquip = (c) => c && c.startsWith("brick:") && !/_System$|^brick:System$/.test(c);
  function brickPredicate(e, a, b) {
    const ca = brickClass(a);
    const cb = brickClass(b);
    switch (e.pred) {
      case "feeds": return ca && cb && e.attrs?.directed !== false ? "brick:feeds" : null;
      case "memberOf": return isBrickEquip(ca) && cb && /System$/.test(cb) ? "brick:isPartOf" : null;
      case "controlledBy": return ca && cb === "brick:Sensor" ? "brick:hasPoint" : null;
    }
    return null;
  }

  // ── SAREF4BLDG (device classes verified in the class index) ──
  const S4 = { IfcPump: "Pump", IfcFan: "Fan", IfcValve: "Valve", IfcSensor: "Sensor", IfcBoiler: "Boiler", IfcChiller: "Chiller", IfcDamper: "Damper" };
  function s4bldgClass(n) {
    if (n.cls === "IfcBuilding") return "s4bldg:Building";
    if (n.cls === "IfcSpace") return "s4bldg:BuildingSpace";
    if (S4[n.cls]) return "s4bldg:" + S4[n.cls];
    if (isBotElement(n)) return "s4bldg:BuildingObject";
    return null;
  }

  // ── QUDT units (every IRI below resolved with HTTP 200; an invalid unit returns 404) ──
  const SI_QUDT = {
    METRE: { "": "M", MILLI: "MilliM", CENTI: "CentiM" },
    SQUARE_METRE: { "": "M2", MILLI: "MilliM2", CENTI: "CentiM2" },
    CUBIC_METRE: { "": "M3" },
    GRAM: { "": "GM", KILO: "KiloGM" },
    SECOND: { "": "SEC", MILLI: "MilliSEC" },
    RADIAN: { "": "RAD" },
    DEGREE_CELSIUS: { "": "DEG_C" },
    KELVIN: { "": "K" },
    WATT: { "": "W", KILO: "KiloW" },
    PASCAL: { "": "PA", KILO: "KiloPA", MEGA: "MegaPA" },
    NEWTON: { "": "N" },
    JOULE: { "": "J", KILO: "KiloJ" },
    HERTZ: { "": "HZ" },
    VOLT: { "": "V" },
    AMPERE: { "": "A" },
    LUMEN: { "": "LM" },
    LUX: { "": "LUX" },
    CANDELA: { "": "CD" },
    LITRE: { "": "L" },
  };
  const CONV_QUDT = { FOOT: "FT", INCH: "IN", "SQUARE FOOT": "FT2", "CUBIC FOOT": "FT3", DEGREE: "DEG", POUND: "LB", HOUR: "HR", MINUTE: "MIN", DAY: "DAY" };
  const DERIVED_QUDT = {
    THERMALTRANSMITTANCEUNIT: "W-PER-M2-K", VOLUMETRICFLOWRATEUNIT: "M3-PER-SEC", MASSDENSITYUNIT: "KiloGM-PER-M3", THERMALCONDUCTANCEUNIT: "W-PER-M-K",
  };
  const QUANTITY_KIND = {
    LENGTHUNIT: "Length", AREAUNIT: "Area", VOLUMEUNIT: "Volume", MASSUNIT: "Mass", TIMEUNIT: "Time", POWERUNIT: "Power", THERMODYNAMICTEMPERATUREUNIT: "Temperature",
  };
  /** SI scale factor of a prefix (MILLI → 1e-3). */
  const PREFIX_SCALE = { EXA: 1e18, PETA: 1e15, TERA: 1e12, GIGA: 1e9, MEGA: 1e6, KILO: 1e3, HECTO: 1e2, DECA: 1e1, DECI: 1e-1, CENTI: 1e-2, MILLI: 1e-3, MICRO: 1e-6, NANO: 1e-9, PICO: 1e-12, FEMTO: 1e-15, ATTO: 1e-18 };

  // ── b2kg vocabulary (published as ontology/b2kg.ttl; every term used in exports is defined here) ──
  const B2KG_CLASSES = {
    Project: "An IfcProject or IfcProjectLibrary (context).",
    SpatialElement: "An IfcSpatialElement (site, building, storey, space, spatial zone …).",
    Element: "An IfcElement or other IfcProduct occurrence.",
    Model: "An IFC source model (one file) as loaded by the converter.",
    PropertySet: "An IfcPropertySet or IfcElementQuantity attached to an object.",
    Property: "One property or quantity of a property set (level-0 graphs only).",
    Material: "An IfcMaterial.",
    ClassificationReference: "An IfcClassificationReference.",
    ClassificationSystem: "An IfcClassification (classification system or edition).",
    Document: "An IfcDocumentReference or IfcDocumentInformation.",
    Port: "An IfcDistributionPort.",
    Opening: "An IfcFeatureElementSubtraction (e.g. IfcOpeningElement).",
    TypeObject: "An IfcTypeObject.",
    SystemGroup: "An IfcSystem, IfcZone or IfcGroup.",
    Process: "An IfcProcess (task, event, procedure).",
    Control: "An IfcControl (work schedule, work plan, cost item …).",
    Resource: "An IfcResource (construction resource).",
    Actor: "An IfcActor.",
    RelationshipInstance: "An objectified IFC relationship (IfcRel… instance) from which graph statements were extracted.",
    NavigationEdge: "A robot-navigation transition between two spaces with its accessibility assessment.",
    Exterior: "The building exterior, introduced to represent external doors (virtual node, not in IFC).",
  };
  const B2KG_PROPS = {
    globalId: ["IFC GlobalId (IfcRoot.GlobalId) of the source object.", "xsd:string"],
    stepId: ["STEP instance number (#id) of the source object, unique within the source file.", "xsd:integer"],
    ifcClass: ["Canonical IFC entity name of the source object.", "xsd:string"],
    kind: ["Semantic role of the node assigned by the converter (Element, Spatial, Type …).", "xsd:string"],
    discipline: ["Discipline assigned by the converter's classification rules (see b2kg:disciplineReason).", "xsd:string"],
    disciplineReason: ["Rule that assigned b2kg:discipline.", "xsd:string"],
    predefinedType: ["IFC PredefinedType enumeration value.", "xsd:string"],
    objectType: ["IfcObject.ObjectType.", "xsd:string"],
    tag: ["IfcElement.Tag.", "xsd:string"],
    longName: ["LongName attribute of spatial elements.", "xsd:string"],
    description: ["IfcRoot.Description.", "xsd:string"],
    elevation: ["IfcBuildingStorey.Elevation in the model length unit (see b2kg:lengthUnit).", "xsd:double"],
    overallWidth: ["IfcDoor / IfcWindow OverallWidth in the model length unit.", "xsd:double"],
    overallHeight: ["IfcDoor / IfcWindow OverallHeight in the model length unit.", "xsd:double"],
    presentationLayer: ["Name of the IfcPresentationLayerAssignment of the object's shape.", "xsd:string"],
    sourceModel: ["Source model (b2kg:Model) the node was extracted from.", null],
    sha256: ["SHA-256 of the source file bytes (hex).", "xsd:string"],
    ifcSchema: ["IFC schema identifier from FILE_SCHEMA.", "xsd:string"],
    lengthUnit: ["Project length unit symbol.", "xsd:string"],
    converterVersion: ["Version of the BIM2KnowledgeGraph converter.", "xsd:string"],
    mappingVersion: ["Version of the mapping tables.", "xsd:string"],
    graphProfile: ["Graph profile (resolution level) of an export.", "xsd:string"],
    hasPropertySet: ["Object → property set (IfcRelDefinesByProperties).", null],
    hasProperty: ["Property set → property (level-0 graphs).", null],
    hasQuantity: ["Object → qudt:QuantityValue of one IFC quantity or measure-typed property.", null],
    propertyName: ["Name of an IFC property or quantity.", "xsd:string"],
    propertySetName: ["Name of the property set a property or quantity belongs to.", "xsd:string"],
    value: ["Value of an IFC property (level-0 property nodes).", null],
    ifcValueType: ["IFC measure / value type of a property value (e.g. IfcLengthMeasure).", "xsd:string"],
    unitSymbol: ["Unit symbol as resolved from IFC.", "xsd:string"],
    unitSource: ["Where the unit came from: 'explicit' (on the property) or 'project-default' (IfcUnitAssignment).", "xsd:string"],
    inheritedFromType: ["True when a property set is inherited from the element's type object.", "xsd:boolean"],
    aggregates: ["IfcRelAggregates: relating object → related object.", null],
    nests: ["IfcRelNests: relating object → related object.", null],
    contains: ["IfcRelContainedInSpatialStructure: spatial element → contained element.", null],
    referencesElement: ["IfcRelReferencedInSpatialStructure: spatial element → referenced element.", null],
    isTypedBy: ["IfcRelDefinesByType: occurrence → type object.", null],
    hasMaterial: ["IfcRelAssociatesMaterial: object → material (layers, constituents and profiles resolved).", null],
    hasClassification: ["IfcRelAssociatesClassification: object → classification reference.", null],
    inClassificationSystem: ["Classification reference → its source (parent reference or IfcClassification).", null],
    hasDocument: ["IfcRelAssociatesDocument: object → document.", null],
    memberOf: ["IfcRelAssignsToGroup: object → group / system / zone.", null],
    servesBuilding: ["IfcRelServicesBuildings: system → served spatial element.", null],
    connectedTo: ["IfcRelConnectsElements (and subtypes): relating → related element.", null],
    hasPort: ["Element → distribution port (IfcRelNests / IfcRelConnectsPortToElement).", null],
    portConnectedTo: ["IfcRelConnectsPorts: relating port → related port.", null],
    fills: ["IfcRelFillsElement: filling element → opening.", null],
    hasOpening: ["IfcRelVoidsElement: host element → opening.", null],
    hasProjection: ["IfcRelProjectsElement: element → projection.", null],
    boundedBy: ["IfcRelSpaceBoundary: space → bounding element.", null],
    coveredBy: ["IfcRelCoversBldgElements / IfcRelCoversSpaces: element or space → covering.", null],
    controlledBy: ["IfcRelFlowControlElements: flow element → control element (sensor, actuator, controller).", null],
    interferesWith: ["IfcRelInterferesElements.", null],
    hasAssignment: ["IfcRelAssignsToProduct: product → assigned object.", null],
    operatesOn: ["IfcRelAssignsToProcess: process → object it operates on.", null],
    responsibleFor: ["IfcRelAssignsToActor: actor → object.", null],
    controls: ["IfcRelAssignsToControl: control (e.g. work schedule) → controlled object.", null],
    resourceFor: ["IfcRelAssignsToResource: resource → object.", null],
    precedes: ["IfcRelSequence: relating process → related process.", null],
    structurallyConnectedTo: ["IfcRelConnectsStructuralMember.", null],
    hasStructuralActivity: ["IfcRelConnectsStructuralActivity.", null],
    adheredBy: ["IfcRelAdheresToElement.", null],
    positions: ["IfcRelPositions.", null],
    relatedTo: ["Generic objectified relationship of a class with no dedicated mapping (see b2kg:ifcRelClass).", null],
    hosts: ["Derived: host element → filling element, composed from IfcRelVoidsElement ∘ IfcRelFillsElement.", null],
    feeds: ["Derived: upstream element → downstream element through connected ports whose FlowDirection states the direction.", null],
    connectedViaPorts: ["Derived: two elements whose ports are connected (IfcRelConnectsPorts) but whose flow direction is not stated. Symmetric.", null],
    adjacentTo: ["Derived: two spaces are adjacent (see the rule recorded in the provenance graph).", null],
    sharesBoundaryElement: ["Derived candidate: two spaces are bounded by the same element. Requires verification; it does not imply adjacency.", null],
    accessTo: ["Derived: two spaces are connected by a door, stair, ramp or lift that bounds both.", null],
    above: ["Derived: storey A is above storey B (from IfcBuildingStorey.Elevation).", null],
    locatedIn: ["Derived: element is located in a building / site through its storey containment chain.", null],
    navigableTo: ["Robot navigation: transition between two spaces (see b2kg:NavigationEdge).", null],
    touches: ["Geometric: triangulated geometries are within the contact tolerance but do not intersect.", null],
    intersects: ["Geometric: triangulated geometries intersect (triangle–triangle test).", null],
    near: ["Geometric: minimum triangle distance is above the contact tolerance and below the proximity distance.", null],
    origin: ["How a statement was obtained: explicit, derived, geometric or candidate.", "xsd:string"],
    ruleId: ["Identifier of the rule that derived a statement.", "xsd:string"],
    method: ["Human-readable description of the derivation method.", "xsd:string"],
    parameters: ["JSON-encoded processing parameters of a derivation.", "xsd:string"],
    verificationState: ["Verification state: source-asserted, deterministic, geometric-tolerance or requires-verification.", "xsd:string"],
    ifcRelClass: ["IFC relationship class a statement was extracted from.", "xsd:string"],
    fromRelationship: ["Statement → objectified IFC relationship instance it was extracted from.", null],
    fromAttribute: ["IFC entity attribute a statement was extracted from when no objectified relationship exists (e.g. IfcClassificationReference.ReferencedSource).", "xsd:string"],
    viaElement: ["Element through which a derived relationship holds (door, wall, opening …).", null],
    accessibility: ["Robot accessibility assessment: accessible, not-accessible or unknown.", "xsd:string"],
    accessibilityReason: ["Why an accessibility assessment was made.", "xsd:string"],
    clearWidth: ["Passage clear width in metres used for an assessment.", "xsd:double"],
    elevationDifference: ["Floor elevation difference in metres between two spaces.", "xsd:double"],
    transitionType: ["door, opening, stair, ramp, lift or boundary.", "xsd:string"],
    taskIdentification: ["IfcTask.Identification (IFC4) or TaskId (IFC2x3).", "xsd:string"],
    status: ["IfcTask.Status.", "xsd:string"],
    isMilestone: ["IfcTask.IsMilestone.", "xsd:boolean"],
    scheduleStart: ["IfcTaskTime.ScheduleStart.", "xsd:string"],
    scheduleFinish: ["IfcTaskTime.ScheduleFinish.", "xsd:string"],
    scheduleDuration: ["IfcTaskTime.ScheduleDuration (ISO 8601 duration).", "xsd:string"],
    sequenceType: ["IfcRelSequence.SequenceType.", "xsd:string"],
    massDensity: ["Material mass density as given in the IFC material properties.", "xsd:double"],
    derivedMass: ["Derived component mass = volume quantity × material mass density (single-material elements only).", "xsd:double"],
    externalSource: ["Identifier of an attached operational dataset.", "xsd:string"],
    layerIndex: ["Position of a material layer in its IfcMaterialLayerSet (1 = first).", "xsd:integer"],
    layerThickness: ["IfcMaterialLayer.LayerThickness in the model length unit.", "xsd:double"],
    constituentFraction: ["IfcMaterialConstituent.Fraction.", "xsd:double"],
    constituentName: ["IfcMaterialConstituent.Name.", "xsd:string"],
    profileName: ["Profile name of an IfcMaterialProfile.", "xsd:string"],
    materialSetName: ["Name of the material layer / constituent / profile set.", "xsd:string"],
    clearHeight: ["Passage height in metres used for an assessment.", "xsd:double"],
    isVertical: ["True when a transition connects spaces on different storeys.", "xsd:boolean"],
    timeLag: ["IfcRelSequence.TimeLag value.", "xsd:string"],
    reason: ["Explanation attached to a derived or candidate statement.", "xsd:string"],
    measuredValues: ["JSON-encoded measurements of a geometric test (overlap area, gap, angle).", "xsd:string"],
  };

  // ── Fingerprint ──
  async function sha256Hex(bytes) {
    try {
      const c = globalThis.crypto;
      if (c && c.subtle) {
        const d = await c.subtle.digest("SHA-256", bytes);
        return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
      }
    } catch (e) { /* fall through to the JS implementation */ }
    return sha256JS(bytes);
  }
  /** Plain-JS SHA-256 for contexts without SubtleCrypto (e.g. some file:// pages). */
  function sha256JS(bytes) {
    const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
    const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const len = bytes.length;
    const total = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(total);
    buf.set(bytes);
    buf[len] = 0x80;
    const bits = len * 8;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 4, bits >>> 0);
    dv.setUint32(total - 8, Math.floor(bits / 4294967296));
    const W = new Uint32Array(64);
    const r = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < total; o += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) {
        const s0 = r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
        const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return [...H].map((x) => x.toString(16).padStart(8, "0")).join("");
  }

  KG.Vocab = {
    VERSION, MAPPING_VERSION, NS, IFCOWL, ONTOLOGIES, BEO, BRICK_EQUIP, SI_QUDT, CONV_QUDT, DERIVED_QUDT, QUANTITY_KIND, PREFIX_SCALE, B2KG_CLASSES, B2KG_PROPS,
    ifcowlFor, botClass, isBotElement, botPredicate, beoClass, brickClass, brickPredicate, s4bldgClass,
  };
  KG.Prov = { VERSION, MAPPING_VERSION, sha256Hex, sha256JS };
})((window.KG = window.KG || {}));
