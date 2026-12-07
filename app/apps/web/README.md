# apps/web

The Schrodingers site: Next.js (App Router) + strict TypeScript, static export (`output: "export"`),
plain CSS with variables, TanStack Query for data, viem for RPC and wallets (EIP-6963, no WalletConnect).

## Run

```sh
npm install
npm run dev                 # http://localhost:3100 (NEXT_PUBLIC_DATA_SOURCE=fixtures for simulated data)
npm run build               # next build + scripts/postbuild.mjs -> out/ and deploy/csp.conf
npm run serve               # out/ on http://127.0.0.1:8791 with the production CSP, /rpc proxied to RPC_UPSTREAM
npm run shots               # headless Chromium screenshots of every page at 320..1920 px into shots/
npm run typecheck
node scripts/e2e-fork.mjs   # end to end on a mainnet fork: anvil + indexer + built site + headless browser
```

`scripts/e2e-fork.mjs` forks mainnet (FORK_RPC, default the local node) with anvil, runs the indexer on
the fork, serves out/ and drives Chromium with an injected EIP-6963 test wallet: create and verify a
phrase, mint, find the cat on /my, then list, change the price, take off sale, buy with a second
phrase, make an offer, accept it, make a receiving code, give, and withdraw the proceeds.

`npm run shots` fails on horizontal overflow, console errors (CSP violations included), layout
shift above 0.02 and tap targets under 40 px. Chromium: `~/.cache/ms-playwright/chromium-1148`
(or `CHROME=...`). `DEVICES=390,1280 npm run shots -- http://127.0.0.1:8791 home` narrows it.

## Build-time settings (`NEXT_PUBLIC_*`, inlined)

| variable | default | |
|---|---|---|
| `NEXT_PUBLIC_DATA_SOURCE` | `api` | `fixtures` for simulated data |
| `NEXT_PUBLIC_API_BASE` | `/api` | indexer base URL |
| `NEXT_PUBLIC_RPC_URL` | `/rpc` | read-only RPC (the rpc filter) |
| `NEXT_PUBLIC_COLLECTION`, `NEXT_PUBLIC_VAULT` | mainnet deployment | contract addresses |
| `NEXT_PUBLIC_CHAIN_ID` | `1` | |

Name, domain, X handle, description: `src/site.config.json` only (then `python3 tools/assets.py --app .`
to regenerate icons, OG card, manifest, robots, sitemap, security.txt and `nginx/site.conf`).

## Layout

```
src/
  config.ts            deploy constants (addresses, data source, contract constants)
  site.config.json     name, domain, X handle (single source), site.ts typed view, metadata.ts, copy.ts
  data/                THE data seam: source.ts picks http.ts (indexer) or fixtures.ts (simulated)
  core/runtime.tsx     THE packages/core bridge: session (phrase in memory), journal, reader on /rpc, simulate+send
  components/flows/    PhraseGate, MintFlow, MyCatsFlow, JournalTools, MarketFlows (buy, bid, list, give, ...)
  lib/pricing.ts       exact port of Collection.price() / mintOpen(), PriceView for the UI
  lib/supply.ts        progress bar: founder reserve + BMAP claimed, then public mints
  lib/art.ts           cat -> image via packages/art toSvg
  lib/wallet.tsx       EIP-6963 discovery, connect, chain switch, viem wallet client
  lib/rpc.ts           viem public client on /rpc (batched), punk image reads
  lib/queries.ts       TanStack Query hooks (stats, cats, cat, activity, traits, punk images)
  components/          header, footer, price card, supply bar, tiles, explore (virtual grid, filters), ...
  app/                 pages: / explore cat activity mint my vault links terms privacy legal (+404, error)
scripts/               postbuild (CSP), serve (local nginx stand-in), shots (screenshot checks)
tools/, nginx/         CSP hash helper and the nginx site configuration
```

## Data seam (real API)

Components only call `dataSource()` (src/data/source.ts) through the hooks in `src/lib/queries.ts`.
`http.ts` implements the endpoints of `app/shared/api.ts` (`/stats.json`, `/cats.json`,
`/cat/{id}.json`, `/activity.json?before=`, `/traits.json`). Switch: build with
`NEXT_PUBLIC_DATA_SOURCE=api`. The fixtures are a separate chunk that is never loaded in api mode.

Proposed API additions found while building: `Listing.at` (listing time, for "recently listed";
the fixtures send it), and cat `type`/`traits` on mint activity items (the home feed currently
loads `cats.json` to draw thumbnails).

## packages/core seam

packages/core is imported untouched through the `@core` alias (tsconfig paths, `allowImportingTsExtensions`).
`src/core/runtime.tsx` holds the bridge: `PhraseProvider` keeps one `Session` per tab (the phrase is
never stored, only the seed in memory until "Forget"), the signing journal and the per-phrase watch
memory in localStorage (nothing secret), a Multicall3 reader over `/rpc`, and `send(tx)` which
simulates with `eth_call` before asking the wallet, then waits for the receipt.

Flows (src/components/flows): mint and BMAP claim (`prepareMint`, `prepareClaimBmap`,
`mintedIdFromLogs`), my cats (`matchKeyTags` on the indexer key tags + `confirmOwnership`, or
`fullScan`), journal backup/restore, and on the cat page buy/bid/withdraw bid (`prepareBuy`,
`prepareBid`, `prepareWithdrawBid`) and the holder's signed actions through `signAction`
(list/change price, take off sale, accept the offer, give with a receiving code). The user confirms
the action text before any signature; a phrase not created on the device must tick the warning.

### Remember on this device

`src/core/remember.ts`: after a phrase is open, the page offers to remember it. With WebAuthn PRF
(passkey, rpId = the site domain, userVerification required, residentKey preferred) the 32-byte
entropy is encrypted with AES-256-GCM under a key derived by HKDF-SHA256 from the PRF output of a fixed
per-site salt, and `{credentialId, iv, ct, tag}` is stored in localStorage
(`schrodingers:remember:v1`). Without PRF, it can be stored in clear only after an explicit checkbox.
The header shows Locked / Unlocked with Lock and Forget this device. Nothing leaves the browser.
Test: `node scripts/e2e-remember.mjs` (Chrome virtual authenticator, with and without PRF).

## Art seam

`catImage(cat)` in `src/lib/art.ts` renders with packages/art `toSvg` into a `data:image/svg+xml`
URI, memoized by id (the placeholder PNGs are only a fallback).

## Headers nginx must send

`nginx/site.conf` (rendered from `nginx/site.conf.template`) sets HSTS, nosniff, X-Frame-Options,
Referrer-Policy, Permissions-Policy, COOP, CORP and cache rules at server level, and includes
`/etc/nginx/pq/csp.conf`, which is `deploy/csp.conf` from the build:

```
Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'none';
  img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:;
  manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'
```

Next.js writes its RSC payload as inline scripts; `scripts/postbuild.mjs` moves each page's inline
scripts, in order, into one `/_next/static/inline/<hash>.js` file, so no hash or nonce is needed and
the policy is the same for every build. It fails the build if any inline script, `<style>`, style
attribute or inline handler remains. Routing: `try_files $uri $uri.html $uri/index.html =404`
(clean URLs), `error_page 404 /404.html`. HTML `no-cache`, `/_next/static/` immutable.
`/rpc`: add `0x16F5A35647D6F03D5D3da7b35409D65ba03aF3B2` (CryptoPunksData, punk images) and the
CryptoPunks market to the rpc filter's `ALLOW_TO`.
