// Load test of the HTTP layer, no dependency (autocannon-like, multi-process).
//
//   npm run load -- [options]
//
//   --url http://host:port   target an already running indexer (or nginx in front of it); by default a
//                            server is started in a child process on a synthetic sold-out collection
//   --cats 10000             size of the synthetic collection
//   --connections 128        keep-alive connections, spread over the client workers
//   --workers 4              client processes (one core each)
//   --duration 10            seconds per scenario
//   --serve --port N         only run the synthetic server (e.g. to put nginx in front of it)
//   --only NAME              run one scenario (mix, stats, cat, cats-br, revalidate)
//   --republish 12           synthetic server: seconds between two rebuilds of every document, like a
//                            new block (0 = never; ETags change at each rebuild, so 304s stop matching)
//
// It also reports what it costs to rebuild every document after a block (snapshot + JSON + gzip +
// brotli) for the synthetic collection, which is the per-block CPU cost of the indexer.

import { fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { fileURLToPath } from "node:url";
import type { Hex } from "../src/abi.ts";
import { Model, type IndexedEvent } from "../src/model.ts";
import { createApiServer, Published } from "../src/server.ts";
import { Snapshot, type ChainState } from "../src/snapshot.ts";

const args = process.argv.slice(2);
const opt = (name: string, def: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1]! : def;
};
const SELF = fileURLToPath(import.meta.url);
const FORK_ARGS = ["--disable-warning=ExperimentalWarning", "--import", fileURLToPath(new URL("../src/register.ts", import.meta.url))];

// ───────── synthetic collection ─────────

function syntheticModel(n: number): Model {
  const m = new Model();
  const hex32 = (): Hex => `0x${randomBytes(32).toString("hex")}`;
  const addr = (): Hex => `0x${randomBytes(20).toString("hex")}`;
  const events: IndexedEvent[] = [];
  let block = 20_000_000, log = 0;
  const e = (kind: IndexedEvent["kind"], f: Partial<IndexedEvent>): IndexedEvent => ({
    block, logIndex: log++, txIndex: 0, tx: hex32(), at: 1_800_000_000 + (block - 20_000_000) * 12, kind,
    id: null, amount: null, addr: null, key1: null, key2: null, mintKind: null, ...f,
  });
  const keys: Hex[] = [];
  for (let id = 0; id < n; id++) {
    if (id % 20 === 0) { block++; log = 0; }
    keys[id] = hex32();
    events.push(e("Minted", { id, key1: keys[id], amount: 10n ** 16n * BigInt(1 + (id % 50)), key2: hex32(), mintKind: id < 808 ? "bmap" : id < 1308 ? "founder" : "public" }));
  }
  // market life: 3000 listings, 1500 bids, 2000 sales, 1000 transfers
  for (let i = 0; i < 7500; i++) {
    if (i % 10 === 0) { block++; log = 0; }
    const id = Math.floor(Math.random() * n);
    const next = hex32();
    if (i < 3000) {
      const tx = hex32();
      events.push({ ...e("Moved", { id, key1: keys[id], key2: next }), tx });
      events.push({ ...e("Listed", { id, amount: 10n ** 17n * BigInt(1 + (i % 30)), addr: addr() }), tx });
    } else if (i < 4500) {
      events.push(e("BidPlaced", { id, amount: 10n ** 16n * BigInt(1 + (i % 90)), addr: addr(), key1: hex32() }));
    } else if (i < 6500) {
      const tx = hex32();
      events.push({ ...e("Moved", { id, key1: keys[id], key2: next }), tx });
      events.push({ ...e("Sold", { id, amount: 10n ** 17n, key1: next }), tx });
    } else {
      events.push(e("Moved", { id, key1: keys[id], key2: next }));
    }
    keys[id] = next;
  }
  m.apply(events);
  for (let id = 0; id < n; id++) m.setSeed(id, hex32());
  return m;
}

const CHAIN: ChainState = {
  maxSupply: 10000, bmapReserve: 808, founderReserve: 500, publicSupply: 8692, mintStart: 1_800_000_000, bidLock: 3600,
  maxPrice: 10n ** 18n, pacePrice: 2n * 10n ** 16n, targetDuration: 86400, doubling: 150, mintWindow: 172800, mintOpen: false,
  totalSupply: 10000, publicMinted: 8692, bmapMinted: 808, founderMinted: 500, 
  vaultBalance: 10n ** 21n, vaultSpendable: 9n * 10n ** 20n, renderer: "0x0000000000000000000000000000000000000000",
};

async function buildPublished(model: Model, block: number): Promise<{ p: Published; snapshotMs: number; renderMs: number }> {
  const t0 = performance.now();
  const s = new Snapshot(model, CHAIN, block, 1_800_200_000);
  const t1 = performance.now();
  const p = await Published.build(s);
  return { p, snapshotMs: t1 - t0, renderMs: performance.now() - t1 };
}

// ───────── roles ─────────

async function serve(): Promise<void> {
  const n = Number(opt("cats", "10000"));
  const model = syntheticModel(n);
  const api = createApiServer(() => ({ synced: true, block: 1, head: 1, lastError: null }));
  let block = 20_100_000;
  api.publish((await buildPublished(model, block)).p);
  // keep republishing like a live chain (every 12 s) so the test includes publish work
  const every = Number(opt("republish", "12"));
  if (every > 0) setInterval(async () => { api.publish((await buildPublished(model, ++block)).p); }, every * 1000).unref();
  // the driver asks for CPU time around each scenario, to report how many cores the server used
  process.on("message", (m) => { if (m === "cpu") process.send!({ cpu: process.cpuUsage() }); });
  api.server.listen(Number(opt("port", "0")), "127.0.0.1", () => {
    const a = api.server.address();
    const port = typeof a === "object" && a ? a.port : 0;
    if (process.send) process.send({ port });
    else console.log(`synthetic indexer API on http://127.0.0.1:${port}`);   // standalone: --serve --port N
  });
}

interface ClientResult { count: number; errors: number; bytes: number; lat: number[]; status: Record<string, number> }

async function client(): Promise<void> {
  const { url, paths, headers, connections, duration } = JSON.parse(args[1]!) as
    { url: string; paths: string[]; headers: Record<string, string>; connections: number; duration: number };
  const u = new URL(url);
  const agent = new http.Agent({ keepAlive: true, maxSockets: connections });
  const res: ClientResult = { count: 0, errors: 0, bytes: 0, lat: [], status: {} };
  const end = performance.now() + duration * 1000;
  const one = (path: string): Promise<void> => new Promise((resolve) => {
    const t0 = performance.now();
    const req = http.get({ host: u.hostname, port: u.port, path, agent, headers }, (r) => {
      r.on("data", (c: Buffer) => { res.bytes += c.length; });
      r.on("end", () => {
        res.lat.push(performance.now() - t0);
        res.count++;
        res.status[r.statusCode ?? 0] = (res.status[r.statusCode ?? 0] ?? 0) + 1;
        resolve();
      });
    });
    req.on("error", () => { res.errors++; resolve(); });
  });
  await Promise.all(Array.from({ length: connections }, async (_, c) => {
    let i = c;
    while (performance.now() < end) await one(paths[(i += 7919) % paths.length]!);
  }));
  agent.destroy();
  process.send!(res, () => process.exit(0));
}

// ───────── driver ─────────

const pct = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))] ?? 0;

let server: ChildProcess | null = null;
const serverCpu = (): Promise<number> => new Promise((resolve) => {
  if (!server) return resolve(0);
  server.once("message", (m) => { const c = (m as { cpu: NodeJS.CpuUsage }).cpu; resolve((c.user + c.system) / 1000); });
  server.send("cpu");
});

async function scenario(name: string, url: string, paths: string[], headers: Record<string, string>): Promise<void> {
  const cpu0 = await serverCpu();
  const workers = Number(opt("workers", "4"));
  const connections = Number(opt("connections", "128"));
  const duration = Number(opt("duration", "10"));
  const per = Math.max(1, Math.floor(connections / workers));
  const results = await Promise.all(Array.from({ length: workers }, () => new Promise<ClientResult>((resolve, reject) => {
    const child = fork(SELF, ["--client", JSON.stringify({ url, paths, headers, connections: per, duration })], { execArgv: FORK_ARGS });
    child.once("message", (m) => resolve(m as ClientResult));
    child.once("error", reject);
  })));
  const cpuMs = (await serverCpu()) - cpu0;
  const lat = results.flatMap((r) => r.lat).sort((a, b) => a - b);
  const count = results.reduce((a, r) => a + r.count, 0);
  const errors = results.reduce((a, r) => a + r.errors, 0);
  const bytes = results.reduce((a, r) => a + r.bytes, 0);
  const status: Record<string, number> = {};
  for (const r of results) for (const [k, v] of Object.entries(r.status)) status[k] = (status[k] ?? 0) + v;
  console.log(
    `${name.padEnd(11)} ${(count / duration).toFixed(0).padStart(7)} req/s  p50 ${pct(lat, 50).toFixed(2)} ms  p90 ${pct(lat, 90).toFixed(2)} ms  ` +
    `p99 ${pct(lat, 99).toFixed(2)} ms  max ${(lat[lat.length - 1] ?? 0).toFixed(1)} ms  ${(bytes / duration / 1e6).toFixed(1)} MB/s  ` +
    `errors ${errors}  status ${JSON.stringify(status)}` + (server ? `  server CPU ${(cpuMs / 1000 / duration).toFixed(2)} cores` : ""));
}

async function drive(): Promise<void> {
  let url = opt("url", "");
  const n = Number(opt("cats", "10000"));

  if (!url) {
    // per-block rebuild cost, measured in this process before the load starts
    const model = syntheticModel(n);
    for (let i = 0; i < 2; i++) await buildPublished(model, i);   // warm-up
    const runs: Array<Awaited<ReturnType<typeof buildPublished>>> = [];
    for (let i = 0; i < 5; i++) runs.push(await buildPublished(model, 10 + i));
    const last = runs[runs.length - 1]!.p;
    const avg = (f: (r: (typeof runs)[number]) => number): string => (runs.reduce((a, r) => a + f(r), 0) / runs.length).toFixed(0);
    console.log(`synthetic collection: ${n} cats, ${model.activity.length} activities`);
    console.log(`per-block rebuild: snapshot ${avg((r) => r.snapshotMs)} ms + render/compress ${avg((r) => r.renderMs)} ms (off the event loop except JSON.stringify)`);
    console.log(`cats.json: ${(last.cats.identity.body.length / 1024).toFixed(0)} KiB, gzip ${(last.cats.gzip!.body.length / 1024).toFixed(0)} KiB, br ${(last.cats.br!.body.length / 1024).toFixed(0)} KiB; ` +
      `stats.json ${last.stats.identity.body.length} B; cat detail ~${last.cat(1234).identity.body.length} B`);

    server = fork(SELF, ["--serve", "--cats", String(n), "--republish", opt("republish", "12")], { execArgv: FORK_ARGS });
    const port = await new Promise<number>((resolve) => server!.once("message", (m) => resolve((m as { port: number }).port)));
    url = `http://127.0.0.1:${port}`;
  }

  const ids = Array.from({ length: 2000 }, () => Math.floor(Math.random() * n));
  const mix = [
    ...Array<string>(40).fill("/api/stats.json"),
    ...Array<string>(15).fill("/api/activity.json"),
    ...Array<string>(5).fill("/api/traits.json"),
    ...Array<string>(2).fill("/api/cats.json"),
    ...ids.slice(0, 38).map((id) => `/api/cat/${id}.json`),
  ];
  const br = { "accept-encoding": "gzip, deflate, br" };
  const only = opt("only", "");
  const run = async (name: string, paths: string[], headers: Record<string, string>): Promise<void> => {
    if (!only || only === name) await scenario(name, url, paths, headers);
  };
  console.log(`target ${url}, ${opt("connections", "128")} connections, ${opt("workers", "4")} client processes, ${opt("duration", "10")} s each`);
  await run("mix", mix, br);
  await run("stats", ["/api/stats.json"], br);
  await run("cat", ids.map((id) => `/api/cat/${id}.json`), br);
  await run("cats-br", ["/api/cats.json"], br);
  // browsers revalidating: every request carries the current ETag and gets a 304
  const etag = await new Promise<string>((resolve) =>
    http.get(`${url}/api/stats.json`, { headers: br }, (r) => { r.resume(); resolve(String(r.headers.etag)); }));
  await run("revalidate", ["/api/stats.json"], { ...br, "if-none-match": etag });
  server?.kill();
}

if (args[0] === "--serve") await serve();
else if (args[0] === "--client") await client();
else await drive();
