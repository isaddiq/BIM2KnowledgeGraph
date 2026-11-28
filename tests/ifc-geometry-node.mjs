// Extract world-space triangles per product with web-ifc (Node), for geometric tests.
import * as W from "web-ifc";
import fs from "node:fs";
export async function productTriangles(file) {
  const api = new W.IfcAPI();
  await api.Init();
  const id = api.OpenModel(new Uint8Array(fs.readFileSync(file)));
  const out = new Map();
  api.StreamAllMeshes(id, (m) => {
    const parts = [];
    for (let i = 0; i < m.geometries.size(); i++) {
      const pg = m.geometries.get(i);
      const g = api.GetGeometry(id, pg.geometryExpressID);
      const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
      const ix = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
      const T = pg.flatTransformation;
      const tri = new Float32Array(ix.length * 3);
      for (let k = 0; k < ix.length; k++) {
        const o = ix[k] * 6, x = v[o], y = v[o + 1], z = v[o + 2];
        tri[k * 3] = T[0] * x + T[4] * y + T[8] * z + T[12];
        tri[k * 3 + 1] = T[1] * x + T[5] * y + T[9] * z + T[13];
        tri[k * 3 + 2] = T[2] * x + T[6] * y + T[10] * z + T[14];
      }
      parts.push(tri);
      g.delete?.();
    }
    const len = parts.reduce((s, p) => s + p.length, 0);
    const all = new Float32Array(len);
    let o = 0;
    for (const p of parts) { all.set(p, o); o += p.length; }
    out.set(m.expressID, all);
  });
  api.CloseModel(id);
  return out;
}
