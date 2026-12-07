// End-to-end check of the real flows on a mainnet fork, no real funds:
//   anvil --fork-url $FORK_RPC (default local node) on 8547, the indexer on the fork (8800), the built site
//   on 8792 with /rpc -> anvil and /api -> indexer, and headless Chromium with an injected EIP-6963
//   wallet (a fresh impersonated address, funded on the fork). It creates a phrase, verifies it, mints
//   a cat, then loads the phrase on /my and expects to find that cat.
//   node scripts/e2e-fork.mjs        (run `npm run build` first)
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FORK = process.env.FORK_RPC || "http://127.0.0.1:8545";
const COLLECTION = "0xdAa0eab47b6378A1826fAa684e5199725BF9432c", VAULT = "0x42cB885AB2126661033E5A3e4fa3CBE06c8CA736", DEPLOY = 26570142;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];
const run = (cmd, args, env = {}, cwd = root) => { const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] }); procs.push(p); return p; };
const rpc = async (url, method, params = []) => { const r = await (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json(); if (r.error) throw new Error(method + ": " + r.error.message); return r.result; };
async function waitHttp(url, body) { for (let i = 0; i < 150; i++) { try { const r = await fetch(url, body); if (r.ok) return; } catch {} await sleep(200); } throw new Error("no answer from " + url); }
const cleanup = () => procs.forEach((p) => p.kill());
process.on("exit", cleanup);

const ANVIL = "http://127.0.0.1:8547";
run(join(homedir(), ".foundry/bin/anvil"), ["--fork-url", FORK, "--port", "8547", "--chain-id", "1", "--silent"]);
await waitHttp(ANVIL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }) });
// a fresh code-free account (mainnet dev accounts carry EIP-7702 code), impersonated and funded
const ME = "0x" + [...crypto.getRandomValues(new Uint8Array(20))].map((b) => b.toString(16).padStart(2, "0")).join("");
await rpc(ANVIL, "anvil_impersonateAccount", [ME]);
await rpc(ANVIL, "anvil_setBalance", [ME, "0x56BC75E2D63100000"]); // 100 ETH
const head = await rpc(ANVIL, "eth_getBlockByNumber", ["latest", false]);
const mintStart = 1796548001;
if (Number(head.timestamp) < mintStart) await rpc(ANVIL, "evm_setNextBlockTimestamp", [mintStart + 5]);
await rpc(ANVIL, "anvil_setAutomine", [true]);
await rpc(ANVIL, "evm_mine", []);

const dbDir = mkdtempSync(join(tmpdir(), "pq-e2e-idx-"));
run("node", ["--disable-warning=ExperimentalWarning", "--import", "./src/register.ts", "src/main.ts"],
  { RPC_URL: ANVIL, CHAIN_ID: "1", COLLECTION, VAULT, DEPLOY_BLOCK: String(DEPLOY), PORT: "8800", DB_PATH: join(dbDir, "i.sqlite"), POLL_MS: "500" },
  join(root, "..", "..", "services", "indexer"));
await waitHttp("http://127.0.0.1:8800/api/stats.json");
run("node", ["scripts/serve.mjs", "8792"], { RPC_UPSTREAM: ANVIL, API_UPSTREAM: "http://127.0.0.1:8800/api" });
await waitHttp("http://127.0.0.1:8792/");

// ───── browser ─────
const chrome = [process.env.CHROME, join(homedir(), ".cache/ms-playwright/chromium-1148/chrome-linux/chrome")].find((p) => p && existsSync(p));
const port = 19900 + Math.floor(Math.random() * 90);
run(chrome, [`--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "pq-e2e-"))}`, "--headless", "--no-sandbox", "--disable-gpu", "about:blank"]);
let targets = null;
for (let i = 0; i < 100 && !targets; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(100); } }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let next = 1; const waiting = new Map(); const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { const { r, j } = waiting.get(m.id); waiting.delete(m.id); m.error ? j(new Error(m.error.message)) : r(m.result); }
  else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") errors.push(m.params.entry.text);
};
const cdp = (method, params = {}) => new Promise((r, j) => { const id = next++; waiting.set(id, { r, j }); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expression) => { const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
const waitFor = async (expr, what, ms = 120000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await ev(`!!(${expr})`)) return; await sleep(250); } throw new Error("timeout: " + what + " | page says: " + await ev("document.querySelector('[role=alert],[role=status]')?.textContent || ''")); };
const click = (sel) => ev(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(sel.css)})].find((x) => x.textContent.includes(${JSON.stringify(sel.text ?? "")})); if (!e) throw new Error("missing " + ${JSON.stringify(sel.css + " " + (sel.text ?? ""))}); e.click(); })()`);
const type = (css, value) => ev(`(() => { const i = document.querySelector(${JSON.stringify(css)}); const set = Object.getOwnPropertyDescriptor(i.constructor.prototype, "value").set; set.call(i, ${JSON.stringify(value)}); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const paste = (css, text) => ev(`(() => { const i = document.querySelector(${JSON.stringify(css)}); i.focus(); const dt = new DataTransfer(); dt.setData("text/plain", ${JSON.stringify(text)}); i.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
const shot = async (name) => { mkdirSync(join(root, "shots"), { recursive: true }); const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); writeFileSync(join(root, "shots", `e2e_${name}.png`), Buffer.from(data, "base64")); };
for (const d of ["Page", "Runtime", "Log"]) await cdp(d + ".enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 1100, deviceScaleFactor: 1, mobile: true });
// injected wallet: EIP-6963 announce, requests forwarded to the fork through the site's /rpc
await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const ME = ${JSON.stringify(ME)};
  const provider = { request: async ({ method, params }) => {
    if (method === "eth_requestAccounts" || method === "eth_accounts") return [ME];
    if (method === "eth_chainId") return "0x1";
    if (method === "wallet_switchEthereumChain") return null;
    if (method === "eth_sendTransaction" && window.__rejectNext) { window.__rejectNext = false; const e = new Error("User rejected the request."); e.code = 4001; throw e; }
    if (method === "eth_sendTransaction") params = [{ ...params[0], from: ME }];
    const r = await (await fetch("/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params || [] }) })).json();
    if (r.error) { const e = new Error(r.error.message); e.code = r.error.code; throw e; }
    return r.result;
  }, on() {}, removeListener() {} };
  const info = { uuid: "e2e-wallet", name: "Test wallet", icon: "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", rdns: "test.e2e" };
  const announce = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider }) }));
  window.addEventListener("eip6963:requestProvider", announce); announce();
})();` });

const BASE = "http://127.0.0.1:8792";
let ok = false;
try {
  await cdp("Page.navigate", { url: BASE + "/mint" });
  await waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.includes("Create a new phrase"))`, "mint page");
  await click({ css: "button", text: "Create a new phrase" });
  await waitFor(`document.querySelectorAll(".wgrid.read .w").length === 24`, "24 words");
  const phrase = await ev(`[...document.querySelectorAll(".wgrid.read .w")].map((l) => l.textContent).join(" ")`);
  await shot("1_phrase");
  await click({ css: "label.check input" });
  await click({ css: "button", text: "Continue" });
  await waitFor(`document.querySelectorAll(".verify input").length === 3`, "verify step");
  const asked = await ev(`[...document.querySelectorAll(".verify label")].map((l) => Number(l.textContent.replace(/\\D/g, "")))`);
  const words = phrase.split(" ");
  for (let k = 0; k < 3; k++) await type(`.verify div:nth-child(${k + 1}) input`, words[asked[k] - 1]);
  await click({ css: "button", text: "Check" });
  await waitFor(`document.querySelector(".phrase-on")`, "phrase loaded");
  await click({ css: ".mint-panel button", text: "Connect" });
  await waitFor(`[...document.querySelectorAll(".wlist button")].some((b) => b.textContent.includes("Test wallet"))`, "wallet listed");
  await click({ css: ".wlist button", text: "Test wallet" });
  await waitFor(`[...document.querySelectorAll(".mint-panel button")].some((b) => b.textContent.includes("Mint a cat"))`, "mint button");
  await shot("2_ready");
  await click({ css: ".mint-panel button", text: "Mint a cat" });
  await waitFor(`document.querySelector(".minted")`, "minted");
  const mintedText = await ev(`document.querySelector(".minted").textContent`);
  console.log("mint:", mintedText);
  await shot("3_minted");
  const id = Number(/#(\d+)/.exec(mintedText)[1]);

  // tight wallet: the margin shrinks to what the balance allows after gas, and the mint still goes through
  {
    const price = BigInt(await rpc(ANVIL, "eth_call", [{ to: COLLECTION, data: "0xa035b1fe" }, "latest"]));
    const gp = BigInt(await rpc(ANVIL, "eth_gasPrice", []));
    const tight = (price * 120n) / 100n + 260_000n * gp * 2n + 300_000n * gp; // + room for the actual gas
    await rpc(ANVIL, "anvil_setBalance", [ME, "0x" + tight.toString(16)]);
    const before = await ev(`document.querySelectorAll(".minted").length + ":" + document.querySelector(".minted").textContent`);
    await click({ css: ".mint-panel button", text: "Mint a cat" });
    await waitFor(`(document.querySelectorAll(".minted").length + ":" + document.querySelector(".minted").textContent) !== ${JSON.stringify(before)} || document.querySelector(".mint-panel .err, .mint-panel .warn, .error")`, "tight mint done", 60000);
    const blk = await rpc(ANVIL, "eth_getBlockByNumber", ["latest", true]);
    const tx = blk.transactions.find((t) => t.to && t.to.toLowerCase() === COLLECTION.toLowerCase());
    if (!tx) throw new Error("tight mint: no mint tx in the last block, page says: " + await ev(`document.querySelector(".mint-panel").innerText`));
    const rc = await rpc(ANVIL, "eth_getTransactionReceipt", [tx.hash]);
    if (rc.status !== "0x1") throw new Error("tight mint reverted");
    if (BigInt(tx.value) >= (price * 150n) / 100n) throw new Error("tight mint: margin was not capped");
    console.log(`  ok: tight wallet minted, sent ${Number(BigInt(tx.value) * 1000n / price) / 10}% of the price`);
    // a wallet that cannot cover price + gas gets a plain message, nothing is sent
    await rpc(ANVIL, "anvil_setBalance", [ME, "0x" + (price / 2n).toString(16)]);
    await click({ css: ".mint-panel button", text: "Mint a cat" });
    await waitFor(`document.querySelector(".mint-panel").innerText.includes("more to mint")`, "not-enough message", 30000);
    console.log("  ok: " + (await ev(`document.querySelector(".mint-panel").innerText`)).split("\n").find((l) => l.includes("more to mint")));
    await rpc(ANVIL, "anvil_setBalance", [ME, "0x56BC75E2D63100000"]);
  }

  // a fresh tab state: type the phrase on /my and find the cat (the indexer must have seen it)
  await waitFor(`fetch("/api/cats.json").then((r) => r.json()).then((j) => j.cats.some((c) => c.id === ${id}))`, "indexer sees the cat", 60000);
  // the live bug: another browser, no wallet, nothing remembered -> the full check must find it
  await ev(`localStorage.clear()`);
  await cdp("Page.navigate", { url: BASE + "/my" });
  await waitFor(`document.querySelector(".wgrid input")`, "phrase field");
  // static markup is there before React: wait for hydration (the wallet reconnects silently) before typing
  await waitFor(`/Connect/i.test(document.querySelector(".top")?.textContent || "")`, "page loaded, no wallet");
  await sleep(2000);
  // per-word validation, then the checksum message, then a numbered comma paste
  await type(".wgrid li:nth-child(7) input", "mosqito");
  await ev(`document.querySelector(".wgrid li:nth-child(8) input").focus()`);
  await waitFor(`/Word 7, .mosqito., isn.t in the list/.test(document.querySelector(".phrase-entry [role=alert]")?.textContent || "")`, "unknown word message");
  const swapped = [...phrase.split(" ")]; [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  if (swapped[0] !== swapped[1]) {
    await paste(".wgrid li:nth-child(3) input", swapped.join(" "));
    await waitFor(`/order or one word is wrong/.test(document.querySelector(".phrase-entry [role=alert]")?.textContent || "")`, "checksum message");
  }
  await shot("4a_entry_errors");
  await paste(".wgrid li:nth-child(5) input", phrase.split(" ").map((x, i) => `${i + 1}. ${x}`).join(",\n"));
  await waitFor(`/All 24 words check out/.test(document.querySelector(".phrase-entry")?.textContent || "")`, "pasted phrase valid");
  await shot("4b_entry_pasted");
  await click({ css: "button", text: "Use this phrase" });
  await waitFor(`document.querySelector('ul.mine a[href="/cat?id=${id}"]')`, "cat found on /my", 180000);
  await shot("4_my");
  console.log(`my cats (no wallet, fresh device): found #${id}`);
  // second visit: instant from the device memory
  await cdp("Page.navigate", { url: BASE + "/my" });
  await waitFor(`document.querySelector(".wgrid input")`, "phrase field again");
  await sleep(2000);
  await paste(".wgrid input", phrase);
  await click({ css: "button", text: "Use this phrase" });
  const t0 = Date.now();
  await waitFor(`document.querySelector('ul.mine a[href="/cat?id=${id}"]')`, "cat found from memory", 30000);
  console.log(`my cats (second visit): found #${id} in ${Date.now() - t0} ms`);
  // with a known mint account the quick search runs; its second run skips the cats already checked
  await ev(`(() => { const k = Object.keys(localStorage).find((x) => x.includes(":watch:")); const w = JSON.parse(localStorage.getItem(k)); w.mints["0x0000000000000000000000000000000000000001"] = 0; localStorage.setItem(k, JSON.stringify(w)); })()`);
  const visit = async (label) => {
    await cdp("Page.navigate", { url: BASE + "/my" });
    await waitFor(`document.querySelector(".wgrid input")`, "phrase field " + label);
    await sleep(2000);
    await paste(".wgrid input", phrase);
    await click({ css: "button", text: "Use this phrase" });
    const t = Date.now();
    await waitFor(`document.querySelector('ul.mine a[href="/cat?id=${id}"]') && !document.querySelector(".finder progress")`, "search done " + label, 240000);
    return Date.now() - t;
  };
  const first = await visit("quick 1");
  const seenLen = await ev(`(localStorage.getItem(Object.keys(localStorage).find((x) => x.includes(":seen:")) || "") || "").length`);
  if (seenLen !== 80000) throw new Error("the checked-cats memory was not written: " + seenLen);
  const again = await visit("quick 2");
  if (again > first / 2 && again > 3000) throw new Error(`second quick search not faster: ${first} ms then ${again} ms`);
  console.log(`my cats (quick search): ${first} ms the first time, ${again} ms once the cats are known`);
  await ev(`document.querySelector(".top .wallet button, header .wallet button").click()`);
  await waitFor(`[...document.querySelectorAll(".wlist button")].some((b) => b.textContent.includes("Test wallet"))`, "wallet list (header)");
  await click({ css: ".wlist button", text: "Test wallet" });
  await waitFor(`/0x/i.test(document.querySelector(".top")?.textContent || "")`, "wallet reconnected");
  await ev(`document.querySelector("dialog[open]")?.close()`);

  // ───── market, all from the cat page, with client-side navigation (the phrase stays in the tab) ─────
  const H = ".holder";
  const okText = (scope) => ev(`document.querySelector(${JSON.stringify(scope + " p.ok")})?.textContent || ""`);
  const waitOk = async (scope, re, what) => { await waitFor(`/${re}/.test(document.querySelector(${JSON.stringify(scope + " p.ok")})?.textContent || "")`, what, 120000); console.log("  ok:", await okText(scope)); };
  const forget = () => ev(`(() => { const b = [...document.querySelectorAll("${H} button")].find((x) => x.textContent.includes("Forget the phrase")); if (b) b.click(); })()`);
  const loadPhrase = async (p) => {
    await forget();
    await waitFor(`document.querySelector("${H} .wgrid input")`, "phrase field (holder)");
    await ev(`document.querySelector("${H}").open = true`);
    await paste(`${H} .wgrid input`, p.split(" ").join("\n"));
    await click({ css: `${H} button`, text: "Use this phrase" });
    await waitFor(`document.querySelector("${H} .phrase-on")`, "phrase loaded (holder)");
  };
  const confirmSign = async () => {
    await waitFor(`document.querySelector("${H} .confirm")`, "signature confirmation");
    await ev(`(() => { const c = document.querySelector("${H} .confirm input[type=checkbox]"); if (c && !c.checked) c.click(); })()`);
    await click({ css: `${H} .confirm button`, text: "Sign and send" });
  };
  const holderReady = (yes) => waitFor(`${yes ? "" : "!"}/Your phrase holds this cat/.test(document.querySelector("${H}")?.textContent || "")`, yes ? "phrase holds the cat" : "phrase does not hold the cat");

  // a client-side link to the cat (keeps the in-memory session)
  await ev(`(() => { const a = document.querySelector('ul.mine a[href="/cat?id=${id}"]'); a.click(); })()`);
  await waitFor(`document.querySelector("${H}")`, "cat page");
  await holderReady(true);
  // 1. list at 0.5, 2. change to 0.3, 3. take off sale, 4. list at 0.2
  for (const [label, price, re] of [["List for sale", "0.5", "listed for 0.5"], ["Change the price", "0.3", "listed for 0.3"]]) {
    await click({ css: `${H} button`, text: label });
    await waitFor(`document.querySelector("${H} input[inputmode=decimal]")`, "price field");
    await type(`${H} input[inputmode=decimal]`, price);
    await click({ css: `${H} button`, text: "Sign the listing" });
    await confirmSign();
    await waitOk(H, re, label);
  }
  await click({ css: `${H} button`, text: "Take off sale" }); await confirmSign(); await waitOk(H, "off sale", "unlist");
  await click({ css: `${H} button`, text: "List for sale" }); await type(`${H} input[inputmode=decimal]`, "0.2");
  await click({ css: `${H} button`, text: "Sign the listing" }); await confirmSign(); await waitOk(H, "listed for 0.2", "relist");
  // a signature whose transaction is cancelled in the wallet: the page offers to send that same action
  await ev(`window.__rejectNext = true`);
  await click({ css: `${H} button`, text: "Take off sale" }); await confirmSign();
  await waitFor(`[...document.querySelectorAll("${H} button")].some((b) => b.textContent.includes("Send it now"))`, "send it now", 60000);
  await shot("5b_waiting");
  await click({ css: `${H} button`, text: "Send it now" }); await waitOk(H, "signed action is on chain", "resend");
  await click({ css: `${H} button`, text: "List for sale" }); await type(`${H} input[inputmode=decimal]`, "0.2");
  await click({ css: `${H} button`, text: "Sign the listing" }); await confirmSign(); await waitOk(H, "listed for 0.2", "relist after resend");
  await shot("5_listed");

  // 5. a second phrase buys it through the dialog
  await forget();
  await waitFor(`[...document.querySelectorAll(".deal .actions button")].some((b) => b.textContent.includes("Buy for"))`, "buy button", 60000);
  await click({ css: ".deal .actions button", text: "Buy for" });
  await waitFor(`document.querySelector("dialog[open]")`, "buy dialog");
  await click({ css: "dialog[open] button", text: "Create a new phrase" });
  await waitFor(`document.querySelectorAll("dialog[open] .wgrid.read .w").length === 24`, "words (buyer)");
  const phrase2 = await ev(`[...document.querySelectorAll("dialog[open] .wgrid.read .w")].map((l) => l.textContent).join(" ")`);
  await click({ css: "dialog[open] label.check input" });
  await click({ css: "dialog[open] button", text: "Continue" });
  await waitFor(`document.querySelectorAll("dialog[open] .verify input").length === 3`, "verify (buyer)");
  const asked2 = await ev(`[...document.querySelectorAll("dialog[open] .verify label")].map((l) => Number(l.textContent.replace(/\\D/g, "")))`);
  const w2 = phrase2.split(" ");
  for (let k = 0; k < 3; k++) await type(`dialog[open] .verify div:nth-child(${k + 1}) input`, w2[asked2[k] - 1]);
  await click({ css: "dialog[open] button", text: "Check" });
  await waitFor(`[...document.querySelectorAll("dialog[open] .market-form button")].some((b) => b.textContent.trim() === "Buy")`, "buy panel");
  await shot("6_buy");
  await click({ css: "dialog[open] .market-form button", text: "Buy" });
  await waitOk("dialog[open]", "is yours", "buy");
  await ev(`document.querySelector("dialog[open]").close()`);
  await holderReady(true); // phrase 2 is the session now

  // 6. phrase 1 makes an offer, 7. phrase 2 accepts it
  await forget();
  await waitFor(`[...document.querySelectorAll(".deal .actions button")].some((b) => b.textContent.includes("Make offer"))`, "offer button", 60000);
  await click({ css: ".deal .actions button", text: "Make offer" });
  await waitFor(`document.querySelector("dialog[open] .wgrid input")`, "offer dialog phrase");
  await ev(`document.querySelector("dialog[open] details.have").open = true`);
  await paste("dialog[open] .wgrid input", phrase.split(" ").join(", "));
  await click({ css: "dialog[open] button", text: "Use this phrase" });
  await waitFor(`document.querySelector("dialog[open] .market-form input")`, "offer form");
  await type("dialog[open] .market-form input", "0.1");
  await click({ css: "dialog[open] .market-form button", text: "Place the offer" });
  await waitOk("dialog[open]", "offer of 0.1", "bid");
  await ev(`document.querySelector("dialog[open]").close()`);
  await loadPhrase(phrase2);
  await holderReady(true);
  await waitFor(`[...document.querySelectorAll("${H} button")].some((b) => b.textContent.includes("Accept the offer"))`, "accept button", 60000);
  await click({ css: `${H} button`, text: "Accept the offer" }); await confirmSign(); await waitOk(H, "Sold for 0.1", "accept");

  // 8. phrase 2 makes a receiving code, 9. phrase 1 (holder again) gives the cat to it
  await holderReady(false);
  await click({ css: `${H} button`, text: "Make a receiving code" });
  await waitFor(`document.querySelector("${H} textarea.code")?.value`, "receiving code");
  const code = await ev(`document.querySelector("${H} textarea.code").value`);
  await loadPhrase(phrase);
  await holderReady(true);
  await click({ css: `${H} button`, text: "Give" });
  await waitFor(`document.querySelector("${H} textarea.code")`, "give field");
  await type(`${H} textarea.code`, code);
  await click({ css: `${H} button`, text: "Sign the gift" }); await confirmSign(); await waitOk(H, "was given", "give");
  await holderReady(false);
  await shot("7_given");

  // 10. the proceeds (sale + accepted offer) are withdrawn from My cats
  await click({ css: "header a, .top a", text: "My cats" });
  await waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Withdraw" && !b.disabled)`, "withdraw enabled", 60000);
  await click({ css: "button", text: "Withdraw" });
  await waitFor(`/Withdrawn/.test(document.body.textContent)`, "withdrawn", 120000);
  console.log("  ok: proceeds withdrawn");
  // 11. sweep: the three cheapest real listings in one transaction through the Sweeper
  await click({ css: "header a, .top a", text: "Explore" });
  await waitFor(`[...document.querySelectorAll(".toolbar button")].some((b) => b.textContent.trim() === "Sweep" && !b.disabled)`, "sweep button", 90000);
  await click({ css: ".toolbar button", text: "Sweep" });
  await waitFor(`document.querySelector("dialog[open] #sweep-n")`, "sweep panel", 60000);
  await type("dialog[open] #sweep-n", "3");
  await waitFor(`[...document.querySelectorAll("dialog[open] .market-form button")].some((b) => b.textContent.includes("Buy 3 cats"))`, "buy 3");
  await shot("8_sweep");
  await click({ css: "dialog[open] .market-form button", text: "Buy 3 cats" });
  await waitOk("dialog[open]", "are yours", "sweep");
  console.log("  ok: " + await ev(`document.querySelector("dialog[open] .ok").textContent`));
  console.log("market: list, reprice, unlist, buy, bid, accept, receive code, give, withdraw, sweep all passed");
  ok = true;
} catch (e) {
  console.error("FAIL", e.message);
  await shot("fail").catch(() => {});
}
if (errors.length) console.log("page errors:", errors.slice(0, 5).join(" | "));
cleanup();
process.exit(ok ? 0 : 1);
