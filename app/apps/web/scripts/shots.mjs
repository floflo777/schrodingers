// Screenshot check without Playwright: headless Chromium over CDP (no browser automation library).
//   node scripts/shots.mjs [baseUrl] [page ...]     default http://127.0.0.1:8791, all pages
// Writes shots/<page>_<desk|phone>.png, and fails on horizontal overflow at 360/390 px, on console
// errors (CSP violations included) and on layout shift above 0.02.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [base = "http://127.0.0.1:8791", ...only] = process.argv.slice(2);
const PAGES = { home: "/", explore: "/explore", cat: "/cat?id=7", activity: "/activity", mint: "/mint", my: "/my", vault: "/vault", explore_filtered: "/explore?type=zombie&listed=1",
  filters_sheet: ["/explore?head=beanie", "document.querySelector('.filters-btn').click()"], wallet_dialog: ["/", "document.querySelector('.wallet button').click()"], punk_check: ["/vault", "(()=>{const i=document.getElementById('punk-index');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'2140');i.dispatchEvent(new Event('input',{bubbles:true}));setTimeout(()=>i.form.requestSubmit(),50)})()"], cat_offer: ["/cat?id=7", "document.querySelector('.deal .actions button').click()"],
  phrase_entry: ["/my", "(()=>{const i=document.querySelectorAll('.wgrid input');const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(i[0],'abandon');i[0].dispatchEvent(new Event('input',{bubbles:true}));set.call(i[1],'mosqito');i[1].dispatchEvent(new Event('input',{bubbles:true}));set.call(i[2],'ab');i[2].dispatchEvent(new Event('input',{bubbles:true}));i[2].focus()})()"],
  phrase_created: ["/mint", "[...document.querySelectorAll('button')].find((b)=>b.textContent.includes('Create a new phrase')).click()"] };
// [name, width, height, mobile]; every device is checked, all are saved (height capped)
const DEVICES = (process.env.DEVICES ? process.env.DEVICES.split(",") : ["320", "360", "390", "414", "844x390", "768", "1024", "1280", "1440", "1920"]).map((d) => {
  const [w, h] = d.split("x").map(Number);
  return [d, w, h || (w < 700 ? 800 : 900), w < 700 || Boolean(h && h < 500)];
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = [process.env.CHROME, join(homedir(), ".cache/ms-playwright/chromium-1148/chrome-linux/chrome")].find((p) => p && existsSync(p));

const port = 19500 + Math.floor(Math.random() * 400);
const proc = spawn(chrome, [`--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "web-shots-"))}`, "--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--font-render-hinting=none", "about:blank"], { stdio: "ignore" });
let targets = null;
for (let i = 0; i < 100 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(100); } }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let next = 1; const waiting = new Map(); const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { const { r, j } = waiting.get(m.id); waiting.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result); }
  else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a) => a.value || a.description).join(" "));
  else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") errors.push(m.params.entry.text + " " + (m.params.entry.url || ""));
};
const cdp = (method, params = {}) => new Promise((r, j) => { const id = next++; waiting.set(id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result.value;
for (const d of ["Page", "Runtime", "Log"]) await cdp(d + ".enable");
await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "window.__cls=0;window.__shifts=[];new PerformanceObserver(l=>{for(const e of l.getEntries()) if(!e.hadRecentInput){window.__cls+=e.value;window.__shifts.push(e.value.toFixed(3)+':'+e.sources.map(s=>s.node?(s.node.nodeName+'.'+(s.node.className||'')):'?').join('+'))}}).observe({type:'layout-shift',buffered:true});" });

mkdirSync(join(root, "shots"), { recursive: true });
let failed = false;
for (const [name, spec] of Object.entries(PAGES)) {
  const [path, action] = Array.isArray(spec) ? spec : [spec, null];
  if (only.length && !only.includes(name)) continue;
  for (const [dev, w, hgt, mobile] of DEVICES) {
    errors.length = 0;
    await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: hgt, deviceScaleFactor: 1, mobile });
    await cdp("Page.navigate", { url: base + path });
    await sleep(2600);
    if (action) { await ev(action); await sleep(1500); await ev("document.querySelector('.checked,dialog[open]')?.scrollIntoView({block:'center'})"); }
    const sw = await ev("document.documentElement.scrollWidth");
    const cls = await ev("window.__cls");
    const issues = [];
    if (sw > w) issues.push(`overflow ${sw}px > ${w}px: ` + await ev(`[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>${w}+1).slice(0,4).map(e=>e.tagName+'.'+e.className+'['+e.textContent.trim().slice(0,30)+']').join(', ')`));
    if (cls > 0.02) issues.push(`layout shift ${cls.toFixed(3)} ` + (await ev("window.__shifts.join(' ')")));
    const small = await ev(`[...document.querySelectorAll('a,button,select,input,summary,label.toggle,label.fopt')].filter(e=>{const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;if(e.closest('.foot,.prose,p,dd,td,.legend,.cap,.what,.when,.who')||(e.tagName==='INPUT'&&e.closest('label')))return false;return r.height<40||r.width<40}).slice(0,5).map(e=>e.tagName+'.'+e.className+'('+Math.round(e.getBoundingClientRect().width)+'x'+Math.round(e.getBoundingClientRect().height)+')').join(' ')`);
    if (small) issues.push("small targets: " + small);
    if (errors.length) issues.push("errors: " + errors.join(" | "));
    console.log(`${name.padEnd(17)} ${dev.padEnd(8)} ${issues.length ? "FAIL " + issues.join("; ") : "ok"}`);
    failed ||= issues.length > 0;
    const h = action ? hgt : Math.min(await ev("document.documentElement.scrollHeight"), 3200);
    await cdp("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
    await sleep(500);
    const { data } = await cdp("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(root, "shots", `${name}_${dev}.png`), Buffer.from(data, "base64"));
  }
}
ws.close(); proc.kill();
process.exit(failed ? 1 : 0);
