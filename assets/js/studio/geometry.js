/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * geometry.js — lightweight geometry read directly from the STEP index:
 * object placements (IfcLocalPlacement chains) and space-boundary connection
 * surfaces (IfcCurveBoundedPlane, IfcFaceBasedSurfaceModel). Used by the
 * enrichment rules for geometric space adjacency. Full product geometry is not
 * evaluated here (see viewer3d.js, which uses web-ifc for that).
 */
(function (KG) {
  "use strict";
  const { refId, refIds } = KG.Step;

  // ── 4×4 affine matrices as [r00 r01 r02 tx; r10 r11 r12 ty; r20 r21 r22 tz] (12 numbers) ──
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  function mul(a, b) {
    const o = new Array(12);
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) o[r * 4 + c] = a[r * 4] * b[c] + a[r * 4 + 1] * b[4 + c] + a[r * 4 + 2] * b[8 + c];
      o[r * 4 + 3] = a[r * 4] * b[3] + a[r * 4 + 1] * b[7] + a[r * 4 + 2] * b[11] + a[r * 4 + 3];
    }
    return o;
  }
  const apply = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * (p[2] || 0) + m[3], m[4] * p[0] + m[5] * p[1] + m[6] * (p[2] || 0) + m[7], m[8] * p[0] + m[9] * p[1] + m[10] * (p[2] || 0) + m[11]];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const len = (a) => Math.hypot(a[0], a[1], a[2]);
  const norm = (a) => {
    const l = len(a) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };

  class GeometryReader {
    constructor(step) {
      this.step = step;
      this.placementCache = new Map();
    }
    point(id) {
      const a = this.step.args(id);
      const c = Array.isArray(a[0]) ? a[0] : [];
      return [+c[0] || 0, +c[1] || 0, +c[2] || 0];
    }
    direction(id, fallback) {
      if (!id) return fallback;
      const a = this.step.args(id);
      const c = Array.isArray(a[0]) ? a[0] : [];
      const v = [+c[0] || 0, +c[1] || 0, +c[2] || 0];
      return len(v) > 1e-12 ? norm(v) : fallback;
    }
    /** IfcAxis2Placement3D / 2D → matrix. */
    axis(id) {
      if (!id) return I;
      const t = this.step.type(id);
      const a = this.step.args(id);
      const o = a[0] ? this.point(refId(a[0])) : [0, 0, 0];
      if (t === "IFCAXIS2PLACEMENT2D") {
        const x = this.direction(refId(a[1]), [1, 0, 0]);
        return [x[0], -x[1], 0, o[0], x[1], x[0], 0, o[1], 0, 0, 1, 0];
      }
      if (t !== "IFCAXIS2PLACEMENT3D") return I;
      const z = this.direction(refId(a[1]), [0, 0, 1]);
      let x = this.direction(refId(a[2]), Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
      // Gram–Schmidt: make X orthogonal to Z (IFC "P" function)
      x = norm(sub(x, z.map((v) => v * dot(x, z))));
      const y = cross(z, x);
      return [x[0], y[0], z[0], o[0], x[1], y[1], z[1], o[1], x[2], y[2], z[2], o[2]];
    }
    /** IfcLocalPlacement chain → world matrix (cached). */
    placement(id, depth = 0) {
      if (!id) return I;
      if (this.placementCache.has(id)) return this.placementCache.get(id);
      let m = I;
      if (this.step.type(id) === "IFCLOCALPLACEMENT" && depth < 40) {
        const a = this.step.args(id);
        const parent = refId(a[0]);
        m = mul(parent ? this.placement(parent, depth + 1) : I, this.axis(refId(a[1])));
      }
      this.placementCache.set(id, m);
      return m;
    }
    /** World matrix of a product (IfcProduct.ObjectPlacement is attribute 5). */
    productMatrix(productId) {
      const a = this.step.args(productId);
      return this.placement(refId(a[5]));
    }
    /** Points of a bounded curve in its own 2D/3D coordinates (polylines, poly loops, composite and indexed curves). */
    curvePoints(id, depth = 0) {
      if (!id || depth > 6) return [];
      const t = this.step.type(id);
      const a = this.step.args(id);
      if (t === "IFCPOLYLINE") return refIds(a[0]).map((p) => this.point(p));
      if (t === "IFCPOLYLOOP") return refIds(a[0]).map((p) => this.point(p));
      if (t === "IFCINDEXEDPOLYCURVE") {
        const pl = refId(a[0]);
        const coords = pl ? this.step.args(pl)[0] : [];
        return (Array.isArray(coords) ? coords : []).map((c) => [+c[0] || 0, +c[1] || 0, +c[2] || 0]);
      }
      if (t === "IFCCOMPOSITECURVE") {
        const out = [];
        for (const seg of refIds(a[0])) {
          const sa = this.step.args(seg);
          const pts = this.curvePoints(refId(sa[2]), depth + 1);
          if (sa[1] && sa[1].v === "F") pts.reverse();
          out.push(...pts);
        }
        return out;
      }
      return [];
    }
    /**
     * Polygons (world coordinates) of a space-boundary connection geometry.
     * The geometry is expressed in the object coordinate system of the relating space.
     * Returns { polygons: [[p…]…], supported: bool, type }.
     */
    boundaryPolygons(connId, spaceMatrix) {
      if (!connId) return { polygons: [], supported: false, type: "none" };
      const ct = this.step.type(connId);
      if (ct !== "IFCCONNECTIONSURFACEGEOMETRY") return { polygons: [], supported: false, type: ct };
      const surf = refId(this.step.args(connId)[0]);
      const st = this.step.type(surf);
      const sa = this.step.args(surf);
      const clean = (pts) => {
        const out = [];
        for (const p of pts) if (!out.length || len(sub(p, out[out.length - 1])) > 1e-9) out.push(p);
        if (out.length > 1 && len(sub(out[0], out[out.length - 1])) < 1e-9) out.pop();
        return out;
      };
      if (st === "IFCCURVEBOUNDEDPLANE") {
        const plane = refId(sa[0]);
        const pos = plane && this.step.type(plane) === "IFCPLANE" ? refId(this.step.args(plane)[0]) : null;
        const m = mul(spaceMatrix, this.axis(pos));
        const pts = clean(this.curvePoints(refId(sa[1])).map((p) => apply(m, [p[0], p[1], 0])));
        return { polygons: pts.length >= 3 ? [pts] : [], supported: true, type: st };
      }
      if (st === "IFCFACEBASEDSURFACEMODEL" || st === "IFCSHELLBASEDSURFACEMODEL") {
        const polys = [];
        for (const set of refIds(sa[0])) {
          for (const face of refIds(this.step.args(set)[0])) {
            for (const bound of refIds(this.step.args(face)[0])) {
              const loop = refId(this.step.args(bound)[0]);
              const pts = clean(this.curvePoints(loop).map((p) => apply(spaceMatrix, p)));
              if (pts.length >= 3 && this.step.type(bound) === "IFCFACEOUTERBOUND") polys.push(pts);
              else if (pts.length >= 3 && !polys.length) polys.push(pts);
            }
          }
        }
        return { polygons: polys, supported: true, type: st };
      }
      return { polygons: [], supported: false, type: st || "none" };
    }
  }

  // ── Planar polygon helpers ──
  /** Newell normal, centroid and area of a planar 3D polygon. */
  function planeOf(poly) {
    let nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i];
      const q = poly[(i + 1) % poly.length];
      nx += (p[1] - q[1]) * (p[2] + q[2]);
      ny += (p[2] - q[2]) * (p[0] + q[0]);
      nz += (p[0] - q[0]) * (p[1] + q[1]);
      cx += p[0]; cy += p[1]; cz += p[2];
    }
    const n = [nx, ny, nz];
    const area = len(n) / 2;
    const k = poly.length || 1;
    return { normal: norm(n), centroid: [cx / k, cy / k, cz / k], area };
  }
  function basis(normal) {
    const u = norm(Math.abs(normal[0]) < 0.9 ? cross(normal, [1, 0, 0]) : cross(normal, [0, 1, 0]));
    const v = cross(normal, u);
    return { u, v };
  }
  const to2D = (poly, origin, B) => poly.map((p) => {
    const d = sub(p, origin);
    return [dot(d, B.u), dot(d, B.v)];
  });
  function area2D(p) {
    let s = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  }
  function isConvex(p) {
    let sign = 0;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], c = p[(i + 2) % p.length];
      const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(z) < 1e-12) continue;
      if (!sign) sign = Math.sign(z);
      else if (Math.sign(z) !== sign) return false;
    }
    return true;
  }
  /** Sutherland–Hodgman clip of `subject` by convex counter-clockwise `clip`. */
  function clipConvex(subject, clip) {
    let out = subject;
    for (let i = 0; i < clip.length && out.length; i++) {
      const a = clip[i], b = clip[(i + 1) % clip.length];
      const inside = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= -1e-12;
      const inter = (p, q) => {
        const dx = q[0] - p[0], dy = q[1] - p[1];
        const ex = b[0] - a[0], ey = b[1] - a[1];
        const den = dx * ey - dy * ex;
        if (Math.abs(den) < 1e-18) return p;
        const t = ((a[0] - p[0]) * ey - (a[1] - p[1]) * ex) / den;
        return [p[0] + t * dx, p[1] + t * dy];
      };
      const inp = out;
      out = [];
      for (let k = 0; k < inp.length; k++) {
        const cur = inp[k], prev = inp[(k + inp.length - 1) % inp.length];
        const ci = inside(cur), pi = inside(prev);
        if (ci) {
          if (!pi) out.push(inter(prev, cur));
          out.push(cur);
        } else if (pi) out.push(inter(prev, cur));
      }
    }
    return out;
  }
  function pointInPoly(pt, poly) {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1] + 1e-300) + a[0]) c = !c;
    }
    return c;
  }
  /** Overlap area of two 2D polygons: exact for convex pairs, raster estimate (64×64) otherwise. */
  function overlapArea2D(p, q) {
    const ccw = (x) => (area2D(x) < 0 ? x.slice().reverse() : x);
    p = ccw(p);
    q = ccw(q);
    if (isConvex(q)) return { area: Math.abs(area2D(clipConvex(p, q))), method: "exact (Sutherland–Hodgman)" };
    if (isConvex(p)) return { area: Math.abs(area2D(clipConvex(q, p))), method: "exact (Sutherland–Hodgman)" };
    const xs = [...p, ...q].map((v) => v[0]), ys = [...p, ...q].map((v) => v[1]);
    const x0 = Math.max(Math.min(...p.map((v) => v[0])), Math.min(...q.map((v) => v[0])));
    const x1 = Math.min(Math.max(...p.map((v) => v[0])), Math.max(...q.map((v) => v[0])));
    const y0 = Math.max(Math.min(...p.map((v) => v[1])), Math.min(...q.map((v) => v[1])));
    const y1 = Math.min(Math.max(...p.map((v) => v[1])), Math.max(...q.map((v) => v[1])));
    if (x1 <= x0 || y1 <= y0 || !xs.length || !ys.length) return { area: 0, method: "raster estimate" };
    const N = 64;
    let hit = 0;
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const pt = [x0 + ((i + 0.5) * (x1 - x0)) / N, y0 + ((j + 0.5) * (y1 - y0)) / N];
      if (pointInPoly(pt, p) && pointInPoly(pt, q)) hit++;
    }
    return { area: (hit / (N * N)) * (x1 - x0) * (y1 - y0), method: "raster estimate (64×64)" };
  }

  /**
   * Facing test between two boundary surfaces (world coordinates, model length units).
   * Surfaces face each other when their planes are parallel within `angleTolDeg`, the
   * distance between the planes is at most `maxGap` and the projected overlap area is
   * at least `minOverlap`.
   */
  function facing(polysA, polysB, { angleTolDeg = 5, maxGap, minOverlap }) {
    let best = null;
    const cosTol = Math.cos((angleTolDeg * Math.PI) / 180);
    for (const pa of polysA) {
      const A = planeOf(pa);
      if (A.area <= 0) continue;
      for (const pb of polysB) {
        const B = planeOf(pb);
        if (B.area <= 0) continue;
        const c = Math.abs(dot(A.normal, B.normal));
        if (c < cosTol) continue;
        const gap = Math.abs(dot(sub(B.centroid, A.centroid), A.normal));
        if (gap > maxGap) continue;
        const Bs = basis(A.normal);
        const ov = overlapArea2D(to2D(pa, A.centroid, Bs), to2D(pb, A.centroid, Bs));
        if (!best || ov.area > best.overlap) best = { overlap: ov.area, gap, angle: (Math.acos(Math.min(1, c)) * 180) / Math.PI, areaMethod: ov.method };
      }
    }
    if (!best) return { facing: false, reason: "no parallel surfaces within the gap tolerance" };
    best.facing = best.overlap >= minOverlap;
    if (!best.facing) best.reason = "overlap below minimum";
    return best;
  }

  KG.Geometry = { GeometryReader, planeOf, overlapArea2D, facing, clipConvex, isConvex, area2D, mul, apply, I };
})((window.KG = window.KG || {}));
