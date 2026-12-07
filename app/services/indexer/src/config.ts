// Configuration from environment variables. Every value is validated at startup so a typo fails fast
// instead of producing a silently wrong index.

export interface Config {
  rpcUrl: string;
  chainId: number;
  collection: string;       // lowercase 0x address
  vault: string;            // lowercase 0x address
  multicall: string;        // Multicall3, same address on every chain that has it
  deployBlock: number;      // first block scanned (the Collection deployment block)
  host: string;
  port: number;
  dbPath: string;
  pollMs: number;           // delay between two head polls once synced
  logRange: number;         // max blocks per eth_getLogs during backfill
  reorgDepth: number;       // how many recent blocks stay re-checkable
  confirmations: number;    // blocks behind head that are indexed (0 = follow the head)
  rpcTimeoutMs: number;
  punks: string;            // CryptoPunks market, lowercase 0x address
  floorMs: number;          // delay between two looks at the punk offers (0 = never, no /api/punk-floor.json)
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

function str(env: NodeJS.ProcessEnv, name: string, def?: string): string {
  const v = env[name];
  if (v !== undefined && v !== "") return v;
  if (def !== undefined) return def;
  throw new Error(`missing environment variable ${name}`);
}

function int(env: NodeJS.ProcessEnv, name: string, def?: number, min = 0): number {
  const raw = env[name];
  if ((raw === undefined || raw === "") && def !== undefined) return def;
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min) throw new Error(`invalid ${name}: ${raw}`);
  return n;
}

function address(env: NodeJS.ProcessEnv, name: string, def?: string): string {
  const v = str(env, name, def);
  if (!ADDRESS.test(v)) throw new Error(`invalid ${name}: ${v}`);
  return v.toLowerCase();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    rpcUrl: str(env, "RPC_URL"),
    chainId: int(env, "CHAIN_ID", undefined, 1),
    collection: address(env, "COLLECTION"),
    vault: address(env, "VAULT"),
    multicall: address(env, "MULTICALL", "0xcA11bde05977b3631167028862bE2a173976CA11"),
    deployBlock: int(env, "DEPLOY_BLOCK"),
    host: str(env, "HOST", "127.0.0.1"),
    port: int(env, "PORT", 8798),
    dbPath: str(env, "DB_PATH", "./indexer.sqlite"),
    pollMs: int(env, "POLL_MS", 2000, 50),
    logRange: int(env, "LOG_RANGE", 5000, 1),
    reorgDepth: int(env, "REORG_DEPTH", 64, 1),
    confirmations: int(env, "CONFIRMATIONS", 0),
    rpcTimeoutMs: int(env, "RPC_TIMEOUT_MS", 15000, 100),
    punks: address(env, "PUNKS", "0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB"),
    floorMs: int(env, "FLOOR_MS", 300000),
  };
}
