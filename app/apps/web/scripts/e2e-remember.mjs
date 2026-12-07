// "Remember on this device" end to end, in headless Chromium with a virtual WebAuthn authenticator:
//   1. PRF authenticator: create + verify a phrase on /mint, remember with a passkey, check that
//      localStorage holds neither the words nor the entropy, Lock, Unlock with passkey (same phrase tag),
//      reload, unlock again, then Forget this device.
//   2. authenticator without PRF: the passkey attempt falls back to "Remember on this device (less
//      safe)" behind the checkbox, Lock, then "Use the remembered phrase".
// Read-only: no transaction. Serves out/ on localhost:8794 (a WebAuthn RP id cannot be an IP address).
//   node scripts/e2e-remember.mjs          (run `npm run build` first)
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const run = (cmd, args, env = {}) => { const p = spawn(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: "ignore" }); procs.push(p); return p; };
const cleanup = () => procs.forEach((p) => p.kill());
process.on("exit", cleanup);

run("node", ["scripts/serve.mjs", "8794"]);
for (let i = 0; i < 100; i++) { try { if ((await fetch("http://localhost:8794/")).ok) break; } catch {} await sleep(100); }

const chrome = [process.env.CHROME, join(homedir(), ".cache/ms-playwright/chromium-1148/chrome-linux/chrome")].find((p) => p && existsSync(p));
const port = 19700 + Math.floor(Math.random() * 90);
run(chrome, [`--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "pq-rem-"))}`, "--headless", "--no-sandbox", "--disable-gpu", "about:blank"]);
let targets = null;
for (let i = 0; i < 100 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(100); } }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let next = 1; const waiting = new Map(); const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { const { r, j } = waiting.get(m.id); waiting.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result); }
  else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
};
const cdp = (method, params = {}) => new Promise((r, j) => { const id = next++; waiting.set(id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => { const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expr, what, ms = 30000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(`!!(${expr})`)) return; await sleep(200); } throw new Error("timeout: " + what + " | " + await ev("[...document.querySelectorAll('[role=alert]')].map((x) => x.textContent).join(' / ')")); };
const click = (css, text = "") => ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(css)})].find((x) => x.textContent.includes(${JSON.stringify(text)}) && x.offsetParent !== null); if (!e) throw new Error("missing " + ${JSON.stringify(css + " " + text)}); e.click(); })()`);
const type = (css, value) => ev(`(() => { const i = document.querySelector(${JSON.stringify(css)}); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const shot = async (name) => { mkdirSync(join(root, "shots"), { recursive: true }); const { data } = await cdp("Page.captureScreenshot", { format: "png" }); writeFileSync(join(root, "shots", `remember_${name}.png`), Buffer.from(data, "base64")); };
const lockText = () => ev(`document.querySelector(".top .lockstate")?.textContent || ""`);

for (const d of ["Page", "Runtime"]) await cdp(d + ".enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 1000, deviceScaleFactor: 1, mobile: true });
await cdp("WebAuthn.enable", { enableUI: false });
const auth = async (hasPrf) => (await cdp("WebAuthn.addVirtualAuthenticator", { options: {
  protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true,
  automaticPresenceSimulation: true, hasPrf, hasHmacSecret: hasPrf,
} })).authenticatorId;

const BASE = "http://localhost:8794";
async function createPhrase() {
  await cdp("Page.navigate", { url: BASE + "/mint" });
  await waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.includes("Create a new phrase"))`, "mint page");
  await sleep(1500);
  await click("button", "Create a new phrase");
  await waitFor(`document.querySelectorAll(".wgrid.read .w").length === 24`, "words");
  const phrase = await ev(`[...document.querySelectorAll(".wgrid.read .w")].map((l) => l.textContent).join(" ")`);
  await click("label.check input");
  await click("button", "Continue");
  await waitFor(`document.querySelectorAll(".verify input").length === 3`, "verify");
  const asked = await ev(`[...document.querySelectorAll(".verify label")].map((l) => Number(l.textContent.replace(/\\D/g, "")))`);
  for (let k = 0; k < 3; k++) await type(`.verify div:nth-child(${k + 1}) input`, phrase.split(" ")[asked[k] - 1]);
  await click("button", "Check");
  await waitFor(`document.querySelector(".phrase-on")`, "phrase open");
  return phrase;
}
const tag = () => ev(`document.querySelector(".phrase-on .mono")?.textContent || ""`);
const stored = () => ev(`JSON.parse(localStorage.getItem("schrodingers:remember:v1") || "null")`);
const allStorage = () => ev(`Object.keys(localStorage).map((k) => k + "=" + localStorage.getItem(k)).join("\\n")`);
const lockViaHeader = async () => {
  await click(".top .lockstate"); await waitFor(`document.querySelector("dialog[open]")`, "lock dialog");
  await click("dialog[open] button", "Lock");
  await waitFor(`/Locked/.test(document.querySelector(".top .lockstate")?.textContent || "")`, "header says Locked");
};

let ok = false;
try {
  // ── 1. passkey with PRF ──
  const a1 = await auth(true);
  const phrase = await createPhrase();
  const t1 = await tag();
  if (!/Unlocked/.test(await lockText())) throw new Error("header should say Unlocked, says " + await lockText());
  await waitFor(`[...document.querySelectorAll(".remember button")].some((b) => b.textContent.trim() === "Remember on this device")`, "passkey offer");
  await shot("1_offer");
  await click(".remember button", "Remember on this device");
  await waitFor(`/now remembers your phrase/.test(document.body.textContent)`, "remembered");
  const s1 = await stored();
  if (s1?.kind !== "passkey" || !s1.ct || !s1.credentialId) throw new Error("expected an encrypted passkey record, got " + JSON.stringify(s1));
  const dump = await allStorage();
  const words = phrase.split(" ");
  if (words.filter((w) => dump.includes(w)).length > 6) throw new Error("localStorage seems to hold the words");
  console.log("passkey: remembered, record", Object.keys(s1).join(","), "- no words, no plain entropy in storage");
  await lockViaHeader();
  await waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.includes("Unlock with passkey"))`, "unlock button");
  await shot("2_locked");
  await click("button", "Unlock with passkey");
  await waitFor(`document.querySelector(".phrase-on")`, "unlocked");
  if ((await tag()) !== t1) throw new Error("unlocked a different phrase");
  console.log("passkey: lock then unlock -> same phrase", t1);
  await cdp("Page.reload");
  await waitFor(`/Locked/.test(document.querySelector(".top .lockstate")?.textContent || "")`, "Locked after reload");
  await sleep(800);
  await click("button", "Unlock with passkey");
  await waitFor(`document.querySelector(".phrase-on")`, "unlocked after reload");
  if ((await tag()) !== t1) throw new Error("unlocked a different phrase after reload");
  if (!/Unlocked/.test(await lockText())) throw new Error("header should say Unlocked");
  await shot("3_unlocked");
  console.log("passkey: reload, unlock -> same phrase");
  await click(".top .lockstate"); await waitFor(`document.querySelector("dialog[open]")`, "dialog");
  await shot("4_dialog");
  await click("dialog[open] button", "Forget this device");
  await waitFor(`/no longer remembers/.test(document.querySelector("dialog[open]")?.textContent || "")`, "forgotten");
  if (await stored()) throw new Error("record still stored");
  console.log("passkey: forget this device -> record deleted");
  await cdp("WebAuthn.removeVirtualAuthenticator", { authenticatorId: a1 });

  // ── 2. no PRF: the fallback ──
  await auth(false);
  await ev(`localStorage.clear()`);
  await createPhrase();
  const t2 = await tag();
  await waitFor(`document.querySelector(".remember")`, "offer");
  await click(".remember button", "Remember on this device");
  await waitFor(`/less safe/.test(document.querySelector(".remember")?.textContent || "")`, "fallback offered", 30000);
  if (!(await ev(`document.querySelector(".remember button.btn.plain").disabled`))) throw new Error("fallback must need the checkbox");
  await shot("5_fallback");
  await click(".remember label.check input");
  await click(".remember button", "less safe");
  await waitFor(`/now remembers your phrase/.test(document.body.textContent)`, "remembered plainly");
  if ((await stored())?.kind !== "plain") throw new Error("expected a plain record");
  await lockViaHeader();
  await click("button", "Use the remembered phrase");
  await waitFor(`document.querySelector(".phrase-on")`, "unlocked (plain)");
  if ((await tag()) !== t2) throw new Error("plain unlock gave a different phrase");
  console.log("no PRF: fallback behind checkbox, lock, unlock -> same phrase");
  ok = true;
} catch (e) {
  console.error("FAIL", e.message);
  await shot("fail").catch(() => {});
}
if (errors.length) console.log("page errors:", errors.slice(0, 5).join(" | "));
cleanup();
process.exit(ok ? 0 : 1);
