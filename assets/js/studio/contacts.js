/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * contacts.js — geometric contact inference between products on triangulated
 * geometry (from web-ifc, world coordinates in metres).
 *
 *   broad phase : axis-aligned bounding boxes (expanded by the tolerance), sweep and prune
 *   narrow phase: exact triangle tests
 *     intersects — an edge of one triangle crosses the interior of a triangle of the other
 *                  product with both edge end points strictly on opposite sides of its
 *                  plane (penetration > eps); coplanar overlap is not counted as intersection
 *     touches    — no intersection and minimum triangle distance ≤ contactTol
 *     near       — minimum triangle distance in (contactTol, nearDist] (only when nearDist > 0)
 * Bounding-box overlaps that pass none of these tests are counted as broad-phase
 * false positives and produce no relationship.
 */
(function (KG) {
  "use strict";

  const EPS = 1e-6;

  function aabbOf(t) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < t.length; i += 3) {
      for (let a = 0; a < 3; a++) {
        if (t[i + a] < b[a]) b[a] = t[i + a];
        if (t[i + a] > b[a + 3]) b[a + 3] = t[i + a];
      }
    }
    return b;
  }
  const overlap = (a, b, pad) => a[0] - pad <= b[3] && b[0] - pad <= a[3] && a[1] - pad <= b[4] && b[1] - pad <= a[4] && a[2] - pad <= b[5] && b[2] - pad <= a[5];

  // ── vector helpers on plain arrays ──
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const tri = (T, k) => [[T[k], T[k + 1], T[k + 2]], [T[k + 3], T[k + 4], T[k + 5]], [T[k + 6], T[k + 7], T[k + 8]]];

  /** Segment p→q strictly crosses the plane of triangle (a,b,c) inside the triangle. */
  function segCrossesTri(p, q, a, b, c) {
    const n = cross(sub(b, a), sub(c, a));
    const nl = Math.hypot(n[0], n[1], n[2]);
    if (nl < 1e-12) return false;
    const dp = dot(n, sub(p, a)) / nl;
    const dq = dot(n, sub(q, a)) / nl;
    if (!((dp > EPS && dq < -EPS) || (dp < -EPS && dq > EPS))) return false;
    const t = dp / (dp - dq);
    const x = [p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])];
    // barycentric inside test (strict interior with tolerance)
    const c0 = dot(n, cross(sub(b, a), sub(x, a)));
    const c1 = dot(n, cross(sub(c, b), sub(x, b)));
    const c2 = dot(n, cross(sub(a, c), sub(x, c)));
    const tol = -1e-9 * nl * nl;
    return (c0 > tol && c1 > tol && c2 > tol) || (c0 < -tol && c1 < -tol && c2 < -tol);
  }
  function trisIntersect(A, B) {
    for (let i = 0; i < 3; i++) if (segCrossesTri(A[i], A[(i + 1) % 3], B[0], B[1], B[2])) return true;
    for (let i = 0; i < 3; i++) if (segCrossesTri(B[i], B[(i + 1) % 3], A[0], A[1], A[2])) return true;
    return false;
  }
  /** Closest point on triangle to p (Ericson, Real-Time Collision Detection 5.1.5). */
  function closestOnTri(p, a, b, c) {
    const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
    const d1 = dot(ab, ap), d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return a;
    const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return b;
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]]; }
    const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return c;
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]]; }
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])]; }
    const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
    return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w];
  }
  /** Squared distance between segments p1q1 and p2q2 (Ericson 5.1.9). */
  function segSegDist2(p1, q1, p2, q2) {
    const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
    const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r);
    let s, t;
    if (a <= 1e-18 && e <= 1e-18) return dot(r, r);
    if (a <= 1e-18) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
    else {
      const c = dot(d1, r);
      if (e <= 1e-18) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else {
        const b = dot(d1, d2), den = a * e - b * b;
        s = den !== 0 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
        t = (b * s + f) / e;
        if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
        else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
      }
    }
    const c1 = [p1[0] + d1[0] * s, p1[1] + d1[1] * s, p1[2] + d1[2] * s];
    const c2 = [p2[0] + d2[0] * t, p2[1] + d2[1] * t, p2[2] + d2[2] * t];
    const d = sub(c1, c2);
    return dot(d, d);
  }
  function triDist2(A, B) {
    let m = Infinity;
    for (const p of A) { const c = closestOnTri(p, B[0], B[1], B[2]); const d = sub(p, c); m = Math.min(m, dot(d, d)); }
    for (const p of B) { const c = closestOnTri(p, A[0], A[1], A[2]); const d = sub(p, c); m = Math.min(m, dot(d, d)); }
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) m = Math.min(m, segSegDist2(A[i], A[(i + 1) % 3], B[j], B[(j + 1) % 3]));
    return m;
  }
  /** Indices (×9) of triangles of T whose box overlaps `box` expanded by pad. */
  function trisNear(T, box, pad) {
    const out = [];
    for (let k = 0; k < T.length; k += 9) {
      const tb = aabbOf(T.subarray ? T.subarray(k, k + 9) : T.slice(k, k + 9));
      if (overlap(tb, box, pad)) out.push(k);
    }
    return out;
  }

  /**
   * products: [{ id, cls, tris: Float32Array (9 numbers per triangle, world metres) }]
   * opts: { contactTol = 0.002, nearDist = 0, maxPairWork = 4e6, onProgress }
   */
  async function compute(products, opts = {}) {
    const contactTol = opts.contactTol ?? 0.002;
    const nearDist = opts.nearDist ?? 0;
    const pad = Math.max(contactTol, nearDist);
    const maxWork = opts.maxPairWork ?? 4e6;
    const items = products.filter((p) => p.tris && p.tris.length >= 9).map((p) => ({ ...p, box: aabbOf(p.tris) }));
    items.sort((a, b) => a.box[0] - b.box[0]);
    const relations = [];
    const stats = { products: items.length, candidatePairs: 0, intersects: 0, touches: 0, near: 0, broadPhaseOnly: 0, skippedComplex: 0, ms: 0 };
    const t0 = performance.now();
    let done = 0;
    for (let i = 0; i < items.length; i++) {
      const A = items[i];
      for (let j = i + 1; j < items.length && items[j].box[0] - pad <= A.box[3]; j++) {
        const B = items[j];
        if (!overlap(A.box, B.box, pad)) continue;
        stats.candidatePairs++;
        const ta = trisNear(A.tris, B.box, pad);
        const tb = trisNear(B.tris, A.box, pad);
        if (!ta.length || !tb.length) { stats.broadPhaseOnly++; continue; }
        if (ta.length * tb.length > maxWork) { stats.skippedComplex++; continue; }
        const TA = ta.map((k) => tri(A.tris, k));
        const TB = tb.map((k) => tri(B.tris, k));
        let hit = false;
        for (const x of TA) { for (const y of TB) if (trisIntersect(x, y)) { hit = true; break; } if (hit) break; }
        if (hit) { relations.push({ a: A.id, b: B.id, type: "intersects", minDist: 0 }); stats.intersects++; continue; }
        let m2 = Infinity;
        const tol2 = contactTol * contactTol;
        outer: for (const x of TA) for (const y of TB) { m2 = Math.min(m2, triDist2(x, y)); if (m2 <= tol2) break outer; }
        const d = Math.sqrt(m2);
        if (d <= contactTol) { relations.push({ a: A.id, b: B.id, type: "touches", minDist: d }); stats.touches++; }
        else if (nearDist > 0 && d <= nearDist) { relations.push({ a: A.id, b: B.id, type: "near", minDist: d }); stats.near++; }
        else stats.broadPhaseOnly++;
      }
      if (opts.onProgress && ++done % 200 === 0) await opts.onProgress(done / items.length);
    }
    stats.ms = performance.now() - t0;
    return { relations, stats, params: { contactTolM: contactTol, nearDistM: nearDist } };
  }

  const METHOD = "Triangulated product geometry (web-ifc). Broad phase: bounding boxes expanded by the tolerance. Narrow phase: exact triangle–triangle tests — intersects when an edge of one triangle strictly crosses the interior of another (penetration > 1e-6 m); touches when there is no intersection and the minimum triangle distance ≤ contactTol; near when the distance ≤ nearDist. Bounding-box overlap alone never creates a relationship.";

  /** Add contact results to the model as geometric edges (rule R-GEOM-CONTACT). */
  function apply(m, res) {
    let added = 0;
    for (const r of res.relations) {
      if (m.addEdge(r.a, r.b, r.type, { origin: "geometric", ruleId: "R-GEOM-CONTACT", rule: "Geometric contact", method: METHOD, verification: "geometric-tolerance", params: res.params, measured: { minDistM: +r.minDist.toFixed(6) }, sources: [r.a, r.b] })) added++;
    }
    m.buildIndex();
    m.computeCatalogs();
    return added;
  }

  KG.Contacts = { compute, apply, METHOD, trisIntersect, triDist2, aabbOf };
})((window.KG = window.KG || {}));
