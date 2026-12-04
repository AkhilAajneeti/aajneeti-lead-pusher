/**
 * Local dev server - run: npm start   (or: node dev.mjs)
 *
 * Serves the pages and runs the Pages Functions in functions/api/, so the
 * whole tool works at http://127.0.0.1:8788 exactly as it does on Cloudflare.
 *
 * Why this exists rather than `wrangler pages dev`:
 *
 *   Wrangler runs the Workers runtime locally by spawning workerd.exe, a
 *   113 MB unsigned binary it downloads into the npm cache. Windows Smart App
 *   Control, in enforcement mode on this machine, refuses to execute it -
 *   Code Integrity event 3077, "did not meet the Enterprise signing level
 *   requirements". Wrangler reports that only as "spawn UNKNOWN". Every
 *   wrangler update re-downloads workerd, so the block can come back at any
 *   time, and turning Smart App Control off is irreversible without
 *   reinstalling Windows.
 *
 *   Nothing in functions/api/ needs the real Workers runtime: both handlers
 *   use Request, Response and fetch, which Node has had since 18. So this
 *   imports those exact files and calls them. There is no second copy of the
 *   proxy logic to drift out of step - change functions/api/lead.js and this
 *   picks the change up on the next request.
 *
 * What this is NOT: it is a development convenience, not a Workers emulator.
 * It has no KV, no D1, no cron, no edge cache. Deployment is unaffected -
 * `npm run deploy` still uses wrangler, which does not need workerd to upload.
 *
 * Env vars are read from the real environment, so the access key can be tried
 * locally:   ACCESS_KEY=secret npm start
 */

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8788;
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/* Never served, whatever the URL asks for: the git history, the wrangler
   state, dependencies, and anything beginning with a dot. */
const BLOCKED = new Set(['node_modules', '.git', '.wrangler', 'functions']);

/* Headers that belong to a single hop and must not be copied onto the
   Request object handed to a function. */
const HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'upgrade',
  'proxy-authorization', 'proxy-authenticate', 'te', 'trailer',
]);

function toRequest(req) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (HOP.has(k.toLowerCase()) || k.startsWith(':')) continue;
    for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one);
  }
  return { headers };
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks);
}

/* /api/lead -> functions/api/lead.js, so a new function file is picked up
   without touching this server. */
async function loadFunction(name) {
  if (!/^[a-z0-9-]+$/i.test(name)) return null;
  const file = path.join(ROOT, 'functions', 'api', name + '.js');
  try {
    await fs.access(file);
  } catch {
    return null;
  }
  /* Cache-busted so editing a function does not need a restart. Node keeps
     every version in memory; for a dev server with two small modules that is
     not worth solving. */
  const stat = await fs.stat(file);
  return import(pathToFileURL(file).href + '?v=' + stat.mtimeMs);
}

async function handleApi(req, res, name) {
  const mod = await loadFunction(name);
  if (!mod) return false;

  const handler = mod['onRequest' + req.method[0] + req.method.slice(1).toLowerCase()]
    || mod.onRequest;
  if (!handler) {
    send(res, 405, { 'Content-Type': 'application/json' },
      JSON.stringify({ ok: false, error: 'Method not allowed: ' + req.method }));
    return true;
  }

  const { headers } = toRequest(req);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const request = new Request(new URL(req.url, 'http://' + (req.headers.host || HOST)), {
    method: req.method,
    headers,
    body: hasBody ? await readBody(req) : undefined,
  });

  let out;
  try {
    out = await handler({
      request,
      env: process.env,
      params: {},
      data: {},
      waitUntil: (p) => p,
      next: async () => new Response('Not found', { status: 404 }),
    });
  } catch (e) {
    console.error('  ! ' + name + ' threw:', e);
    send(res, 500, { 'Content-Type': 'application/json' },
      JSON.stringify({ ok: false, error: 'Function threw: ' + e.message }));
    return true;
  }

  if (!(out instanceof Response)) {
    send(res, 500, { 'Content-Type': 'application/json' },
      JSON.stringify({ ok: false, error: 'Function did not return a Response.' }));
    return true;
  }

  const buf = Buffer.from(await out.arrayBuffer());
  const h = {};
  out.headers.forEach((v, k) => { h[k] = v; });
  send(res, out.status, h, buf);
  return true;
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname).replace(/^\/+/, '');
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';

  /* Resolve first, then check the result is still inside the project: this
     catches ..%2f and every other traversal spelling in one test. */
  const file = path.resolve(ROOT, rel);
  if (file !== ROOT && !file.startsWith(ROOT + path.sep)) {
    send(res, 403, { 'Content-Type': 'text/plain' }, 'Forbidden');
    return;
  }
  const parts = path.relative(ROOT, file).split(path.sep);
  if (parts.some((p) => p.startsWith('.') || BLOCKED.has(p))) {
    send(res, 404, { 'Content-Type': 'text/plain' }, 'Not found');
    return;
  }

  /* Cloudflare Pages serves /aajneeti from aajneeti.html, and Chrome will
     autocomplete to the extensionless form, so match that here or the dev
     server 404s on a URL that works in production. Tried in order: the exact
     file, then name.html, then name/index.html. */
  const candidates = [file];
  if (!path.extname(file)) {
    candidates.push(file + '.html', path.join(file, 'index.html'));
  }

  let body;
  let found = null;
  for (const c of candidates) {
    try {
      const st = await fs.stat(c);
      if (st.isFile()) { found = c; break; }
    } catch { /* try the next shape */ }
  }

  try {
    if (!found) throw new Error('not found');
    body = await fs.readFile(found);
  } catch {
    send(res, 404, { 'Content-Type': 'text/html; charset=utf-8' },
      '<h1>404</h1><p>No such file: ' + rel.replace(/[<&]/g, '') + '</p>'
      + '<p><a href="/">index.html</a> &middot; <a href="/aajneeti.html">aajneeti.html</a></p>');
    return;
  }

  send(res, 200, {
    'Content-Type': MIME[path.extname(found).toLowerCase()] || 'application/octet-stream',
    /* Always fresh: a cached app.js during a debugging session wastes more
       time than it saves. */
    'Cache-Control': 'no-store',
  }, req.method === 'HEAD' ? '' : body);
}

const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://' + (req.headers.host || HOST)).pathname;
  const t = Date.now();

  try {
    const api = pathname.match(/^\/api\/([^/]+)\/?$/);
    if (!api || !(await handleApi(req, res, api[1]))) {
      await serveStatic(req, res, pathname);
    }
  } catch (e) {
    console.error('  ! ' + pathname, e);
    if (!res.headersSent) send(res, 500, { 'Content-Type': 'text/plain' }, 'Server error');
  }

  console.log('  ' + String(res.statusCode) + '  ' + req.method.padEnd(4) + ' '
    + pathname + '  ' + (Date.now() - t) + 'ms');
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.error('\n  Port ' + PORT + ' is already in use.'
      + '\n  Something else is serving it - close that, or run: PORT=8789 npm start\n');
    process.exit(1);
  }
  throw e;
});

server.listen(PORT, HOST, () => {
  console.log('\n  Lead Uploader - local dev server');
  console.log('  ────────────────────────────────');
  console.log('  MultiClient   http://' + HOST + ':' + PORT + '/');
  console.log('  Aajneeti      http://' + HOST + ':' + PORT + '/aajneeti.html');
  console.log('  Access key    ' + (process.env.ACCESS_KEY ? 'set' : 'not set (proxy is open)'));
  console.log('\n  Ctrl+C to stop.\n');
});
