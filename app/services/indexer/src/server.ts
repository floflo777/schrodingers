// HTTP layer on node:http. Every response is a prebuilt buffer: documents are serialized and
// compressed (gzip and brotli) once per indexed block, so serving a request is a header write plus a
// buffer write. ETag / If-None-Match gives 304s; Cache-Control lets nginx and Cloudflare absorb load.
//
//   GET /api/stats.json                 2 s
//   GET /api/cats.json                  5 s (+ stale-while-revalidate)
//   GET /api/cat/{id}.json              5 s (+ stale-while-revalidate), 404 while not minted
//   GET /api/activity.json[?before=N][&kind=G]   2 s (first page), 10 s (older pages); G filters by kind
//   GET /api/traits.json                10 s
//   GET /api/punk-floor.json            30 s, outside the snapshots (src/floor.ts), 404 when the scan is off
//   GET /healthz                        sync status, no-store (for monitoring, not proxied by nginx)

import { createHash } from "node:crypto";
import http from "node:http";
import { promisify } from "node:util";
import zlib from "node:zlib";
import type { Snapshot } from "./snapshot.ts";
import { ACTIVITY_GROUPS, type ActivityGroup } from "../../../shared/api.ts";

export const CACHE = {
  stats: "public, max-age=2, stale-while-revalidate=10",
  cats: "public, max-age=5, stale-while-revalidate=30",
  cat: "public, max-age=5, stale-while-revalidate=30",
  catMissing: "public, max-age=5",
  activity: "public, max-age=2, stale-while-revalidate=10",
  activityOlder: "public, max-age=10, stale-while-revalidate=30",
  traits: "public, max-age=10, stale-while-revalidate=60",
  floor: "public, max-age=30, stale-while-revalidate=300",
  error: "public, max-age=60",
  none: "no-store",
} as const;

type Encoding = "identity" | "gzip" | "br";

/** one representation ready to send: header list and body */
interface Variant { headers: Array<[string, string]>; body: Buffer; etag: string }

/** a rendered document: identity and, when worth it, precompressed variants */
export interface Doc {
  status: number;
  tag: string;               // content hash shared by all variants (each variant appends its suffix)
  identity: Variant;
  gzip: Variant | null;
  br: Variant | null;
}

const MIN_COMPRESS = 256;                 // below this, compression saves nothing worth a variant
const gzipAsync = promisify(zlib.gzip);
const brotliAsync = promisify(zlib.brotliCompress);
const brotliParams = (size: number): zlib.BrotliOptions => ({
  params: {
    // quality 11 is too slow for the multi-megabyte cats.json rebuilt every block; 5 is a good trade
    [zlib.constants.BROTLI_PARAM_QUALITY]: size > 256 * 1024 ? 5 : size > 16 * 1024 ? 9 : 11,
    [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
    [zlib.constants.BROTLI_PARAM_SIZE_HINT]: size,
  },
});

function variant(body: Buffer, tag: string, encoding: Encoding, status: number, cacheControl: string, extra: Array<[string, string]>): Variant {
  const etag = encoding === "identity" ? `"${tag}"` : `"${tag}-${encoding === "gzip" ? "gz" : "br"}"`;
  const headers: Array<[string, string]> = [
    ["Content-Type", "application/json; charset=utf-8"],
    ["Content-Length", String(body.length)],
    ["Cache-Control", cacheControl],
    ["ETag", etag],
    ["Vary", "Accept-Encoding"],
    ...extra,
  ];
  if (encoding !== "identity") headers.push(["Content-Encoding", encoding]);
  return { headers, body, etag };
}

function tagOf(body: Buffer): string {
  return createHash("sha1").update(body).digest("base64url").slice(0, 22);
}

/** renders a document; `sync` compresses inline (small lazy documents), otherwise on the libuv pool */
export async function renderDoc(value: unknown, cacheControl: string, status = 200, extra: Array<[string, string]> = []): Promise<Doc> {
  const body = Buffer.from(JSON.stringify(value));
  const tag = tagOf(body);
  const doc: Doc = { status, tag, identity: variant(body, tag, "identity", status, cacheControl, extra), gzip: null, br: null };
  if (body.length >= MIN_COMPRESS) {
    const [gz, br] = await Promise.all([gzipAsync(body, { level: 6 }), brotliAsync(body, brotliParams(body.length))]);
    doc.gzip = variant(gz, tag, "gzip", status, cacheControl, extra);
    doc.br = variant(br, tag, "br", status, cacheControl, extra);
  }
  return doc;
}

export function renderDocSync(value: unknown, cacheControl: string, status = 200, extra: Array<[string, string]> = []): Doc {
  const body = Buffer.from(JSON.stringify(value));
  const tag = tagOf(body);
  const doc: Doc = { status, tag, identity: variant(body, tag, "identity", status, cacheControl, extra), gzip: null, br: null };
  if (body.length >= MIN_COMPRESS) {
    doc.gzip = variant(zlib.gzipSync(body, { level: 6 }), tag, "gzip", status, cacheControl, extra);
    const params = brotliParams(body.length);
    params.params![zlib.constants.BROTLI_PARAM_QUALITY] = 6; // inline: keep the first request fast
    doc.br = variant(zlib.brotliCompressSync(body, params), tag, "br", status, cacheControl, extra);
  }
  return doc;
}

/** bounded memo, oldest entry evicted first (Map keeps insertion order) */
class Memo<K, V> {
  private readonly map = new Map<K, V>();
  private readonly max: number;
  constructor(max: number) { this.max = max; }
  get(k: K, make: () => V): V {
    let v = this.map.get(k);
    if (v === undefined) {
      v = make();
      if (this.map.size >= this.max) this.map.delete(this.map.keys().next().value as K);
      this.map.set(k, v);
    }
    return v;
  }
}

/** everything served for one indexed block */
export class Published {
  readonly snapshot: Snapshot;
  readonly stats: Doc;
  readonly cats: Doc;
  readonly traits: Doc;
  readonly activity: Doc;
  private readonly details = new Memo<number, Doc>(12000);
  private readonly pages = new Memo<string, Doc>(512);

  private constructor(snapshot: Snapshot, docs: { stats: Doc; cats: Doc; traits: Doc; activity: Doc }) {
    this.snapshot = snapshot;
    this.stats = docs.stats;
    this.cats = docs.cats;
    this.traits = docs.traits;
    this.activity = docs.activity;
  }

  static async build(s: Snapshot): Promise<Published> {
    const [stats, cats, traits, activity] = await Promise.all([
      renderDoc(s.stats, CACHE.stats),
      renderDoc(s.catsDoc(), CACHE.cats),
      renderDoc(s.traitsDoc(), CACHE.traits),
      renderDoc(s.activityDoc(), CACHE.activity),
    ]);
    return new Published(s, { stats, cats, traits, activity });
  }

  cat(id: number): Doc {
    return this.details.get(id, () => {
      const d = this.snapshot.catDetail(id);
      return d ? renderDocSync(d, CACHE.cat) : renderDocSync({ error: "not minted", id, block: this.snapshot.block }, CACHE.catMissing, 404);
    });
  }

  activityPage(before: number | undefined, kind: ActivityGroup | undefined): Doc {
    return this.pages.get(`${kind ?? "all"}:${before ?? "top"}`, () => renderDocSync(
      this.snapshot.activityDoc(before, kind ? ACTIVITY_GROUPS[kind] : undefined),
      before === undefined ? CACHE.activity : CACHE.activityOlder,
    ));
  }
}

export interface Health { synced: boolean; block: number | null; head: number | null; lastError: string | null }

const ERR_404 = renderDocSync({ error: "not found" }, CACHE.error, 404);
const ERR_400 = renderDocSync({ error: "bad request" }, CACHE.error, 400);
const ERR_405 = renderDocSync({ error: "method not allowed" }, CACHE.error, 405, [["Allow", "GET, HEAD"]]);
const ERR_503 = renderDocSync({ error: "indexer is syncing" }, CACHE.none, 503, [["Retry-After", "5"]]);

const CAT_PATH = /^\/api\/cat\/(0|[1-9]\d{0,5})\.json$/;
const BEFORE = /(?:^|&)before=(\d{1,12})(?:&|$)/;
const KIND = /(?:^|&)kind=(mint|list|sale|bid|punk)(?:&|$)/;

function pickEncoding(doc: Doc, accept: string | undefined): Variant {
  if (accept && doc.gzip) {
    // q-values are not parsed: browsers, curl and nginx never send "br;q=0"
    if (doc.br && accept.includes("br")) return doc.br;
    if (accept.includes("gzip")) return doc.gzip;
  }
  return doc.identity;
}

/** true if any entity tag in If-None-Match names this document (any encoding, weak or strong) */
function notModified(doc: Doc, inm: string | undefined): boolean {
  if (!inm) return false;
  if (inm.trim() === "*") return true;
  return inm.includes(doc.tag);
}

export interface ApiServer {
  server: http.Server;
  publish(p: Published): void;
  current(): Published | null;
}

export function createApiServer(health: () => Health, punkFloor?: () => Doc): ApiServer {
  let current: Published | null = null;

  function send(req: http.IncomingMessage, res: http.ServerResponse, doc: Doc): void {
    const v = pickEncoding(doc, req.headers["accept-encoding"]);
    if (doc.status === 200 && notModified(doc, req.headers["if-none-match"])) {
      res.writeHead(304, [["Cache-Control", v.headers[2]![1]], ["ETag", v.etag], ["Vary", "Accept-Encoding"]]);
      res.end();
      return;
    }
    res.writeHead(doc.status, v.headers);
    res.end(req.method === "HEAD" ? undefined : v.body);
  }

  function route(req: http.IncomingMessage): Doc {
    if (req.method !== "GET" && req.method !== "HEAD") return ERR_405;
    const url = req.url ?? "/";
    const q = url.indexOf("?");
    const path = q < 0 ? url : url.slice(0, q);
    const query = q < 0 ? "" : url.slice(q + 1);
    if (!path.startsWith("/api/")) return ERR_404;
    if (path === "/api/punk-floor.json") return punkFloor ? punkFloor() : ERR_404;   // not tied to the index
    const p = current;
    if (!p) return ERR_503;
    switch (path) {
      case "/api/stats.json": return p.stats;
      case "/api/cats.json": return p.cats;
      case "/api/traits.json": return p.traits;
      case "/api/activity.json": {
        if (!query) return p.activity;
        const b = BEFORE.exec(query), k = KIND.exec(query);
        if ((query.includes("before") && !b) || (query.includes("kind") && !k)) return ERR_400;
        if (!b && !k) return p.activity;
        return p.activityPage(b ? Number(b[1]) : undefined, k ? (k[1] as ActivityGroup) : undefined);
      }
    }
    const m = CAT_PATH.exec(path);
    if (m) {
      const id = Number(m[1]);
      // ids past MAX_SUPPLY can never exist: answer from a constant, not from the per-snapshot memo
      return id < p.snapshot.stats.maxSupply ? p.cat(id) : ERR_404;
    }
    return ERR_404;
  }

  const server = http.createServer((req, res) => {
    if (req.url === "/healthz") {
      const h = health();
      res.writeHead(h.synced ? 200 : 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(h));
      return;
    }
    let doc: Doc;
    try {
      doc = route(req);
    } catch (e) {
      console.error("request failed", req.url, e);
      res.writeHead(500, { "Cache-Control": "no-store" });
      res.end();
      return;
    }
    send(req, res, doc);
  });
  server.keepAliveTimeout = 65_000;   // longer than nginx's upstream keepalive_timeout (60 s)
  server.headersTimeout = 10_000;
  server.requestTimeout = 10_000;

  return {
    server,
    publish(p: Published) { current = p; },
    current: () => current,
  };
}
