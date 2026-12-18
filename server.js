// Render / Node host for Quantum Leads AI.
// Runs the same src/worker.js, with a small D1-compatible layer on top of SQLite.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import worker from './src/worker.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const pub = path.join(root, 'public');
const dataDir = process.env.DATA_DIR || path.join(root, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const sqlite = new DatabaseSync(path.join(dataDir, 'leads.db'));

const clean = v => (v === undefined ? null : v);
class Stmt {
  constructor(sql, params = []) { this.sql = sql; this.params = params; }
  bind(...p) { return new Stmt(this.sql, p.map(clean)); }
  async all() { return { results: sqlite.prepare(this.sql).all(...this.params) }; }
  async first() { return sqlite.prepare(this.sql).get(...this.params) ?? null; }
  async run() { const r = sqlite.prepare(this.sql).run(...this.params); return { success: true, meta: { changes: Number(r.changes) } }; }
}
const DB = {
  prepare: sql => new Stmt(sql),
  async batch(stmts) {
    const out = [];
    sqlite.exec('BEGIN');
    try { for (const s of stmts) out.push(await s.run()); sqlite.exec('COMMIT'); }
    catch (e) { sqlite.exec('ROLLBACK'); throw e; }
    return out;
  },
};

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.ico': 'image/x-icon',
};
const ASSETS = {
  async fetch(req) {
    let p = decodeURIComponent(new URL(req.url).pathname);
    let file = path.normalize(path.join(pub, p));
    if (!file.startsWith(pub)) return new Response('Forbidden', { status: 403 });
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(pub, 'index.html');
    return new Response(fs.readFileSync(file), { headers: { 'content-type': types[path.extname(file)] || 'application/octet-stream' } });
  },
};

const env = { DB, ASSETS, APP_KEY: process.env.APP_KEY || undefined };

http.createServer(async (nreq, nres) => {
  try {
    const chunks = [];
    for await (const c of nreq) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const url = `http://${nreq.headers.host || 'localhost'}${nreq.url}`;
    const req = new Request(url, { method: nreq.method, headers: nreq.headers, body: ['GET', 'HEAD'].includes(nreq.method) ? undefined : body });
    const res = await worker.fetch(req, env);
    nres.writeHead(res.status, Object.fromEntries(res.headers));
    nres.end(Buffer.from(await res.arrayBuffer()));
  } catch (e) {
    console.error(e);
    nres.writeHead(500, { 'content-type': 'application/json' });
    nres.end(JSON.stringify({ error: 'Server error.' }));
  }
}).listen(process.env.PORT || 3000, () => console.log('Quantum Leads AI listening on', process.env.PORT || 3000));
