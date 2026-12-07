// Entry point: one process that follows the chain (single writer) and serves the JSON API.
//
//   RPC_URL=http://127.0.0.1:8545 CHAIN_ID=1 COLLECTION=0x… VAULT=0x… DEPLOY_BLOCK=… \
//     node --disable-warning=ExperimentalWarning --import ./src/register.ts src/main.ts     (= npm start)
//
// Node >= 22.18 runs the TypeScript sources directly (type stripping); there is no build step and
// no runtime dependency. src/register.ts must be loaded first (see there why).
//
// Environment (see src/config.ts): RPC_URL, CHAIN_ID, COLLECTION, VAULT, DEPLOY_BLOCK are required;
// MULTICALL, HOST (127.0.0.1), PORT (8798), DB_PATH (./indexer.sqlite), POLL_MS (2000),
// LOG_RANGE (5000), REORG_DEPTH (64), CONFIRMATIONS (0), RPC_TIMEOUT_MS (15000), PUNKS,
// FLOOR_MS (300000, 0 = off) are optional.

import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadConfig, type Config } from "./config.ts";
import { Store } from "./db.ts";
import { FloorWatcher } from "./floor.ts";
import { Indexer } from "./indexer.ts";
import { Rpc } from "./rpc.ts";
import { createApiServer, Published, type ApiServer } from "./server.ts";

export interface Service {
  cfg: Config;
  indexer: Indexer;
  api: ApiServer;
  store: Store;
  port: number;
  stop(): Promise<void>;
}

/** starts the indexer and the HTTP server; used by main() and by the tests */
export async function startService(cfg: Config, opts: { log?: (m: string) => void } = {}): Promise<Service> {
  const store = new Store(cfg.dbPath);
  let api: ApiServer | null = null;
  const floor = cfg.floorMs > 0 ? new FloorWatcher(new Rpc(cfg.rpcUrl, cfg.rpcTimeoutMs), cfg, opts.log ?? console.log) : null;
  let punksHeld = -1;
  const indexer = new Indexer(cfg, store, {
    log: opts.log,
    onPublish: async (snapshot) => {
      const t0 = performance.now();
      const p = await Published.build(snapshot);
      api!.publish(p);
      // the vault bought a punk: the cheapest punk on sale has changed, read it again now
      const held = snapshot.stats.vault.punks.length;
      if (punksHeld >= 0 && held !== punksHeld) floor?.refresh();
      punksHeld = held;
      const ms = performance.now() - t0;
      if (ms > 250) (opts.log ?? console.log)(`publish of block ${snapshot.block} took ${ms.toFixed(0)} ms`);
    },
  });
  api = createApiServer(() => ({
    synced: indexer.synced,
    block: indexer.snapshot?.block ?? null,
    head: indexer.head,
    lastError: indexer.lastError,
  }), floor ? () => floor.doc : undefined);
  await new Promise<void>((resolve, reject) => {
    api!.server.once("error", reject);
    api!.server.listen(cfg.port, cfg.host, () => resolve());
  });
  const address = api.server.address();
  const port = typeof address === "object" && address ? address.port : cfg.port;

  await indexer.init();
  const loop = indexer.run();
  floor?.start();

  return {
    cfg, indexer, api, store, port,
    async stop() {
      floor?.stop();
      indexer.stop();
      await loop;
      api!.server.closeAllConnections();
      await new Promise<void>((r) => api!.server.close(() => r()));
      store.close();
    },
  };
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const service = await startService(cfg);
  console.log(`indexer listening on http://${cfg.host}:${service.port}, chain ${cfg.chainId}, collection ${cfg.collection}`);
  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: shutting down`);
    service.stop().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

// run main() only when executed directly, not when imported by the tests
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
