// Test helpers around a running indexer: raw HTTP GET (no automatic decompression) and waiting
// until the API has indexed a given block.

import http from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import zlib from "node:zlib";
import type { Config } from "../src/config.ts";
import { startService, type Service } from "../src/main.ts";
import { sleep, type Chain, type Deployment } from "./chain.ts";

export interface Got { status: number; headers: http.IncomingHttpHeaders; raw: Buffer; body: any }

export function get(port: number, path: string, headers: Record<string, string> = {}): Promise<Got> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks);
        const enc = res.headers["content-encoding"];
        const plain = enc === "br" ? zlib.brotliDecompressSync(raw) : enc === "gzip" ? zlib.gunzipSync(raw) : raw;
        let body: any = null;
        try { body = plain.length ? JSON.parse(plain.toString("utf8")) : null; } catch { body = plain.toString("utf8"); }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, raw, body });
      });
    });
    req.on("error", reject);
  });
}

/** starts the service in-process on a free port with a fresh database; indexer log lines go to `logs` */
export async function startIndexer(chain: Chain, d: Deployment, extra: Partial<Config> = {}, logs: string[] = []): Promise<Service> {
  const dir = mkdtempSync(join(tmpdir(), "pq-indexer-test-"));
  const cfg: Config = {
    rpcUrl: chain.url,
    chainId: Number(d.chainId),
    collection: d.collection,
    vault: d.vault,
    multicall: "0xca11bde05977b3631167028862be2a173976ca11",
    deployBlock: d.deployBlock,
    host: "127.0.0.1",
    port: 0,
    dbPath: join(dir, "index.sqlite"),
    pollMs: 50,
    logRange: 4,
    reorgDepth: 32,
    confirmations: 0,
    rpcTimeoutMs: 5000,
    punks: "0xb47e3cd837ddf8e4c57f05d70ab865de6e193bbb",
    floorMs: 0,
    ...extra,
  };
  return startService(cfg, { log: (m) => logs.push(m) });
}

/** waits until /api/stats.json reports at least `block` (default: the chain head) */
export async function synced(svc: Service, chain: Chain, block?: number, timeoutMs = 20000): Promise<any> {
  const target = block ?? (await chain.blockNumber());
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await get(svc.port, "/api/stats.json");
    if (r.status === 200 && r.body.block >= target) return r.body;
    await sleep(30);
  }
  throw new Error(`indexer did not reach block ${target} (last error: ${svc.indexer.lastError})`);
}
