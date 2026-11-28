/* BIM2KnowledgeGraph · IFC Knowledge Graph Studio
 * viewer3d.js — IFC 3D viewer synchronised with the knowledge graph.
 * web-ifc (WebAssembly) triangulates the model in the browser and three.js
 * renders it; both are loaded from the CDN the first time the viewer opens.
 * Identity: web-ifc expressID = STEP instance id = graph node "#<id>".
 */
(function (KG) {
  "use strict";
  const WEBIFC = "0.0.81";
  const THREE_V = "0.170.0";

  class Viewer {
    constructor(el, hooks) {
      this.el = el;
      this.hooks = hooks; // { onPick(stepId|null, additive), onStatus(text) }
      this.meshes = new Map(); // expressID → [THREE.Mesh]
      this.ready = false;
      this.selected = new Set();
      this.hidden = new Set();
      this.isolated = null;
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
      const t0 = performance.now();
      const mid = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: true });
      this.modelID = mid;
      const group = new THREE.Group();
      const mats = new Map();
      const matFor = (c) => {
        const k = [c.x, c.y, c.z, c.w].map((v) => v.toFixed(3)).join(",");
        if (!mats.has(k)) mats.set(k, new THREE.MeshLambertMaterial({ color: new THREE.Color(c.x, c.y, c.z), transparent: c.w < 0.999, opacity: c.w, side: THREE.DoubleSide, depthWrite: c.w >= 0.999 }));
        return mats.get(k);
      };
      let tris = 0;
      this.triangles = new Map();
      api.StreamAllMeshes(mid, (fm) => {
        const list = [];
        const parts = [];
        for (let i = 0; i < fm.geometries.size(); i++) {
          const pg = fm.geometries.get(i);
          const g = api.GetGeometry(mid, pg.geometryExpressID);
          const v = api.GetVertexArray(g.GetVertexData(), g.GetVertexDataSize());
          const ix = api.GetIndexArray(g.GetIndexData(), g.GetIndexDataSize());
          const pos = new Float32Array(v.length / 2), nor = new Float32Array(v.length / 2);
          for (let k = 0, j = 0; k < v.length; k += 6, j += 3) {
            pos[j] = v[k]; pos[j + 1] = v[k + 1]; pos[j + 2] = v[k + 2];
            nor[j] = v[k + 3]; nor[j + 1] = v[k + 4]; nor[j + 2] = v[k + 5];
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
          geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
          geo.setIndex(new THREE.BufferAttribute(new Uint32Array(ix), 1));
          const mesh = new THREE.Mesh(geo, matFor(pg.color));
          mesh.matrixAutoUpdate = false;
          mesh.matrix.fromArray(pg.flatTransformation);
          mesh.userData.expressID = fm.expressID;
          mesh.userData.baseMat = mesh.material;
          group.add(mesh);
          list.push(mesh);
          tris += ix.length / 3;
          // world-space triangles for geometric enrichment
          const T = pg.flatTransformation;
          const w = new Float32Array(ix.length * 3);
          for (let k = 0; k < ix.length; k++) {
            const o = ix[k] * 3, x = pos[o], y = pos[o + 1], z = pos[o + 2];
            w[k * 3] = T[0] * x + T[4] * y + T[8] * z + T[12];
            w[k * 3 + 1] = T[1] * x + T[5] * y + T[9] * z + T[13];
            w[k * 3 + 2] = T[2] * x + T[6] * y + T[10] * z + T[14];
          }
          parts.push(w);
          g.delete?.();
        }
        this.meshes.set(fm.expressID, list);
        const len = parts.reduce((s, p) => s + p.length, 0);
        const all = new Float32Array(len);
        let o = 0;
        for (const p of parts) { all.set(p, o); o += p.length; }
        this.triangles.set(fm.expressID, all);
      });
      this.scene.add(group);
      this.group = group;
      this.hiMat = new THREE.MeshLambertMaterial({ color: 0xe0560f, emissive: 0x5a1e00, side: THREE.DoubleSide });
      this.ghostMat = new THREE.MeshLambertMaterial({ color: 0x9aa7b4, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide });
      this.stats = { products: this.meshes.size, triangles: tris, ms: performance.now() - t0 };
      this.ready = true;
      this.fitTo(null);
      status(`${this.meshes.size.toLocaleString()} products · ${tris.toLocaleString()} triangles · ${(this.stats.ms / 1000).toFixed(1)} s`);
      return this.stats;
    }

    init3(THREE, OrbitControls) {
      const w = this.el.clientWidth || 400, h = this.el.clientHeight || 300;
      this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
      this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      this.renderer.setSize(w, h);
      this.el.appendChild(this.renderer.domElement);
      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(50, w / h, 0.05, 20000);
      this.camera.position.set(30, 25, 30);
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
      const sun = new THREE.DirectionalLight(0xffffff, 1.4);
      sun.position.set(40, 80, 30);
      this.scene.add(sun);
      this.raycaster = new THREE.Raycaster();
      let down = null;
      this.renderer.domElement.addEventListener("pointerdown", (e) => (down = [e.clientX, e.clientY]));
      this.renderer.domElement.addEventListener("pointerup", (e) => {
        if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
        this.pick(e);
      });
      new ResizeObserver(() => this.resize()).observe(this.el);
      this.theme();
      const loop = () => {
        if (!this.renderer) return;
        this.controls.update();
        this.renderer.render(this.scene, this.camera);
        this._raf = requestAnimationFrame(loop);
      };
      loop();
    }
    theme() {
      if (!this.scene) return;
      const dark = document.documentElement.dataset.theme === "dark";
      this.scene.background = new this.THREE.Color(dark ? 0x0b141c : 0xf3f5f8);
    }
    resize() {
      if (!this.renderer) return;
      const w = this.el.clientWidth, h = this.el.clientHeight;
      if (!w || !h) return;
      this.renderer.setSize(w, h);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
    }
    pick(e) {
      const r = this.renderer.domElement.getBoundingClientRect();
      const p = new this.THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(p, this.camera);
      const hits = this.raycaster.intersectObjects(this.group.children, false).filter((h) => h.object.visible && h.object.material !== this.ghostMat);
      const id = hits.length ? hits[0].object.userData.expressID : null;
      this.hooks.onPick?.(id, e.shiftKey || e.ctrlKey || e.metaKey);
    }
    /** Highlight STEP ids (Set). */
    highlight(ids, opts = {}) {
      if (!this.ready) return;
      if (!opts.additive) for (const id of this.selected) for (const m of this.meshes.get(id) || []) m.material = this.isolated && !this.isolated.has(id) ? this.ghostMat : m.userData.baseMat;
      if (!opts.additive) this.selected = new Set();
      for (const id of ids) {
        this.selected.add(id);
        for (const m of this.meshes.get(id) || []) m.material = this.hiMat;
      }
      if (opts.fit && ids.size) this.fitTo(ids);
    }
    clear() { this.highlight(new Set()); }
    has(id) { return this.meshes.has(id); }
    /** Show only `ids` (others ghosted); null restores all. */
    isolate(ids) {
      this.isolated = ids && ids.size ? new Set(ids) : null;
      for (const [id, list] of this.meshes) for (const m of list) {
        if (this.selected.has(id)) m.material = this.hiMat;
        else m.material = this.isolated && !this.isolated.has(id) ? this.ghostMat : m.userData.baseMat;
      }
    }
    setHidden(ids, hidden) {
      for (const id of ids) {
        if (hidden) this.hidden.add(id);
        else this.hidden.delete(id);
        for (const m of this.meshes.get(id) || []) m.visible = !hidden;
      }
    }
    showAll() {
      this.setHidden([...this.hidden], false);
      this.isolate(null);
    }
    fitTo(ids) {
      const THREE = this.THREE;
      const box = new THREE.Box3();
      const list = ids ? [...ids].flatMap((id) => this.meshes.get(id) || []) : this.group.children;
      for (const m of list) {
        m.updateMatrixWorld();
        if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
        box.union(m.geometry.boundingBox.clone().applyMatrix4(m.matrixWorld));
      }
      if (box.isEmpty()) return;
      const c = box.getCenter(new THREE.Vector3());
      const r = Math.max(1, box.getSize(new THREE.Vector3()).length() * 0.6);
      const dir = this.camera.position.clone().sub(this.controls.target).normalize();
      this.controls.target.copy(c);
      this.camera.position.copy(c.clone().add(dir.multiplyScalar(r * (ids ? 3.2 : 1.8))));
      this.camera.near = Math.max(0.01, r / 500);
      this.camera.far = r * 100;
      this.camera.updateProjectionMatrix();
    }
    screenshot() {
      return new Promise((res) => this.renderer.domElement.toBlob(res, "image/png"));
    }
    dispose() {
      cancelAnimationFrame(this._raf);
      if (this.api && this.modelID != null) this.api.CloseModel(this.modelID);
      if (this.renderer) {
        this.renderer.dispose();
        this.renderer.domElement.remove();
      }
      this.renderer = null;
      this.meshes.clear();
      this.triangles?.clear();
      this.ready = false;
    }
  }

  KG.Viewer3D = { Viewer, WEBIFC, THREE_V };
})((window.KG = window.KG || {}));
