/* BIM2KnowledgeGraph · start page
 * Lens cards, citation copy button and the live preview graph on the start page.
 */
(function () {
  "use strict";

  function lensCards() {
    const host = document.getElementById("lensGrid");
    if (!host || !window.KG?.Views || !window.KG?.App) return;
    // The tower has data for every lens except materials; the community hub covers materials.
    const sampleFor = (id) => (id === "materials" || id === "types" ? "ifc" : id === "spaces" ? "office" : "tower");
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
    host.innerHTML = KG.Views.LENSES.filter((l) => !l.hidden)
      .map((l) => `<a class="lens-card" href="?sample=${sampleFor(l.id)}&amp;lens=${l.id}"><span class="lens-icon">${KG.App.icon(l.id, 18)}</span><span><h3>${esc(l.title)}</h3><p>${esc(l.desc)}</p><span class="go">Open on a sample →</span></span></a>`)
      .join("");
  }

  function citation() {
    const btn = document.getElementById("copyBib");
    if (!btn) return;
    btn.addEventListener("click", () => {
      const text = document.getElementById("bibtex").childNodes[0].textContent;
      navigator.clipboard?.writeText(text).then(() => {
        btn.textContent = "Copied";
        setTimeout(() => (btn.textContent = "Copy"), 1500);
      });
    });
  }

  /** A small live knowledge graph of a two-storey building (decorative, d3 force layout). */
  function previewGraph() {
    const host = document.getElementById("heroGraph");
    const tip = document.getElementById("hgTip");
    if (!host || !window.d3) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const D = { spatial: "--c-spatial", struct: "--c-struct", arch: "--c-arch", hvac: "--c-hvac", plumb: "--c-plumb", elec: "--c-elec", sem: "--c-sem" };
    const nodes = [];
    const links = [];
    const add = (n) => (nodes.push(n), n);
    const link = (a, b, kind) => links.push({ source: a.id, target: b.id, kind });
    let seed = 7;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;

    const project = add({ id: "p", label: "Riverside Community Hub", d: "spatial", r: 9, shape: "hex", sub: "IfcProject" });
    const building = add({ id: "b", label: "Community Hub", d: "spatial", r: 7.5, shape: "hex", sub: "IfcBuilding · bot:Building" });
    link(project, building);
    const systems = {
      hvac: add({ id: "sys-h", label: "Supply Air", d: "hvac", r: 8, shape: "ring", sub: "IfcDistributionSystem · VENTILATION" }),
      plumb: add({ id: "sys-p", label: "Domestic Cold Water", d: "plumb", r: 7, shape: "ring", sub: "IfcDistributionSystem" }),
      elec: add({ id: "sys-e", label: "Lighting", d: "elec", r: 7, shape: "ring", sub: "IfcDistributionSystem · LIGHTING" }),
    };
    const mats = ["Reinforced concrete", "Brick cavity wall", "Steel S355"].map((m, i) => add({ id: "m" + i, label: m, d: "sem", r: 4.5, shape: "tri", sub: "IfcMaterial" }));
    const ahu = add({ id: "ahu", label: "AHU-01", d: "hvac", r: 5.5, shape: "circle", sub: "IfcUnitaryEquipment · brick:HVAC_Equipment" });
    link(ahu, systems.hvac, "member");
    let prevDuct = ahu;
    ["Ground Floor", "First Floor"].forEach((sn, si) => {
      const st = add({ id: "s" + si, label: sn, d: "spatial", r: 6.5, shape: "hex", sub: "IfcBuildingStorey · bot:Storey" });
      link(building, st);
      for (let k = 0; k < 4; k++) {
        const sp = add({ id: `sp${si}${k}`, label: `Space ${si ? 1 : "G"}0${k + 1}`, d: "spatial", r: 4.2, shape: "hex", sub: "IfcSpace · bot:Space" });
        link(st, sp);
        const kinds = [["arch", "Door", "IfcDoor"], ["arch", "Window", "IfcWindow"], ["struct", "Column", "IfcColumn"], ["elec", "Light fixture", "IfcLightFixture"], ["hvac", "Diffuser", "IfcAirTerminal"], ["plumb", "Wash basin", "IfcSanitaryTerminal"]];
        const n = 3 + Math.floor(rnd() * 3);
        for (let e = 0; e < n; e++) {
          const [d, nm, cls] = kinds[Math.floor(rnd() * kinds.length)];
          const el = add({ id: `e${si}${k}${e}`, label: `${nm} ${si ? 1 : "G"}0${k + 1}`, d, r: 3.2, shape: "circle", sub: cls });
          link(sp, el);
          if (d === "hvac") {
            link(el, systems.hvac, "member");
            links.push({ source: prevDuct.id, target: el.id, kind: "flow" });
          } else if (d === "plumb") link(el, systems.plumb, "member");
          else if (d === "elec") link(el, systems.elec, "member");
          if (d === "struct" || d === "arch") link(el, mats[Math.floor(rnd() * 3)], "mat");
        }
      }
      const duct = add({ id: "duct" + si, label: `Supply riser ${sn}`, d: "hvac", r: 3.6, shape: "circle", sub: "IfcDuctSegment" });
      link(st, duct);
      links.push({ source: prevDuct.id, target: duct.id, kind: "flow" });
      link(duct, systems.hvac, "member");
      prevDuct = duct;
    });

    const svg = d3.select(host).insert("svg", ":first-child").attr("role", "img").attr("aria-label", "Animated knowledge graph of a sample building");
    const g = svg.append("g");
    const color = (n) => css(D[n.d]);
    const linkEl = g.append("g").selectAll("line").data(links).join("line")
      .attr("stroke-width", (l) => (l.kind === "flow" ? 1.6 : l.kind ? 0.6 : 0.9))
      .attr("class", (l) => (l.kind === "flow" ? "flow" : null));
    const hex = (r) => d3.range(6).map((i) => [r * 1.1 * Math.cos((Math.PI / 3) * i + Math.PI / 6), r * 1.1 * Math.sin((Math.PI / 3) * i + Math.PI / 6)].join(",")).join(" ");
    const nodeEl = g.append("g").selectAll("g").data(nodes).join("g").style("cursor", "pointer");
    nodeEl.each(function (n) {
      const s = d3.select(this);
      if (n.shape === "hex") s.append("polygon").attr("points", hex(n.r));
      else if (n.shape === "tri") s.append("polygon").attr("points", `0,${-n.r * 1.2} ${n.r * 1.1},${n.r * 0.8} ${-n.r * 1.1},${n.r * 0.8}`);
      else s.append("circle").attr("r", n.r);
    });
    const labels = g.append("g").selectAll("text").data(nodes.filter((n) => n.r >= 6.5)).join("text")
      .text((n) => n.label).attr("font-size", 10.5).attr("font-weight", 600).attr("text-anchor", "middle")
      .attr("paint-order", "stroke").attr("stroke-width", 3).attr("font-family", "IBM Plex Sans, system-ui, sans-serif");

    const paint = () => {
      const bg = css("--stage");
      nodeEl.selectAll("circle,polygon")
        .attr("fill", (n) => (n.shape === "ring" ? bg : color(n)))
        .attr("stroke", (n) => (n.shape === "ring" ? color(n) : bg))
        .attr("stroke-width", (n) => (n.shape === "ring" ? n.r * 0.38 : 1));
      linkEl.attr("stroke", (l) => (l.kind === "flow" ? css("--signal-bright") : css("--line-strong"))).attr("stroke-opacity", (l) => (l.kind === "flow" ? 0.9 : l.kind ? 0.45 : 0.9));
      labels.attr("fill", css("--ink")).attr("stroke", bg);
    };
    paint();
    new MutationObserver(paint).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    const sim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).id((n) => n.id).distance((l) => (l.kind === "member" || l.kind === "mat" ? 55 : 24 + l.source.r * 2)).strength((l) => (l.kind === "member" || l.kind === "mat" ? 0.04 : 0.7)))
      .force("charge", d3.forceManyBody().strength((n) => -40 - n.r * 12))
      .force("collide", d3.forceCollide((n) => n.r + 3))
      .force("x", d3.forceX(0).strength(0.05))
      .force("y", d3.forceY(0).strength(0.07))
      .alphaDecay(reduce ? 0.05 : 0.012);
    if (!reduce) sim.alphaTarget(0.015);
    // keep the whole graph inside the panel, clear of the tooltip
    let view = { k: 1, cx: 0, cy: 0 };
    let ticks = 0;
    const fitView = () => {
      const w = host.clientWidth, h = host.clientHeight;
      const [x0, x1] = d3.extent(nodes, (n) => n.x), [y0, y1] = d3.extent(nodes, (n) => n.y);
      const k = Math.min(1.25, (w - 40) / (x1 - x0 + 30), (h - 70) / (y1 - y0 + 30));
      const target = { k, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
      const a = ticks < 5 ? 1 : 0.08;
      view = { k: view.k + (target.k - view.k) * a, cx: view.cx + (target.cx - view.cx) * a, cy: view.cy + (target.cy - view.cy) * a };
    };
    sim.on("tick", () => {
      if (ticks++ % 3 === 0) fitView();
      g.attr("transform", `translate(${host.clientWidth / 2},${host.clientHeight / 2 + 16}) scale(${view.k}) translate(${-view.cx},${-view.cy})`);
      linkEl.attr("x1", (l) => l.source.x).attr("y1", (l) => l.source.y).attr("x2", (l) => l.target.x).attr("y2", (l) => l.target.y);
      nodeEl.attr("transform", (n) => `translate(${n.x},${n.y})`);
      labels.attr("x", (n) => n.x).attr("y", (n) => n.y + n.r + 13);
    });
    if (reduce) sim.tick(300);

    // highlight neighbourhood on hover
    const nb = new Map(nodes.map((n) => [n.id, new Set([n.id])]));
    links.forEach((l) => {
      nb.get(l.source.id).add(l.target.id);
      nb.get(l.target.id).add(l.source.id);
    });
    const tipText = (b, s) => {
      tip.replaceChildren();
      const bb = document.createElement("b");
      bb.textContent = b;
      const sm = document.createElement("small");
      sm.textContent = s;
      tip.append(bb, sm);
    };
    nodeEl.on("mouseenter", (ev, n) => {
      const s = nb.get(n.id);
      nodeEl.style("opacity", (m) => (s.has(m.id) ? 1 : 0.15));
      linkEl.style("opacity", (l) => (l.source.id === n.id || l.target.id === n.id ? 1 : 0.06));
      labels.style("opacity", (m) => (s.has(m.id) ? 1 : 0.15));
      tipText(n.label, `${n.sub} · ${s.size - 1} connections`);
    });
    nodeEl.on("mouseleave", () => {
      nodeEl.style("opacity", 1);
      linkEl.style("opacity", 1);
      labels.style("opacity", 1);
      tipText("Hover the graph", "Spatial structure, systems and inferred MEP flow");
    });
    nodeEl.call(d3.drag()
      .on("start", (ev, n) => { if (!ev.active) sim.alphaTarget(0.2).restart(); n.fx = n.x; n.fy = n.y; })
      .on("drag", (ev, n) => { n.fx = ev.x; n.fy = ev.y; })
      .on("end", (ev, n) => { if (!ev.active) sim.alphaTarget(reduce ? 0 : 0.015); n.fx = null; n.fy = null; }));

    // run only while the start page is visible and the preview is on screen
    const startEl = document.getElementById("start");
    let onScreen = true;
    const update = () => (onScreen && !startEl.hidden && !reduce ? sim.alphaTarget(0.015).restart() : sim.stop());
    if ("IntersectionObserver" in window) new IntersectionObserver(([en]) => { onScreen = en.isIntersecting; update(); }).observe(host);
    new MutationObserver(update).observe(startEl, { attributes: true, attributeFilter: ["hidden"] });
  }

  function boot() {
    lensCards();
    citation();
    previewGraph();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
