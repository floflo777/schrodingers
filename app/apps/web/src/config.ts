// Every deploy-time constant of the site lives here. Values can be overridden at build time
// with NEXT_PUBLIC_* environment variables (they are inlined into the static bundle).

import { SITE } from "@/site";

const env = (v: string | undefined, fallback: string) => (v && v.length > 0 ? v : fallback);

export const CONFIG = {
  /** Collection name and domain: from src/site.config.json (the single source, also used by tools/assets.py). */
  NAME: env(process.env.NEXT_PUBLIC_NAME, SITE.name),
  DOMAIN: SITE.domain,
  URL: SITE.url,
  CHAIN_ID: Number(env(process.env.NEXT_PUBLIC_CHAIN_ID, "1")),
  COLLECTION: env(process.env.NEXT_PUBLIC_COLLECTION, "0xdAa0eab47b6378A1826fAa684e5199725BF9432c") as `0x${string}`,
  /** batch buy helper (src/Sweeper.sol): buys several listed cats in one transaction, skips changed listings, refunds the rest */
  SWEEPER: "0xd9F2377c37C9Df164a7bc0A7aFBD55eC11FaC958" as `0x${string}`,
  VAULT: env(process.env.NEXT_PUBLIC_VAULT, "0x42cB885AB2126661033E5A3e4fa3CBE06c8CA736") as `0x${string}`,
  BMAP: "0x31eF8489aad3F94bB08D5659d55137c0AB1614d4" as `0x${string}`,
  PUNKS: "0xb47e3cd837dDF8e4c57F05d70Ab865de6e193BBB" as `0x${string}`,
  /** On-chain punk images (punkImageSvg). Must be in the rpc filter's ALLOW_TO list. */
  PUNKS_DATA: "0x16F5A35647D6F03D5D3da7b35409D65ba03aF3B2" as `0x${string}`,
  /**
   * Where collection-wide data comes from:
   *   "fixtures"  a fake in-browser API with ~2,000 minted cats (until services/indexer exists)
   *   "api"       the indexer JSON API under API_BASE (see app/shared/api.ts)
   */
  DATA_SOURCE: env(process.env.NEXT_PUBLIC_DATA_SOURCE, "api") as "fixtures" | "api",
  API_BASE: env(process.env.NEXT_PUBLIC_API_BASE, "/api"),
  /** Read-only JSON-RPC for live reads (rpc filter behind nginx). Relative URLs resolve against the page. */
  RPC_URL: env(process.env.NEXT_PUBLIC_RPC_URL, "/rpc"),
  EXPLORER: env(process.env.NEXT_PUBLIC_EXPLORER, "https://etherscan.io"),
  /** Contract constants (src/Collection.sol), used to recompute price() in the browser (src/lib/pricing.ts). */
  MAX_SUPPLY: 10_000,
  MAX_PRICE: 10n ** 18n,
  PACE_PRICE: 2n * 10n ** 16n,     // 0.02 ETH: the price when the mint is exactly on schedule
  DOUBLING: 150n,                  // the price doubles every 150 mints ahead of schedule (halves behind)
  TARGET_DURATION: 24 * 3600,      // the schedule: the whole public supply in 24 h
  MINT_WINDOW: 48 * 3600,          // the public mint closes for good 48 h after mintStart
  /** The page sends price * (100 + margin) / 100 as msg.value; the excess is refunded on chain. */
  MINT_MARGIN_PCT: 50,
  /** Founder reserve and the BMAP free-claim allowance (claims stay open; see src/lib/supply.ts). */
  RESERVED: { bmap: 808, founder: 150 },
  /** mainnet deployment (2026-12-06): public mint opened at 1796548001, closes 48 h later */
  DEPLOY_BLOCK: 26_570_142,
  MINT_START: 1_796_548_001,
  MULTICALL: "0xcA11bde05977b3631167028862bE2a173976CA11" as `0x${string}`,
  BMAP_MAX_ID: 838,
  PUNK_REWARD: 10n ** 17n,
  POLL_MS: 10_000,
} as const;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
export const isDeployed = CONFIG.COLLECTION !== ZERO_ADDRESS;
