"""Generate small IFC4 test fixtures for BIM2KnowledgeGraph.

process-mep-fixture.ifc     MEP ports with undirected / conflicting / directed flow, a distribution
                            system, a 4D work schedule with three tasks, IfcRelSequence, task times,
                            a crew resource, and two proxies sharing one GlobalId (deliberate error).
process-mep-fixture-v2.ifc  the same model after edits, for version comparison tests:
                            valve renamed, pipe removed, pump moved out of the system,
                            new task added, one sequence removed.

Limitations: geometry-free (no shape representations), no owner history, no space boundaries.
The files follow the IFC4 STEP physical file structure but were not checked with an external
IFC validator. Deterministic GlobalIds are derived from a name hash so the files are reproducible.
Run: python tests/fixtures/make_fixtures.py
"""
import hashlib
import os

B64 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$"


def guid(name):
    h = int.from_bytes(hashlib.sha256(name.encode()).digest()[:16], "big")
    # IFC GlobalId: 22 chars, first char encodes 2 bits
    out = []
    for i in range(22):
        out.append(B64[h % 64] if i else B64[h % 4])
        h //= 64 if i else 4
    return "".join(reversed(out))


def build(version):
    v2 = version == 2
    L = []
    add = L.append
    add("#1=IFCPROJECT('%s',$,'Fixture project',$,$,$,$,(#9),#6);" % guid("project"))
    add("#6=IFCUNITASSIGNMENT((#7,#8,#12,#13));")
    add("#7=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);")
    add("#8=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);")
    add("#12=IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.);")
    add("#13=IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.);")
    add("#9=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#10,$);")
    add("#10=IFCAXIS2PLACEMENT3D(#11,$,$);")
    add("#11=IFCCARTESIANPOINT((0.,0.,0.));")
    add("#20=IFCSITE('%s',$,'Site',$,$,$,$,$,.ELEMENT.,$,$,$,$,$);" % guid("site"))
    add("#21=IFCBUILDING('%s',$,'Plant building',$,$,$,$,$,.ELEMENT.,$,$,$);" % guid("building"))
    add("#22=IFCBUILDINGSTOREY('%s',$,'Ground',$,$,$,$,$,.ELEMENT.,0.);" % guid("ground"))
    add("#23=IFCBUILDINGSTOREY('%s',$,'Upper',$,$,$,$,$,.ELEMENT.,3500.);" % guid("upper"))
    add("#30=IFCRELAGGREGATES('%s',$,$,$,#1,(#20));" % guid("agg1"))
    add("#31=IFCRELAGGREGATES('%s',$,$,$,#20,(#21));" % guid("agg2"))
    add("#32=IFCRELAGGREGATES('%s',$,$,$,#21,(#22,#23));" % guid("agg3"))
    # MEP
    add("#40=IFCPUMP('%s',$,'Pump A',$,$,$,$,'P-A',.CIRCULATOR.);" % guid("pumpA"))
    if not v2:
        add("#41=IFCPIPESEGMENT('%s',$,'Pipe 1',$,$,$,$,$,.RIGID.);" % guid("pipe1"))
    add("#42=IFCVALVE('%s',$,'%s',$,$,$,$,'V-1',.ISOLATING.);" % (guid("valve1"), "Valve V1 (replaced)" if v2 else "Valve V1"))
    add("#50=IFCDISTRIBUTIONPORT('%s',$,'A-out',$,$,$,$,.NOTDEFINED.,.PIPE.,.DOMESTICCOLDWATER.);" % guid("p50"))
    add("#51=IFCDISTRIBUTIONPORT('%s',$,'P1-in',$,$,$,$,.NOTDEFINED.,.PIPE.,.DOMESTICCOLDWATER.);" % guid("p51"))
    add("#52=IFCDISTRIBUTIONPORT('%s',$,'P1-out',$,$,$,$,.SOURCE.,.PIPE.,.DOMESTICCOLDWATER.);" % guid("p52"))
    add("#53=IFCDISTRIBUTIONPORT('%s',$,'V1-in',$,$,$,$,.SOURCE.,.PIPE.,.DOMESTICCOLDWATER.);" % guid("p53"))
    add("#54=IFCDISTRIBUTIONPORT('%s',$,'V1-out',$,$,$,$,.SOURCE.,.PIPE.,.DOMESTICCOLDWATER.);" % guid("p54"))
    add("#55=IFCDISTRIBUTIONPORT('%s',$,'A-in',$,$,$,$,.SINK.,.PIPE.,.DOMESTICCOLDWATER.);" % guid("p55"))
    add("#60=IFCRELNESTS('%s',$,$,$,#40,(#50,#55));" % guid("n60"))
    if not v2:
        add("#61=IFCRELNESTS('%s',$,$,$,#41,(#51,#52));" % guid("n61"))
    add("#62=IFCRELNESTS('%s',$,$,$,#42,(#53,#54));" % guid("n62"))
    add("#63=IFCRELCONNECTSPORTS('%s',$,$,$,#50,#51,$);" % guid("c63"))   # NOTDEFINED / NOTDEFINED -> undirected
    add("#64=IFCRELCONNECTSPORTS('%s',$,$,$,#52,#53,$);" % guid("c64"))   # SOURCE / SOURCE -> conflicting
    add("#65=IFCRELCONNECTSPORTS('%s',$,$,$,#54,#55,$);" % guid("c65"))   # SOURCE -> SINK: valve feeds pump
    add("#66=IFCRELCONTAINEDINSPATIALSTRUCTURE('%s',$,$,$,(%s),#22);" % (guid("cont"), "#40,#42,#95,#96" if v2 else "#40,#41,#42,#95,#96"))
    add("#70=IFCDISTRIBUTIONSYSTEM('%s',$,'Cold water',$,$,$,.DOMESTICCOLDWATER.);" % guid("sys"))
    add("#71=IFCRELASSIGNSTOGROUP('%s',$,$,$,(%s),$,#70);" % (guid("grp"), "#42" if v2 else "#40,#41,#42"))
    # process / 4D
    add("#80=IFCWORKSCHEDULE('%s',$,'Construction schedule',$,$,'WS-1','2026-01-05T08:00:00',$,$,$,$,'2026-01-05T08:00:00','2026-03-31T17:00:00',.PLANNED.);" % guid("ws"))
    add("#81=IFCTASK('%s',$,'Install pump',$,$,'T-100',$,'Planned',$,.F.,$,#84,.INSTALLATION.);" % guid("t81"))
    add("#82=IFCTASK('%s',$,'Pressure test',$,$,'T-110',$,'Planned',$,.F.,$,#85,.NOTDEFINED.);" % guid("t82"))
    add("#83=IFCTASK('%s',$,'Handover',$,$,'T-200',$,'Planned',$,.T.,$,$,.NOTDEFINED.);" % guid("t83"))
    add("#84=IFCTASKTIME($,$,$,.WORKTIME.,'P2D','2026-02-02T08:00:00','2026-02-03T17:00:00',$,$,$,$,$,$,$,$,$,$,$,$,$);")
    add("#85=IFCTASKTIME($,$,$,.WORKTIME.,'P1D','2026-02-04T08:00:00','2026-02-04T17:00:00',$,$,$,$,$,$,$,$,$,$,$,$,$);")
    add("#86=IFCRELSEQUENCE('%s',$,$,$,#81,#82,$,.FINISH_START.,$);" % guid("s86"))
    if not v2:
        add("#87=IFCRELSEQUENCE('%s',$,$,$,#82,#83,$,.FINISH_START.,$);" % guid("s87"))
    add("#88=IFCRELASSIGNSTOPROCESS('%s',$,$,$,(#40),$,#81,$);" % guid("ap"))
    add("#89=IFCRELASSIGNSTOCONTROL('%s',$,$,$,(%s),$,#80);" % (guid("ac"), "#81,#82,#83,#97" if v2 else "#81,#82,#83"))
    add("#90=IFCCREWRESOURCE('%s',$,'Plumbing crew',$,$,'R-1',$,$,$,$,.CREW.);" % guid("crew"))
    add("#91=IFCRELASSIGNSTORESOURCE('%s',$,$,$,(#81),$,#90);" % guid("ar"))
    if v2:
        add("#97=IFCTASK('%s',$,'Commissioning',$,$,'T-150',$,'Planned',$,.F.,$,$,.NOTDEFINED.);" % guid("t97"))
    # deliberate data-quality issue: two objects with the same GlobalId
    dup = guid("duplicate")
    add("#95=IFCBUILDINGELEMENTPROXY('%s',$,'Proxy A',$,$,$,$,$,$);" % dup)
    add("#96=IFCBUILDINGELEMENTPROXY('%s',$,'Proxy B',$,$,$,$,$,$);" % dup)
    head = [
        "ISO-10303-21;",
        "HEADER;",
        "FILE_DESCRIPTION(('ViewDefinition [ReferenceView_V1.2]','Comment [BIM2KG test fixture, see tests/fixtures/make_fixtures.py]'),'2;1');",
        "FILE_NAME('process-mep-fixture%s.ifc','2026-11-28T00:00:00',('Saddiq Ur Rehman'),('BIM2KG'),'make_fixtures.py','make_fixtures.py','');" % ("-v2" if v2 else ""),
        "FILE_SCHEMA(('IFC4'));",
        "ENDSEC;",
        "DATA;",
    ]
    return "\n".join(head + L + ["ENDSEC;", "END-ISO-10303-21;", ""])


here = os.path.dirname(os.path.abspath(__file__))
for v, name in [(1, "process-mep-fixture.ifc"), (2, "process-mep-fixture-v2.ifc")]:
    with open(os.path.join(here, name), "w", encoding="ascii", newline="\n") as f:
        f.write(build(v))
    print("wrote", name)
