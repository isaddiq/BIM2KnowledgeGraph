/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * viewer3d.js — IFC 3D viewer synchronised with the knowledge graph.
 * web-ifc (WebAssembly) triangulates the model in the browser; three.js renders
 * it as two BatchedMesh objects (opaque / transparent) so the whole model is a
 * handful of draw calls. Geometry shared by several products (mapped items) is
 * stored once. Rendering happens only while something changes.
 * Identity: web-ifc expressID = STEP instance id = graph node "#<id>".
 */
(function (KG) {
  "use strict";
  const WEBIFC = "0.0.81";
  const THREE_V = "0.170.0";
  const SEL = 0xe0560f;
  const HOVER = 0x4f8cff;
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

  class Viewer {
    constructor(el, hooks) {
      this.el = el;
      this.hooks = hooks; // { onPick(stepId|null, additive), onStatus(text), describe(stepId), storeys() }
      this.meshes = new Map(); // expressID → [{ batch, id }]
      this.triangles = new Map(); // expressID → Float32Array (world, metres) for geometric enrichment
      this.boxes = new Map(); // expressID → [minx,miny,minz,maxx,maxy,maxz]
      this.ready = false;
      this.selected = new Set();
      this.hidden = new Set();
      this.isolated = null;
      this.storeyFilter = null;
      this.hovered = null;
      this.needsRender = true;
    }

    async load(bytes, fileName) {
      const status = (t) => this.hooks.onStatus?.(t);
      status("Loading 3D engine…");
      const [THREE, { OrbitControls }, WebIFC] = await Promise.all([
        import(`https://cdn.jsdelivr.net/npm/three@${THREE_V}/build/three.module.js`),
        import(`https://cdn.jsdelivr.net/npm/three@${THREE_V}/examples/jsm/controls/OrbitControls.js`),
        import(`https://cdn.jsdelivr.net/npm/web-ifc@${WEBIFC}/web-ifc-api.js`),
      ]);
      this.THREE = THREE;
      const api = new WebIFC.IfcAPI();
      api.SetWasmPath(`https://cdn.jsdelivr.net/npm/web-ifc@${WEBIFC}/`, true);
      await api.Init(undefined, true);
      this.api = api;
      this.init3(THREE, OrbitControls);
      status("Triangulating " + (fileName || "model") + "…");
      await new Promise((r) => setTimeout(r, 0));
      const t0 = performance.now();
      const mid = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true });
      this.modelID = mid;

      // ── pass 1: collect unique geometries and placements ──
      const geoms = new Map(); // geometryExpressID → { pos, nor, idx }
      const places = []; // { product, geom, matrix, color }
      api.StreamAllMeshes(mid, (fm) => {
        for (let i = 0; i < fm.geometries.size(); i++) {
          const pg = fm.geometries.get(i);
          if (!geoms.has(pg.geometryExpressID)) {
            const g = api.GetGeometry(mid, pg.geometryExpressID);
            const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
            const ix = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
            const pos = new Float32Array(v.length / 2), nor = new Float32Array(v.length / 2);
            for (let k = 0, j = 0; k < v.length; k += 6, j += 3) {
              pos[j] = v[k]; pos[j + 1] = v[k + 1]; pos[j + 2] = v[k + 2];
              nor[j] = v[k + 3]; nor[j + 1] = v[k + 4]; nor[j + 2] = v[k + 5];
            }
            geoms.set(pg.geometryExpressID, { pos, nor, idx: new Uint32Array(ix) });
            g.delete?.();
          }
          const c = pg.color;
          places.push({ product: fm.expressID, geom: pg.geometryExpressID, matrix: Array.from(pg.flatTransformation), color: [c.x, c.y, c.z, c.w] });
        }
      });

      // ── world triangles + product boxes (enrichment, fitting, section range) ──
      let tris = 0;
      const parts = new Map();
      for (const p of places) {
        const g = geoms.get(p.geom), T = p.matrix, ix = g.idx, pos = g.pos;
        const w = new Float32Array(ix.length * 3);
        const b = this.boxes.get(p.product) || [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (let k = 0; k < ix.length; k++) {
          const o = ix[k] * 3, x = pos[o], y = pos[o + 1], z = pos[o + 2];
          const X = T[0] * x + T[4] * y + T[8] * z + T[12], Y = T[1] * x + T[5] * y + T[9] * z + T[13], Z = T[2] * x + T[6] * y + T[10] * z + T[14];
          w[k * 3] = X; w[k * 3 + 1] = Y; w[k * 3 + 2] = Z;
          if (X < b[0]) b[0] = X; if (Y < b[1]) b[1] = Y; if (Z < b[2]) b[2] = Z;
          if (X > b[3]) b[3] = X; if (Y > b[4]) b[4] = Y; if (Z > b[5]) b[5] = Z;
        }
        this.boxes.set(p.product, b);
        if (!parts.has(p.product)) parts.set(p.product, []);
        parts.get(p.product).push(w);
        tris += ix.length / 3;
      }
      for (const [id, list] of parts) {
        const all = new Float32Array(list.reduce((s, a) => s + a.length, 0));
        let o = 0;
        for (const a of list) { all.set(a, o); o += a.length; }
        this.triangles.set(id, all);
      }

      // ── pass 2: batched meshes ──
      this.clip = new THREE.Plane(new THREE.Vector3(0, -1, 0), 1e9);
      const mat = (transparent) => new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent, opacity: transparent ? 0.42 : 1, depthWrite: !transparent, clippingPlanes: [this.clip], polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      const build = (list, material) => {
        if (!list.length) return null;
        const used = [...new Set(list.map((p) => p.geom))];
        const nv = used.reduce((s, id) => s + geoms.get(id).pos.length / 3, 0);
        const ni = used.reduce((s, id) => s + geoms.get(id).idx.length, 0);
        const batch = new THREE.BatchedMesh(list.length, nv, ni, material);
        batch.perObjectFrustumCulled = true;
        const gid = new Map();
        for (const id of used) {
          const g = geoms.get(id);
          const bg = new THREE.BufferGeometry();
          bg.setAttribute("position", new THREE.BufferAttribute(g.pos, 3));
          bg.setAttribute("normal", new THREE.BufferAttribute(g.nor, 3));
          bg.setIndex(new THREE.BufferAttribute(g.idx, 1));
          gid.set(id, batch.addGeometry(bg));
        }
        batch.userData.owner = [];
        batch.userData.base = [];
        const m4 = new THREE.Matrix4();
        for (const p of list) {
          const inst = batch.addInstance(gid.get(p.geom));
          batch.setMatrixAt(inst, m4.fromArray(p.matrix));
          const col = new THREE.Color(p.color[0], p.color[1], p.color[2]);
          batch.setColorAt(inst, col);
          batch.userData.owner[inst] = p.product;
          batch.userData.base[inst] = col;
          if (!this.meshes.has(p.product)) this.meshes.set(p.product, []);
          this.meshes.get(p.product).push({ batch, id: inst });
        }
        this.scene.add(batch);
        return batch;
      };
      this.batches = [build(places.filter((p) => p.color[3] >= 0.999), mat(false)), build(places.filter((p) => p.color[3] < 0.999), mat(true))].filter(Boolean);
      this.places = places;
      this.geoms = geoms;
      this.stats = { products: this.meshes.size, triangles: tris, uniqueGeometries: geoms.size, drawBatches: this.batches.length, ms: performance.now() - t0 };
      this.modelBox = [...this.boxes.values()].reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3]), Math.max(a[4], b[4]), Math.max(a[5], b[5])], [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      this.ready = true;
      this.buildOverlay();
      this.view("iso", 0);
      status(`${this.meshes.size.toLocaleString()} products · ${tris.toLocaleString()} triangles · ${(this.stats.ms / 1000).toFixed(1)} s`);
      return this.stats;
    }

    // ── scene, controls, interaction ──
    init3(THREE, OrbitControls) {
      const w = this.el.clientWidth || 400, h = this.el.clientHeight || 300;
      this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
      this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this.renderer.setSize(w, h);
      this.renderer.localClippingEnabled = true;
      this.el.appendChild(this.renderer.domElement);
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(45, w / h, 0.05, 20000);
      this.camera.position.set(30, 25, 30);
      const c = (this.controls = new OrbitControls(this.camera, this.renderer.domElement));
      Object.assign(c, { enableDamping: true, dampingFactor: 0.12, zoomToCursor: true, screenSpacePanning: true, rotateSpeed: 0.75, zoomSpeed: 1.2, panSpeed: 0.9 });
      c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
      c.addEventListener("change", () => this.invalidate());
      c.addEventListener("start", () => { this.dragging = true; this.pivot.visible = true; this.anim = null; this.invalidate(); });
      c.addEventListener("end", () => { this.dragging = false; this.pivot.visible = false; this.invalidate(); });
      this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a96a3, 1.7));
      const sun = new THREE.DirectionalLight(0xffffff, 1.35);
      sun.position.set(0.6, 1, 0.4);
      this.scene.add(sun);
      const back = new THREE.DirectionalLight(0xffffff, 0.45);
      back.position.set(-0.5, 0.3, -0.8);
      this.scene.add(back);
      this.pivot = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: SEL, depthTest: false, transparent: true, opacity: 0.85 }));
      this.pivot.renderOrder = 10;
      this.pivot.visible = false;
      this.scene.add(this.pivot);
      this.raycaster = new THREE.Raycaster();
      const el = this.renderer.domElement;
      el.tabIndex = 0;
      el.style.outline = "none";
      let down = null;
      el.addEventListener("pointerdown", (e) => { down = [e.clientX, e.clientY, performance.now()]; el.focus(); });
      el.addEventListener("pointerup", (e) => {
        if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || e.button !== 0) return;
        const hit = this.hit(e);
        this.hooks.onPick?.(hit ? hit.id : null, e.shiftKey || e.ctrlKey || e.metaKey);
      });
      el.addEventListener("dblclick", (e) => {
        const hit = this.hit(e);
        if (hit) this.orbitAround(hit.point);
        else this.fitTo(null);
      });
      let hoverT = 0;
      el.addEventListener("pointermove", (e) => {
        if (this.dragging || !this.ready || e.buttons) return;
        const now = performance.now();
        if (now - hoverT < 50) return;
        hoverT = now;
        const hit = this.hit(e);
        this.setHover(hit ? hit.id : null, e);
      });
      el.addEventListener("pointerleave", () => this.setHover(null));
      el.addEventListener("keydown", (e) => {
        if (e.key === "f" || e.key === "F") this.fitTo(this.selected.size ? this.selected : null);
        else if (e.key === "h" || e.key === "H") this.view("iso");
        else if (e.key === "Escape") this.hooks.onPick?.(null, false);
      });
      new ResizeObserver(() => this.resize()).observe(this.el);
      this.theme();
      const loop = (t) => {
        if (!this.renderer) return;
        this._raf = requestAnimationFrame(loop);
        if (this.anim) this.stepAnim(t);
        const moved = this.controls.update();
        if (this.pivot.visible) {
          this.pivot.position.copy(this.controls.target);
          this.pivot.scale.setScalar(this.camera.position.distanceTo(this.controls.target) * 0.008);
        }
        if (moved || this.needsRender || this.anim) {
          this.needsRender = false;
          this.renderer.render(this.scene, this.camera);
        }
      };
      this._raf = requestAnimationFrame(loop);
    }
    invalidate() { this.needsRender = true; }
    theme() {
      if (!this.scene) return;
      const dark = document.documentElement.dataset.theme === "dark";
      this.scene.background = new this.THREE.Color(dark ? 0x0b141c : 0xf3f5f8);
      this.invalidate();
    }
    resize() {
      if (!this.renderer) return;
      const w = this.el.clientWidth, h = this.el.clientHeight;
      if (!w || !h) return;
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.invalidate();
    }
    /** Nearest visible, unclipped product under the pointer: { id, point } or null. */
    hit(e) {
      if (!this.ready) return null;
      const r = this.renderer.domElement.getBoundingClientRect();
      const p = new this.THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(p, this.camera);
      const hits = [];
      for (const b of this.batches) b.raycast(this.raycaster, hits);
      hits.sort((a, b) => a.distance - b.distance);
      for (const h of hits) {
        if (this.clip.constant < 1e8 && h.point.y > this.clip.constant) continue; // above the section cut
        const id = h.object.userData.owner[h.batchId];
        if (this.isolated && !this.isolated.has(id)) continue;
        return { id, point: h.point };
      }
      return null;
    }

    // ── colouring and visibility ──
    paint(id) {
      const hl = this.selected.has(id) ? SEL : this.hovered === id ? HOVER : null;
      for (const { batch, id: inst } of this.meshes.get(id) || []) {
        if (hl == null) batch.setColorAt(inst, batch.userData.base[inst]);
        else {
          const c = new this.THREE.Color(hl);
          if (this.hovered === id && !this.selected.has(id)) c.lerp(batch.userData.base[inst], 0.45);
          batch.setColorAt(inst, c);
        }
      }
      this.invalidate();
    }
    setHover(id, e) {
      if (id === this.hovered) { this.moveTip(e); return; }
      const prev = this.hovered;
      this.hovered = id;
      if (prev != null) this.paint(prev);
      if (id != null) this.paint(id);
      this.renderer.domElement.style.cursor = id != null ? "pointer" : "";
      if (this.tip) {
        this.tip.hidden = id == null;
        if (id != null) { this.tip.textContent = this.hooks.describe?.(id) || "#" + id; this.moveTip(e); }
      }
    }
    moveTip(e) {
      if (!this.tip || !e || this.tip.hidden) return;
      const r = this.el.getBoundingClientRect();
      this.tip.style.left = Math.min(r.width - 220, e.clientX - r.left + 14) + "px";
      this.tip.style.top = e.clientY - r.top + 14 + "px";
    }
    /** Highlight STEP ids (Set). */
    highlight(ids, opts = {}) {
      if (!this.ready) return;
      const prev = this.selected;
      this.selected = new Set(opts.additive ? [...prev, ...ids] : ids);
      for (const id of prev) if (!this.selected.has(id)) this.paint(id);
      for (const id of this.selected) this.paint(id);
      if (this.isolated) this.applyVisibility();
      if (opts.fit && ids.size) this.fitTo(ids);
    }
    clear() { this.highlight(new Set()); }
    has(id) { return this.meshes.has(id); }
    visibleFor(id) {
      if (this.hidden.has(id)) return false;
      if (this.storeyFilter && !this.storeyFilter.has(id)) return false;
      if (this.isolated && !this.isolated.has(id) && !this.selected.has(id)) return false;
      return true;
    }
    applyVisibility() {
      for (const [id, list] of this.meshes) {
        const v = this.visibleFor(id);
        for (const { batch, id: inst } of list) batch.setVisibleAt(inst, v);
      }
      // x-ray: ghost of everything hidden by isolation
      if (this.isolated) {
        this.ensureGhost();
        for (const [id, list] of this.ghostInst) for (const inst of list) this.ghost.setVisibleAt(inst, !this.visibleFor(id) && !this.hidden.has(id) && (!this.storeyFilter || this.storeyFilter.has(id)));
        this.ghost.visible = true;
      } else if (this.ghost) this.ghost.visible = false;
      this.invalidate();
    }
    ensureGhost() {
      if (this.ghost) return;
      const THREE = this.THREE;
      const used = [...new Set(this.places.map((p) => p.geom))];
      const nv = used.reduce((s, id) => s + this.geoms.get(id).pos.length / 3, 0);
      const ni = used.reduce((s, id) => s + this.geoms.get(id).idx.length, 0);
      const g = new THREE.BatchedMesh(this.places.length, nv, ni, new THREE.MeshLambertMaterial({ color: 0x9aa7b4, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide, clippingPlanes: [this.clip] }));
      const gid = new Map();
      for (const id of used) {
        const s = this.geoms.get(id);
        const bg = new THREE.BufferGeometry();
        bg.setAttribute("position", new THREE.BufferAttribute(s.pos, 3));
        bg.setAttribute("normal", new THREE.BufferAttribute(s.nor, 3));
        bg.setIndex(new THREE.BufferAttribute(s.idx, 1));
        gid.set(id, g.addGeometry(bg));
      }
      this.ghostInst = new Map();
      const m4 = new THREE.Matrix4();
      for (const p of this.places) {
        const inst = g.addInstance(gid.get(p.geom));
        g.setMatrixAt(inst, m4.fromArray(p.matrix));
        if (!this.ghostInst.has(p.product)) this.ghostInst.set(p.product, []);
        this.ghostInst.get(p.product).push(inst);
      }
      g.renderOrder = 2;
      this.ghost = g;
      this.scene.add(g);
    }
    /** Show only `ids` (others as x-ray ghosts); null restores all. */
    isolate(ids) {
      this.isolated = ids && ids.size ? new Set(ids) : null;
      this.applyVisibility();
      this.syncOverlay();
    }
    setHidden(ids, hidden) {
      for (const id of ids) hidden ? this.hidden.add(id) : this.hidden.delete(id);
      this.applyVisibility();
    }
    showAll() {
      this.hidden.clear();
      this.isolated = null;
      this.storeyFilter = null;
      this.setCut(1);
      this.applyVisibility();
      this.syncOverlay();
    }
    setStorey(members) {
      this.storeyFilter = members && members.size ? members : null;
      this.applyVisibility();
    }
    /** Horizontal section: frac 0..1 of the model height (1 = no cut). */
    setCut(frac) {
      const b = this.modelBox;
      this.cutFrac = frac;
      this.clip.constant = frac >= 0.999 ? 1e9 : b[1] + (b[4] - b[1]) * frac + 0.001;
      this.invalidate();
    }

    // ── camera ──
    boxOf(ids) {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (const id of ids || this.boxes.keys()) {
        const x = this.boxes.get(id);
        if (!x || (!ids && !this.visibleFor(id))) continue;
        for (let k = 0; k < 3; k++) { b[k] = Math.min(b[k], x[k]); b[k + 3] = Math.max(b[k + 3], x[k + 3]); }
      }
      return Number.isFinite(b[0]) ? b : this.modelBox;
    }
    animateTo(pos, target, ms = 550) {
      const T = this.THREE;
      if (!ms) {
        this.camera.position.copy(pos);
        this.controls.target.copy(target);
        this.controls.update();
        this.invalidate();
        return;
      }
      this.anim = { t0: null, ms, p0: this.camera.position.clone(), q0: this.controls.target.clone(), p1: pos.clone(), q1: target.clone() };
      this.invalidate();
    }
    stepAnim(t) {
      const a = this.anim;
      if (a.t0 == null) a.t0 = t;
      const k = Math.min(1, (t - a.t0) / a.ms), e = ease(k);
      this.camera.position.lerpVectors(a.p0, a.p1, e);
      this.controls.target.lerpVectors(a.q0, a.q1, e);
      if (k >= 1) this.anim = null;
    }
    frame(b, dir, ms) {
      const T = this.THREE;
      const c = new T.Vector3((b[0] + b[3]) / 2, (b[1] + b[4]) / 2, (b[2] + b[5]) / 2);
      const r = Math.max(0.5, Math.hypot(b[3] - b[0], b[4] - b[1], b[5] - b[2]) / 2);
      const dist = r / Math.sin((this.camera.fov * Math.PI) / 360) * 1.05;
      this.camera.near = Math.max(0.01, dist / 1000);
      this.camera.far = dist * 50 + r * 10;
      this.camera.updateProjectionMatrix();
      this.animateTo(c.clone().add(dir.clone().normalize().multiplyScalar(dist)), c, ms);
    }
    fitTo(ids, ms = 550) {
      if (!this.ready) return;
      const dir = this.camera.position.clone().sub(this.controls.target);
      this.frame(this.boxOf(ids ? [...ids] : null), dir.lengthSq() > 1e-9 ? dir : new this.THREE.Vector3(1, 0.8, 1), ms);
    }
    view(name, ms = 550) {
      const T = this.THREE;
      const dirs = { iso: new T.Vector3(1, 0.85, 1), top: new T.Vector3(0, 1, 0.0001), front: new T.Vector3(0, 0.1, 1), back: new T.Vector3(0, 0.1, -1), right: new T.Vector3(1, 0.1, 0), left: new T.Vector3(-1, 0.1, 0) };
      this.frame(this.boxOf(null), dirs[name] || dirs.iso, ms);
    }
    orbitAround(point) {
      const off = this.camera.position.clone().sub(this.controls.target);
      const dist = Math.min(off.length(), Math.max(2, this.camera.position.distanceTo(point)));
      this.animateTo(point.clone().add(off.normalize().multiplyScalar(dist * 0.85)), point.clone(), 450);
      this.pivot.position.copy(point);
    }

    // ── overlay: view buttons, storey, section, help ──
    buildOverlay() {
      if (this.overlay) return;
      const o = document.createElement("div");
      o.className = "v3d-overlay";
      const storeys = this.hooks.storeys?.() || [];
      this.storeyList = storeys;
      o.innerHTML = `<div class="v3d-side" role="toolbar" aria-label="Camera">
          <button data-v3="iso" title="Home / isometric view (H)">Home</button>
          <button data-v3="top" title="Top view">Top</button>
          <button data-v3="front" title="Front view">Front</button>
          <button data-v3="right" title="Right view">Right</button>
          <button data-v3="left" title="Left view">Left</button>
          <span class="sep"></span>
          <button data-v3="fitsel" title="Zoom to selection, or everything when nothing is selected (F)">Fit</button>
          <button data-v3="xray" title="X-ray: only the selection stays solid, everything else becomes transparent">X-ray</button>
          <button data-v3="help" title="Mouse and keyboard controls">?</button>
        </div>
        <div class="v3d-bottom">
          ${storeys.length ? `<select data-v3="storey" title="Show one storey"><option value="">All storeys</option>${storeys.map((s, i) => `<option value="${i}">${String(s.label).replace(/[<&"]/g, "")}</option>`).join("")}</select>` : ""}
          <label class="v3d-cut" title="Horizontal section: hide everything above this height">Section <input type="range" min="0" max="100" value="100" data-v3="cut"/></label>
        </div>
        <div class="v3d-help" hidden><b>Controls</b><span>Left drag — orbit</span><span>Right drag or Shift + drag — pan</span><span>Wheel — zoom towards the cursor</span><span>Click — select · Shift + click — add</span><span>Double-click — orbit around that point</span><span>Double-click empty space — fit all</span><span>F fit · H home · Esc clear</span></div>`;
      const tip = document.createElement("div");
      tip.className = "v3d-tip";
      tip.hidden = true;
      this.tip = tip;
      this.el.appendChild(o);
      this.el.appendChild(tip);
      this.overlay = o;
      o.addEventListener("click", (e) => {
        const b = e.target.closest("button[data-v3]");
        if (!b) return;
        const v = b.dataset.v3;
        if (v === "fitsel") this.fitTo(this.selected.size ? this.selected : null);
        else if (v === "xray") this.isolate(this.isolated ? null : new Set(this.selected));
        else if (v === "help") o.querySelector(".v3d-help").hidden = !o.querySelector(".v3d-help").hidden;
        else this.view(v);
      });
      o.addEventListener("input", (e) => {
        if (e.target.dataset.v3 === "cut") this.setCut(+e.target.value / 100);
      });
      o.addEventListener("change", (e) => {
        if (e.target.dataset.v3 === "storey") {
          const s = this.storeyList[+e.target.value];
          this.setStorey(e.target.value === "" ? null : s.members);
          this.fitTo(e.target.value === "" ? null : new Set([...s.members].filter((id) => this.boxes.has(id))));
        }
      });
    }
    syncOverlay() {
      const b = this.overlay?.querySelector('[data-v3="xray"]');
      if (b) b.classList.toggle("on", !!this.isolated);
    }
    screenshot() {
      this.renderer.render(this.scene, this.camera);
      return new Promise((res) => this.renderer.domElement.toBlob(res, "image/png"));
    }
    dispose() {
      cancelAnimationFrame(this._raf);
      if (this.api && this.modelID != null) this.api.CloseModel(this.modelID);
      for (const b of this.batches || []) b.dispose?.();
      this.ghost?.dispose?.();
      if (this.renderer) {
        this.renderer.dispose();
        this.renderer.domElement.remove();
      }
      this.overlay?.remove();
      this.tip?.remove();
      this.renderer = null;
      this.meshes.clear();
      this.triangles.clear();
      this.ready = false;
    }
  }

  KG.Viewer3D = { Viewer, WEBIFC, THREE_V };
})((window.KG = window.KG || {}));
