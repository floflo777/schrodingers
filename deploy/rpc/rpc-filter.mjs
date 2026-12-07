// rpc-filter.mjs: JSON-RPC read filter that sits between nginx (/rpc) and an Ethereum node.
// A single file with no dependencies (Node 18 or later). nginx cannot read a JSON body, so this
// process does: it lets only reads through, checks every parameter, rebuilds the request it sends
// to the node (nothing the client wrote is forwarded as is), keeps a very short cache and
// coalesces identical in-flight requests.
//
//   UPSTREAM=http://127.0.0.1:8545 PORT=8799 node rpc-filter.mjs
//
// Environment variables (all optional except UPSTREAM):
//   UPSTREAM             http(s) address of the node
//   HOST, PORT           listen address, 127.0.0.1:8799 by default (never expose this port directly)
//   ALLOW_TO             contract addresses allowed for eth_call, eth_getLogs, eth_getBalance and
//                        eth_getCode, comma-separated; empty = all
//   LENS_FILE            file holding the creation code of the deployless batched read (lens.hex, next
//                        to this file). An eth_call with no recipient is accepted only if its data
//                        starts with this exact code, and its target must be listed in ALLOW_TO
//                        when that list is set. File missing: every call with no recipient
//                        is rejected.
//   MAX_BODY             maximum body size, in bytes (262144)
//   MAX_BATCH            maximum number of requests in a JSON-RPC batch (50)
//   MAX_LOG_RANGE        maximum number of blocks covered by one eth_getLogs (100000)
//   CACHE_MS             lifetime of a "latest" read (1500)
//   BLOCK_CACHE_MS       as long as the chain head has not moved, a "latest" read stays valid for up
//                        to this long (12000); 0 to stick to CACHE_MS. Either way it expires as soon
//                        as the head advances (HEAD_MS polling, or a receipt from a newer block)
//   IMMUTABLE_MS         lifetime of a result that will never change (3600000)
//   STALE_MS             if the node is saturated or not responding, the last known response is still
//                        served for this long rather than an error (30000); 0 to never do so
//   CACHE_BYTES          maximum cache size, in bytes of responses (67108864)
//   HEAD_MS              chain head polling interval (1000)
//   FINALITY             depth from which a block is considered final (64)
//   MAX_UPSTREAM         concurrent requests to the node (32)
//   MAX_QUEUE            requests waiting for a slot; beyond that they are rejected (512)
//   UPSTREAM_TIMEOUT_MS  time allowed for the node to answer (10000)
//   PAID_UPSTREAM        second, metered node (provider key), served first as long as its budget allows;
//                        UPSTREAM remains the fallback node and the one used for head tracking. Empty = UPSTREAM only.
//   FALLBACK_UPSTREAMS   other public nodes, comma-separated, tried in order when UPSTREAM
//                        fails (blocked, quota, non-JSON response); a failing node is set aside for 60 s
//   PAID_CU_PER_DAY      budget of the second node in compute units per day (1000000 = 30 M per month)
//   PAID_CU_PER_SEC      instantaneous cap of the second node (450, below the 500 of the Alchemy free plan)
//   PAID_BURST_S         reserve that can accumulate, in seconds of daily budget (3600)
//   IP_RATE, IP_BURST    per-IP budget, in node calls per second and in burst (20, 200).
//                        Only requests that reach the node are counted; a response served
//                        from the cache costs nothing. The address is read from the X-Real-IP header
//                        set by nginx. IP_RATE=0 disables this budget.
//
// GET /stats returns the counters, only for a local call that does not come through nginx.

import http from "node:http";
import https from "node:https";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const num = (env, name, def) => {
  const v = env[name];
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} invalide`);
  return n;
};

const ADDR = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const DATA = /^0x([0-9a-fA-F]{2})*$/;
const QUANTITY = /^0x(0|[1-9a-fA-F][0-9a-fA-F]{0,15})$/;
const METHODS = new Set(["eth_call", "eth_getLogs", "eth_blockNumber", "eth_chainId", "eth_getTransactionReceipt", "eth_getBalance", "eth_getCode", "eth_getBlockByNumber", "eth_getTransactionByHash"]);

class Reject extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
const bad = (message) => new Reject(-32602, message);

export function createFilter(env = process.env) {
  const cfg = {
    upstream: env.UPSTREAM || "",
    allowTo: new Set((env.ALLOW_TO || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)),
    maxBody: num(env, "MAX_BODY", 262144),
    maxBatch: num(env, "MAX_BATCH", 50),
    maxLogRange: num(env, "MAX_LOG_RANGE", 100000),
    cacheMs: num(env, "CACHE_MS", 1500),
    blockCacheMs: num(env, "BLOCK_CACHE_MS", 12000),
    immutableMs: num(env, "IMMUTABLE_MS", 3600000),
    staleMs: num(env, "STALE_MS", 30000),
    cacheBytes: num(env, "CACHE_BYTES", 64 * 1024 * 1024),
    headMs: num(env, "HEAD_MS", 1000),
    finality: num(env, "FINALITY", 64),
    maxUpstream: num(env, "MAX_UPSTREAM", 32),
    maxQueue: num(env, "MAX_QUEUE", 512),
    upstreamTimeoutMs: num(env, "UPSTREAM_TIMEOUT_MS", 10000),
    ipRate: num(env, "IP_RATE", 20),
    ipBurst: num(env, "IP_BURST", 200),
  };
  if (!/^https?:\/\//.test(cfg.upstream)) throw new Error("UPSTREAM doit être une adresse http:// ou https://");
  for (const a of cfg.allowTo) if (!ADDR.test(a)) throw new Error("ALLOW_TO contient une adresse invalide : " + a);
  // creation code of the batched read: the only call with no recipient that is allowed
  let lens = null;
  try {
    const text = readFileSync(env.LENS_FILE || join(dirname(fileURLToPath(import.meta.url)), "lens.hex"), "utf8").trim().toLowerCase();
    if (/^0x([0-9a-f]{2}){64,}$/.test(text)) lens = text;
  } catch { /* file missing: no call without a recipient */ }
  const upstreamUrl = new URL(cfg.upstream);
  const lib = upstreamUrl.protocol === "https:" ? https : http;
  const paidUrl = env.PAID_UPSTREAM ? new URL(env.PAID_UPSTREAM) : null;
  // Alchemy cost per method, in compute units
  const CU = { eth_call: 26, eth_blockNumber: 10, eth_chainId: 0, eth_getBalance: 19, eth_getCode: 19, eth_getLogs: 75, eth_getTransactionReceipt: 15, eth_getBlockByNumber: 16, eth_getTransactionByHash: 17 };
  const paid = {
    perSec: num(env, "PAID_CU_PER_SEC", 450),
    refill: num(env, "PAID_CU_PER_DAY", 1_000_000) / 86400,
    cap: (num(env, "PAID_CU_PER_DAY", 1_000_000) / 86400) * num(env, "PAID_BURST_S", 3600),
    tokens: 0, t: Date.now(), sec: 0, secUsed: 0, off: 0,
  };
  paid.tokens = paid.cap;
  function paidTake(method) {
    if (!paidUrl) return false;
    const now = Date.now();
    if (now < paid.off) return false;
    paid.tokens = Math.min(paid.cap, paid.tokens + ((now - paid.t) / 1000) * paid.refill); paid.t = now;
    const s = Math.floor(now / 1000); if (s !== paid.sec) { paid.sec = s; paid.secUsed = 0; }
    const c = CU[method] ?? 26;
    if (paid.tokens < c || paid.secUsed + c > paid.perSec) return false;
    paid.tokens -= c; paid.secUsed += c; stats.paid = (stats.paid || 0) + 1; stats.paidCU = (stats.paidCU || 0) + c;
    return true;
  }
  async function upstreamCall(body) {
    if (paidTake(body.method)) {
      try {
        const r = await upstreamRaw(body, paidUrl);
        const code = r && r.error && r.error.code;
        if (code === 429 || code === -32005 || (r && r.error && /capacity|rate|limit/i.test(String(r.error.message)))) { paid.off = Date.now() + 10_000; stats.paidLimited = (stats.paidLimited || 0) + 1; }
        else return r;
      } catch { paid.off = Date.now() + 5_000; stats.paidErrors = (stats.paidErrors || 0) + 1; }
    }
    return freeCall(body);
  }
  // free nodes: UPSTREAM then the fallbacks; a node that fails is set aside for one minute
  const free = [upstreamUrl, ...String(env.FALLBACK_UPSTREAMS || "").split(",").map((x) => x.trim()).filter((x) => /^https?:\/\//.test(x)).map((x) => new URL(x))]
    .map((url) => ({ url, off: 0, agent: url === upstreamUrl ? null : new (url.protocol === "https:" ? https : http).Agent({ keepAlive: true, maxSockets: cfg.maxUpstream }) }));
  async function freeCall(body) {
    let last;
    const now = Date.now();
    const order = free.filter((n) => n.off <= now);
    for (const n of order.length ? order : free) {
      try {
        const r = await upstreamRaw(body, n.url, n.agent);
        const e = r && r.error;
        if (e && !/revert/i.test(String(e.message)) && e.code !== 3 && (e.code !== -32000 || /rate|limit|capacity|available|denied|unauthori/i.test(String(e.message)))) { n.off = Date.now() + 60_000; last = r; stats.fallbacks = (stats.fallbacks || 0) + 1; continue; }
        return r;
      } catch (err) { n.off = Date.now() + 60_000; last = err; stats.fallbacks = (stats.fallbacks || 0) + 1; }
    }
    if (last instanceof Error || !last) throw last || new Error("aucun nœud");
    return last;
  }
  const agent = new lib.Agent({ keepAlive: true, maxSockets: cfg.maxUpstream });
  const paidAgent = paidUrl ? new (paidUrl.protocol === "https:" ? https : http).Agent({ keepAlive: true, maxSockets: cfg.maxUpstream }) : undefined;

  const stats = {
    started: Date.now(), http: 0, calls: 0, hits: 0, coalesced: 0, upstream: 0, upstreamErrors: 0,
    rejected: 0, shed: 0, limited: 0, stale: 0, httpErrors: 0, headPolls: 0, evicted: 0,
  };

  // ───────── validation: returns { method, params, ttl } with rebuilt parameters ─────────

  const address = (v, what) => {
    if (typeof v !== "string" || !ADDR.test(v)) throw bad(what + " : adresse invalide");
    const a = v.toLowerCase();
    if (cfg.allowTo.size && !cfg.allowTo.has(a)) throw bad(what + " : adresse non autorisée");
    return a;
  };
  const latest = (v) => { if (v !== "latest") throw bad("seul le bloc \"latest\" est accepté"); return "latest"; };
  const only = (o, keys, what) => {
    if (o === null || typeof o !== "object" || Array.isArray(o)) throw bad(what + " : objet attendu");
    for (const k of Object.keys(o)) if (!keys.includes(k)) throw bad(what + " : champ refusé " + k.slice(0, 32));
  };
  const arity = (p, n) => { if (!Array.isArray(p) || p.length !== n) throw bad(`${n} paramètre(s) attendu(s)`); };
  const blockTag = (v, head) => {
    if (v === undefined || v === "latest") return { n: head, tag: "latest" };
    if (typeof v !== "string" || !QUANTITY.test(v)) throw bad("numéro de bloc invalide");
    const n = Number(BigInt(v));
    if (!Number.isSafeInteger(n)) throw bad("numéro de bloc invalide");
    return { n, tag: "0x" + n.toString(16) };
  };

  function validate(method, params) {
    if (typeof method !== "string" || !METHODS.has(method)) throw new Reject(-32601, "méthode refusée");
    if (method === "eth_blockNumber" || method === "eth_chainId") {
      if (params !== undefined && !(Array.isArray(params) && params.length === 0)) throw bad("aucun paramètre attendu");
      return { method, params: [], kind: method === "eth_chainId" ? "immutable" : "latest", cost: 1 };
    }
    if (method === "eth_call") {
      arity(params, 2);
      const c = params[0];
      only(c, ["to", "data", "input", "from", "value"], "appel");
      if (c.to === undefined || c.to === null) {
        // deployless batched read: the expected creation code, then its arguments
        const d = c.data !== undefined ? c.data : c.input;
        if (!lens || c.to === null || c.from !== undefined || c.value !== undefined || (c.data !== undefined && c.input !== undefined)) throw bad("appel sans destinataire refusé");
        if (typeof d !== "string" || !DATA.test(d)) throw bad("data invalide");
        const data = d.toLowerCase();
        if (!data.startsWith(lens) || data.length < lens.length + 64 * 5) throw bad("appel sans destinataire refusé");
        const target = data.slice(lens.length, lens.length + 64);
        if (!/^0{24}/.test(target)) throw bad("cible invalide");
        address("0x" + target.slice(24), "cible"); // subject to ALLOW_TO like an ordinary recipient
        // hundreds of reads in one call: the cost tracks the size more closely than for an ordinary call
        return { method, params: [{ data }, latest(params[1])], kind: "latest", cost: 2 + Math.floor(data.length / 16384) };
      }
      const out = { to: address(c.to, "to") };
      if (c.from !== undefined) { if (typeof c.from !== "string" || !ADDR.test(c.from)) throw bad("from invalide"); out.from = c.from.toLowerCase(); }
      const data = c.data !== undefined ? c.data : c.input;
      if (c.data !== undefined && c.input !== undefined && c.data !== c.input) throw bad("data et input diffèrent");
      if (data !== undefined) { if (typeof data !== "string" || !DATA.test(data)) throw bad("data invalide"); out.data = data.toLowerCase(); }
      if (c.value !== undefined) { if (typeof c.value !== "string" || !/^0x(0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/.test(c.value)) throw bad("value invalide"); out.value = c.value.toLowerCase(); }
      return { method, params: [out, latest(params[1])], kind: "latest", cost: 1 + Math.floor((out.data || "").length / 65536) };
    }
    if (method === "eth_getBlockByNumber") {
      arity(params, 2);
      if (params[1] !== false) throw bad("seulement les en-têtes (false)");
      return { method, params: [latest(params[0]), false], kind: "latest", cost: 1 };
    }
    if (method === "eth_getBalance") {
      // the balance of any account (the visitor's wallet): harmless, outside ALLOW_TO
      arity(params, 2);
      if (typeof params[0] !== "string" || !ADDR.test(params[0])) throw bad("adresse invalide");
      return { method, params: [params[0].toLowerCase(), latest(params[1])], kind: "latest", cost: 1 };
    }
    if (method === "eth_getCode") {
      arity(params, 2);
      return { method, params: [address(params[0], "adresse"), latest(params[1])], kind: "latest", cost: 1 };
    }
    if (method === "eth_getTransactionByHash") {
      // viem requests it while waiting for a receipt, to detect a replaced transaction
      arity(params, 1);
      if (typeof params[0] !== "string" || !HASH.test(params[0])) throw bad("hachage invalide");
      return { method, params: [params[0].toLowerCase()], kind: "short", cost: 1 };
    }
    if (method === "eth_getTransactionReceipt") {
      arity(params, 1);
      if (typeof params[0] !== "string" || !HASH.test(params[0])) throw bad("hachage invalide");
      return { method, params: [params[0].toLowerCase()], kind: "receipt", cost: 1 };
    }
    // eth_getLogs
    arity(params, 1);
    const f = params[0];
    only(f, ["address", "fromBlock", "toBlock", "topics"], "filtre");
    if (head.number === null) throw new Reject(-32005, "tête de chaîne inconnue, réessayez");
    const out = {};
    if (Array.isArray(f.address)) {
      if (f.address.length < 1 || f.address.length > 4) throw bad("entre une et quatre adresses");
      out.address = f.address.map((a) => address(a, "address"));
    } else out.address = address(f.address, "address");
    const from = blockTag(f.fromBlock, head.number), to = blockTag(f.toBlock, head.number);
    if (to.n < from.n) throw bad("toBlock avant fromBlock");
    if (to.n - from.n + 1 > cfg.maxLogRange) throw bad(`plage limitée à ${cfg.maxLogRange} blocs`);
    out.fromBlock = from.tag; out.toBlock = to.tag;
    if (f.topics !== undefined) {
      if (!Array.isArray(f.topics) || f.topics.length > 4) throw bad("topics invalides");
      const topic = (t) => { if (typeof t !== "string" || !HASH.test(t)) throw bad("topic invalide"); return t.toLowerCase(); };
      out.topics = f.topics.map((t) => {
        if (t === null) return null;
        if (Array.isArray(t)) { if (t.length < 1 || t.length > 8) throw bad("topics invalides"); return t.map(topic); }
        return topic(t);
      });
    }
    const final = to.tag !== "latest" && to.n <= head.number - cfg.finality;
    return { method, params: [out], kind: final ? "immutable" : "latest", cost: 1 + Math.floor((to.n - from.n) / 10000) };
  }

  // ───────── chain head tracking ─────────

  const head = { number: null, at: 0 };
  async function pollHead() {
    try {
      stats.headPolls++;
      const r = await freeCall({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] });
      const n = Number(BigInt(r.result));
      if (Number.isSafeInteger(n)) { head.number = n; head.at = Date.now(); }
    } catch { if (Date.now() - head.at > 30000) head.number = null; }
  }

  // ───────── cache bounded in bytes, insertion order = age order ─────────

  const cache = new Map(); // key → { payload, t, head, kind, size }
  let cacheSize = 0;
  function cacheGet(key) {
    const e = cache.get(key);
    if (!e) return null;
    const age = Date.now() - e.t;
    // A read of the "latest" state only holds for the block it was made at: as soon as the head
    // advances it is stale, even if only half a second old. Otherwise the page would read back,
    // right after a transaction is confirmed, the state from before it.
    const ok = e.kind === "immutable" ? age < cfg.immutableMs
      : e.kind === "block" && head.number !== null ? e.head === head.number && age < Math.max(cfg.cacheMs, cfg.blockCacheMs)
      : age < cfg.cacheMs;
    if (!ok) return null; // the stale entry stays in place as a fallback, until it is replaced or evicted
    if (e.kind === "immutable") { cache.delete(key); cache.set(key, e); } // refreshes its rank
    return e;
  }
  /** last known response, even if stale, for when the node cannot be reached */
  function cacheStale(key) {
    const e = cache.get(key);
    return e && e.kind !== "short" && Date.now() - e.t < cfg.staleMs ? e : null;
  }
  function cachePut(key, payload, kind, at = head.number) {
    const old = cache.get(key);
    if (old) { cache.delete(key); cacheSize -= old.size; }
    const size = payload.length + 200;
    if (size > cfg.cacheBytes / 4) return;
    cache.set(key, { payload, t: Date.now(), head: at, kind, size });
    cacheSize += size;
    for (const [k, e] of cache) {
      if (cacheSize <= cfg.cacheBytes) break;
      cache.delete(k); cacheSize -= e.size; stats.evicted++;
    }
  }

  // ───────── node: capped number of concurrent requests, bounded queue ─────────

  let active = 0;
  const queue = [];
  function slot() {
    if (active < cfg.maxUpstream) { active++; return Promise.resolve(); }
    if (queue.length >= cfg.maxQueue) return Promise.reject(new Reject(-32005, "service saturé, réessayez"));
    return new Promise((resolve) => queue.push(resolve));
  }
  function release() {
    const next = queue.shift();
    if (next) next(); else active--;
  }

  function upstreamRaw(body, url = upstreamUrl, viaAgent = null) {
    return new Promise((resolve, reject) => {
      const text = JSON.stringify(body);
      const req = (url.protocol === "https:" ? https : http).request(url, {
        method: "POST", agent: viaAgent || (url === upstreamUrl ? agent : paidAgent), timeout: cfg.upstreamTimeoutMs,
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(text) },
      }, (res) => {
        const parts = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => {
          try {
            const j = JSON.parse(Buffer.concat(parts).toString("utf8"));
            if (j === null || typeof j !== "object" || Array.isArray(j)) throw new Error("réponse inattendue");
            resolve(j);
          } catch (e) { reject(e); }
        });
        res.on("error", reject);
      });
      req.on("timeout", () => req.destroy(new Error("délai dépassé")));
      req.on("error", reject);
      req.end(text);
    });
  }

  // ───────── per-IP budget, counted in node calls ─────────

  const buckets = new Map(); // ip → { tokens, t }
  function spend(ip, cost) {
    if (!cfg.ipRate || !ip) return true;
    const now = Date.now();
    let b = buckets.get(ip);
    if (!b) {
      if (buckets.size > 200000) { // bounded table: the oldest entries are removed
        let n = 0;
        for (const k of buckets.keys()) { buckets.delete(k); if (++n >= 20000) break; }
      }
      b = { tokens: cfg.ipBurst, t: now };
    } else {
      buckets.delete(ip); // moved back to the end of the table
      b.tokens = Math.min(cfg.ipBurst, b.tokens + (now - b.t) / 1000 * cfg.ipRate);
      b.t = now;
    }
    buckets.set(ip, b);
    if (b.tokens < cost) return false;
    b.tokens -= cost;
    return true;
  }

  // ───────── one JSON-RPC request ─────────

  const inflight = new Map();
  const errorPayload = (code, message) => `"error":${JSON.stringify({ code, message })}`;

  /** returns the `"result":…` or `"error":…` fragment to place after the client's id */
  async function answer(item, ip) {
    stats.calls++;
    let q;
    try {
      if (item === null || typeof item !== "object" || Array.isArray(item)) throw new Reject(-32600, "requête invalide");
      q = validate(item.method, item.params);
    } catch (e) {
      stats.rejected++;
      const m = item && typeof item.method === "string" ? item.method.slice(0, 40) : "?";
      stats.rejectedBy = stats.rejectedBy || {};
      const k = m + " : " + (e && e.message ? String(e.message).slice(0, 60) : "?");
      if (Object.keys(stats.rejectedBy).length < 50 || stats.rejectedBy[k]) stats.rejectedBy[k] = (stats.rejectedBy[k] || 0) + 1;
      return errorPayload(e instanceof Reject ? e.code : -32600, e instanceof Reject ? e.message : "requête invalide");
    }
    const key = createHash("sha256").update(q.method).update("\n").update(JSON.stringify(q.params)).digest("base64");
    const hit = cacheGet(key);
    if (hit) { stats.hits++; return hit.payload; }
    const running = inflight.get(key);
    if (running) { stats.coalesced++; return running; }
    if (!spend(ip, q.cost)) { stats.limited++; return errorPayload(-32005, "trop de requêtes, ralentissez"); }
    const p = (async () => {
      try { await slot(); } catch (e) {
        stats.shed++;
        const old = cacheStale(key);
        if (old) { stats.stale++; return old.payload; }
        return errorPayload(e.code, e.message);
      }
      try {
        stats.upstream++;
        const asked = head.number; // the response is stored under the head known when the request was sent, never under a newer one
        const r = await upstreamCall({ jsonrpc: "2.0", id: 1, method: q.method, params: q.params });
        let payload, kind;
        if (r.error !== undefined && r.error !== null) {
          const e = r.error;
          const err = { code: Number.isInteger(e.code) ? e.code : -32000, message: String(e.message || "erreur").slice(0, 300) };
          if (typeof e.data === "string" && DATA.test(e.data) && e.data.length <= 2048) err.data = e.data;
          payload = `"error":${JSON.stringify(err)}`;
          kind = "short";
        } else {
          payload = `"result":${JSON.stringify(r.result === undefined ? null : r.result)}`;
          kind = q.kind === "immutable" ? "immutable" : q.kind === "latest" ? "block" : "short";
          if (q.kind === "receipt" && r.result && typeof r.result.blockNumber === "string" && head.number !== null) {
            try {
              const n = Number(BigInt(r.result.blockNumber));
              if (n <= head.number - cfg.finality) kind = "immutable";
              // a receipt from a block newer than the known head: the head advances right away, and with it
              // all cached reads, so that whoever has just seen their transaction confirmed reads the state after it
              if (Number.isSafeInteger(n) && n > head.number && n < head.number + 1000) { head.number = n; head.at = Date.now(); }
            } catch { /* stays short */ }
          }
        }
        cachePut(key, payload, kind, asked);
        return payload;
      } catch {
        stats.upstreamErrors++;
        const old = cacheStale(key);
        if (old) { stats.stale++; return old.payload; }
        return errorPayload(-32603, "le nœud ne répond pas");
      } finally { release(); }
    })();
    inflight.set(key, p);
    try { return await p; } finally { inflight.delete(key); }
  }

  const idOf = (item) => {
    const id = item && typeof item === "object" && !Array.isArray(item) ? item.id : null;
    if (id === null || id === undefined) return "null";
    if (typeof id === "number" && Number.isFinite(id)) return JSON.stringify(id);
    if (typeof id === "string" && id.length <= 64) return JSON.stringify(id);
    return "null";
  };
  const envelope = (item, payload) => `{"jsonrpc":"2.0","id":${idOf(item)},${payload}}`;

  // ───────── HTTP ─────────

  function reply(res, status, text) {
    if (status >= 400) stats.httpErrors++;
    res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text), "cache-control": "no-store", "x-content-type-options": "nosniff" });
    res.end(text);
  }
  const plainError = (res, status, code, message) => reply(res, status, `{"jsonrpc":"2.0","id":null,${errorPayload(code, message)}}`);

  function handle(req, res) {
    const path = (req.url || "").split("?")[0];
    const viaProxy = req.headers["x-real-ip"] !== undefined || req.headers["x-forwarded-for"] !== undefined;
    if (req.method === "GET" && path === "/stats") {
      const local = ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress);
      if (!local || viaProxy) return plainError(res, 404, -32600, "introuvable");
      return reply(res, 200, JSON.stringify({ ...stats, head: head.number, cacheEntries: cache.size, cacheBytes: cacheSize, active, queued: queue.length, ips: buckets.size, paidBudget: paidUrl ? { tokens: Math.round(paid.tokens), cap: Math.round(paid.cap), resting: paid.off > Date.now() } : null }));
    }
    stats.http++;
    if (path !== "/rpc" && path !== "/") return plainError(res, 404, -32600, "introuvable");
    if (req.method !== "POST") { res.setHeader("allow", "POST"); return plainError(res, 405, -32600, "POST uniquement"); }
    if (!/^application\/json\s*(;|$)/i.test(req.headers["content-type"] || "")) return plainError(res, 415, -32600, "content-type application/json attendu");
    if (Number(req.headers["content-length"] || 0) > cfg.maxBody) { req.resume(); return plainError(res, 413, -32600, "corps trop volumineux"); }
    const ip = typeof req.headers["x-real-ip"] === "string" ? req.headers["x-real-ip"].slice(0, 64) : "";
    const parts = [];
    let size = 0, over = false;
    req.on("data", (d) => {
      if (over) return;
      size += d.length;
      if (size > cfg.maxBody) { over = true; plainError(res, 413, -32600, "corps trop volumineux"); req.destroy(); return; }
      parts.push(d);
    });
    req.on("error", () => {});
    req.on("end", async () => {
      if (over) return;
      let body;
      try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); }
      catch { stats.rejected++; return plainError(res, 400, -32700, "JSON illisible"); }
      try {
        if (Array.isArray(body)) {
          if (body.length === 0 || body.length > cfg.maxBatch) { stats.rejected++; return plainError(res, 200, -32600, `lot limité à ${cfg.maxBatch} requêtes`); }
          const payloads = await Promise.all(body.map((item) => answer(item, ip)));
          return reply(res, 200, "[" + payloads.map((p, i) => envelope(body[i], p)).join(",") + "]");
        }
        const payload = await answer(body, ip);
        const busy = payload.startsWith('"error":{"code":-32005');
        return reply(res, busy ? 503 : 200, envelope(body, payload));
      } catch { return plainError(res, 500, -32603, "erreur interne"); }
    });
  }

  const server = http.createServer(handle);
  server.headersTimeout = 10000;
  server.requestTimeout = 15000;
  server.keepAliveTimeout = 65000;
  server.maxHeadersCount = 64;
  let timer = null;

  return {
    cfg, stats, lens: !!lens, paidState: () => ({ tokens: Math.round(paid.tokens), cap: Math.round(paid.cap), off: paid.off > Date.now() }),
    async listen(port = num(env, "PORT", 8799), host = env.HOST || "127.0.0.1") {
      await pollHead();
      timer = setInterval(pollHead, cfg.headMs);
      await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, host, resolve); });
      return server.address();
    },
    close() { clearInterval(timer); agent.destroy(); return new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }); },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const filter = createFilter();
  const a = await filter.listen();
  console.log(`rpc-filter : écoute sur ${a.address}:${a.port}, nœud ${filter.cfg.upstream}`);
  if (!filter.lens) console.log("rpc-filter : lens.hex introuvable ou invalide, les lectures groupées sans déploiement seront refusées");
  for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => filter.close().then(() => process.exit(0)));
}
