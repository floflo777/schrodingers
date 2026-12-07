// Local stand-in for nginx: serves out/ with the production CSP and headers, maps /explore to
// explore.html like `try_files $uri $uri.html`, and proxies /rpc to a node (RPC_UPSTREAM) and
// /api to the indexer (API_UPSTREAM) when set.
//   node scripts/serve.mjs [port]      RPC_UPSTREAM=http://127.0.0.1:8545
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = process.env.OUT_DIR || join(root, "out");
const port = Number(process.argv[2] || 8791);
const RPC = process.env.RPC_UPSTREAM || "http://127.0.0.1:8545";
const API = process.env.API_UPSTREAM || "";

const headers = {};
for (const m of readFileSync(join(root, "deploy", "csp.conf"), "utf8").matchAll(/add_header ([\w-]+) "([^"]*)"/g)) headers[m[1]] = m[2];
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2" };

async function proxy(req, res, upstream, path) {
  const body = await new Promise((r) => { const c = []; req.on("data", (d) => c.push(d)); req.on("end", () => r(Buffer.concat(c))); });
  try {
    const u = await fetch(upstream + path, { method: req.method, headers: { "content-type": req.headers["content-type"] || "application/json" }, body: req.method === "GET" ? undefined : body });
    res.writeHead(u.status, { "content-type": u.headers.get("content-type") || "application/json" });
    res.end(Buffer.from(await u.arrayBuffer()));
  } catch (e) { res.writeHead(502); res.end(String(e)); }
}

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/rpc") return proxy(req, res, RPC, "");
  if (url.pathname.startsWith("/api/") && API) return proxy(req, res, API, url.pathname.slice(4) + url.search);
  let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  const candidates = [join(out, p), join(out, p + ".html"), join(out, p, "index.html")];
  const file = candidates.find((f) => f.startsWith(out) && existsSync(f) && statSync(f).isFile());
  if (!file) { res.writeHead(404, { "content-type": "text/html", ...headers }); return res.end(existsSync(join(out, "404.html")) ? readFileSync(join(out, "404.html")) : "not found"); }
  const immutable = file.includes(`${join(out, "_next", "static")}`);
  res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache", ...headers });
  res.end(readFileSync(file));
}).listen(port, () => console.log(`serving out/ on http://127.0.0.1:${port}`));
