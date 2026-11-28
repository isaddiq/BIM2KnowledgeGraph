// End-to-end browser test: serves the app, drives a local Chrome / Chromium with puppeteer-core,
// clicks through the workspaces and fails on page errors.  Run: npm run test:e2e
// Set CHROME_PATH if Chrome is not at the default location. Needs network access to the CDNs
// (d3, force-graph, Oxigraph, web-ifc, three.js) exactly like the deployed site.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { ROOT } from "./harness.mjs";

const OUT = path.join(ROOT, "tests/out/e2e");
const DL = path.join(OUT, "downloads");
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(DL, { recursive: true });
const CHROME = process.env.CHROME_PATH || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => fs.existsSync(p));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ifc": "application/octet-stream", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const f = path.join(ROOT, u === "/" ? "index.html" : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail: String(detail) }); console.log(`${ok ? "  ✔" : "  ✖"} ${name}${detail !== "" ? " — " + detail : ""}`); };
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ["--window-size=1600,1000", "--enable-unsafe-swiftshader"], defaultViewport: { width: 1600, height: 1000 } });
const errors = [];
async function open(url) {
  const page = await browser.newPage();
  page.on("pageerror", (e) => errors.push(`${url}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/WEB-IFC|favicon|flagcounter/i.test(m.text())) errors.push(`${url}: ${m.text()}`); });
  const cdp = await page.createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: DL });
  await page.goto(BASE + url, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.KG?.App?.state?.model && window.KG.App.state.graph, { timeout: 90000 });
  await new Promise((r) => setTimeout(r, 1200));
  return page;
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + ".png") });
const waitFile = async (re, ms = 30000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const f = fs.readdirSync(DL).find((x) => re.test(x) && !x.endsWith(".crdownload"));
    if (f) return f;
    await new Promise((r) => setTimeout(r, 250));
  }
  return null;
};

try {
  console.log("▶ Riverside Community Hub (sample=ifc)");
  let page = await open("?sample=ifc");
  check("studio loads with the inspector hidden until selection", await page.evaluate(() => !document.body.classList.contains("insp-open") && document.querySelectorAll(".ws-btn").length === 6));
  await shot(page, "01-explore");
  // Query workspace: SPARQL
  await page.click('[data-ws="query"]');
  await page.waitForSelector("#sparqlText");
  await page.click('[data-act="sq-run"]');
  await page.waitForFunction(() => document.querySelector("#drawerBody table.data tbody tr"), { timeout: 60000 });
  const rows = await page.$$eval("#drawerBody table.data tbody tr", (r) => r.length);
  check("SPARQL template runs in the browser (Oxigraph WASM)", rows === 3, `${rows} storeys`);
  await page.type("#nlInput", "Which elements are missing IsExternal?");
  await page.click('[data-act="nl-ask"]');
  await page.waitForFunction(() => document.querySelector(".nl-res"), { timeout: 30000 });
  check("plain-language question answered", await page.$eval(".nl-res", (e) => !e.classList.contains("warn")), await page.$eval(".nl-res", (e) => e.textContent.slice(0, 120)));
  const nl = await page.evaluate(() => ({ q: window.KG.Panels.state.sparql.result?.query || "", ok: window.KG.Panels.state.sparql.result?.ok, rows: window.KG.Panels.state.sparql.result?.rows?.length, editor: document.querySelector("#sparqlText").value }));
  check("the generated SPARQL is what ran and what the editor shows", nl.ok && /IsExternal/.test(nl.q) && /IsExternal/.test(nl.editor), `${nl.rows} rows`);
  await shot(page, "02-query");
  // Quality workspace: validation
  await page.click('[data-ws="quality"]');
  await page.waitForSelector('[data-act="val-run"]');
  await page.click('[data-act="val-run"]');
  await page.waitForFunction(() => window.KG.Panels.state.validation, { timeout: 120000 });
  const v = await page.evaluate(() => { const x = window.KG.Panels.state.validation; return { fmt: x.formats.map((f) => [f.format, f.ok]), conforms: x.shacl.conforms }; });
  check("browser validation: all RDF and LPG files valid", v.fmt.every(([, ok]) => ok !== false), v.fmt.map((f) => f.join(":")).join(", "));
  check("browser validation: SHACL conforms", v.conforms);
  await shot(page, "03-quality");
  // Export package
  await page.click("#btnExport");
  await page.click('[data-exp="package"]');
  const zip = await waitFile(/_package\.zip$/, 60000);
  check("export package downloaded", !!zip, zip || "");
  // Analyse workspace + inspector + provenance
  await page.click('[data-ws="analyse"]');
  await page.evaluate(() => window.KG.App.openDrawer("enrich"));
  await page.waitForSelector('[data-act="enrich-run"]');
  await page.click('[data-act="enrich-run"]');
  await shot(page, "04-analyse");
  const door = await page.evaluate(() => [...window.KG.App.state.model.nodes.values()].find((n) => n.cls === "IfcDoor").id);
  await page.evaluate((id) => window.KG.App.goTo(id), door);
  await new Promise((r) => setTimeout(r, 900));
  check("selecting a node opens the inspector", await page.evaluate(() => document.body.classList.contains("insp-open") && !!document.querySelector(".kg-inspector h2")));
  await page.click(".rel-prov");
  await page.waitForFunction(() => /Provenance chain/.test(document.querySelector("#inspectorBody").textContent));
  check("statement provenance panel", await page.evaluate(() => document.querySelectorAll(".prov-step").length >= 3));
  await shot(page, "05-provenance");
  // Lenses
  for (const lens of ["navigation", "spaces", "systems", "process", "spatial"]) {
    await page.evaluate((l) => window.KG.App.setLens(l), lens);
    const n = await page.evaluate(() => window.KG.App.state.graph.nodes.length);
    check(`lens ${lens} renders`, n > 0 || lens === "process", `${n} nodes`);
  }
  await page.evaluate(() => window.KG.App.setLens("navigation"));
  await new Promise((r) => setTimeout(r, 1500));
  await shot(page, "06-navigation");
  // Export workspace
  await page.click('[data-ws="export"]');
  await page.waitForSelector(".pcards");
  await shot(page, "07-export");
  // Tools: compare against fixture v2 after opening fixture v1
  const [fc1] = await Promise.all([page.waitForFileChooser(), page.click("#btnOpen")]);
  await fc1.accept([path.join(ROOT, "tests/fixtures/process-mep-fixture.ifc")]);
  await page.waitForFunction(() => window.KG.App.state.model.meta.fileName === "process-mep-fixture.ifc", { timeout: 60000 });
  await page.click('[data-ws="tools"]');
  await page.waitForSelector('[data-act="cmp-load"]');
  const [fc2] = await Promise.all([page.waitForFileChooser(), page.click('[data-act="cmp-load"]')]);
  await fc2.accept([path.join(ROOT, "tests/fixtures/process-mep-fixture-v2.ifc")]);
  await page.waitForFunction(() => window.KG.Panels.state.compare, { timeout: 60000 });
  const s = await page.evaluate(() => window.KG.Panels.state.compare.summary);
  check("version comparison in the browser", s.added === 1 && s.removed === 1 && s.modified === 2, JSON.stringify({ added: s.added, removed: s.removed, modified: s.modified }));
  await shot(page, "08-tools");
  await page.close();

  console.log("▶ BEM demo office with 3D (sample=office&view=3d)");
  page = await open("?sample=office&view=3d");
  await page.waitForFunction(() => window.KG.App.state.viewer?.ready, { timeout: 120000 });
  const meshes = await page.evaluate(() => window.KG.App.state.viewer.meshes.size);
  check("3D viewer triangulates the model (web-ifc)", meshes > 0, `${meshes} products`);
  await page.evaluate(() => window.KG.App.select("#110"));
  check("graph → 3D: selected node highlighted", await page.evaluate(() => window.KG.App.state.viewer.selected.has(110)));
  await page.evaluate(() => window.KG.App.state.viewer.hooks.onPick(253, false));
  await new Promise((r) => setTimeout(r, 600));
  check("3D → graph: picked product selected in the graph", await page.evaluate(() => window.KG.App.state.selection === "#253" || window.KG.App.state.graph.nodes.some((n) => n.id === "#253")));
  const mat = await page.evaluate(() => [...window.KG.App.state.model.nodes.values()].find((n) => n.kind === "Material").id);
  await page.evaluate((id) => window.KG.App.goTo(id), mat);
  await new Promise((r) => setTimeout(r, 800));
  check("non-geometric node (material) highlights its products", await page.evaluate(() => window.KG.App.state.viewer.selected.size > 0), await page.evaluate(() => document.getElementById("v3dInfo").textContent));
  await page.evaluate(() => window.KG.App.openDrawer("enrich"));
  await page.waitForSelector('[data-act="contacts-run"]');
  await page.click('[data-act="contacts-run"]');
  await page.waitForFunction(() => window.KG.Panels.state.contacts, { timeout: 120000 });
  const cs = await page.evaluate(() => window.KG.Panels.state.contacts.stats);
  check("geometric contacts in the browser", cs.intersects + cs.touches > 0, JSON.stringify(cs));
  await shot(page, "09-3d");
  await page.close();
} catch (e) {
  check("e2e run completed", false, e.message);
}
check("no page errors", errors.length === 0, errors.slice(0, 5).join(" | "));
await browser.close();
server.close();
const failed = results.filter((r) => !r.ok);
fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ passed: results.length - failed.length, failed: failed.length, results }, null, 1));
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exitCode = failed.length ? 1 : 0;
