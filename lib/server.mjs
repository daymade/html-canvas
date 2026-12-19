import { createServer } from 'node:http';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { once } from 'node:events';
import { createStore, maxImport, maxState } from './store.mjs';
import { buildPortable } from './portable.mjs';
import { problem } from './review.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']],
]);

function send(res, code, content, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' });
  res.end(type === 'application/json' ? JSON.stringify(content) : content);
}

async function readJSON(req, limit) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw problem(415, 'Expected application/json');
  }
  const chunks = [];
  let bytes = 0;
  if (Number(req.headers['content-length']) > limit) throw problem(413, 'Request too large');
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > limit) { req.resume(); throw problem(413, 'Request too large'); }
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw problem(400, 'Invalid JSON'); }
}

export async function startServer({ root, port = 0 }) {
  await mkdir(root, { recursive: true });
  const store = createStore(await realpath(root));
  const clients = new Set();
  let revision = (await store.refresh()).revision;
  let url;

  function announce(board) {
    if (revision !== board.revision) {
      revision = board.revision;
      for (const client of clients) client.write('data: ' + revision + '\n\n');
    }
    return board;
  }

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    const { method, headers } = req;
    const route = req.url.split('?')[0];
    if ('http://' + headers.host !== url ||
        (headers.origin !== undefined && headers.origin !== url) ||
        (headers['sec-fetch-site'] === 'cross-site' && (route !== '/' || method !== 'GET'))) throw problem(403, 'Local access only');
    if (method === 'GET' || method === 'HEAD') {
      if (assets.has(route)) {
        const [file, type] = assets.get(route);
        return send(res, 200, await readFile(new URL('../web/' + file, import.meta.url)), type);
      }
      if (route === '/favicon.ico') return res.writeHead(204).end();
      if (route === '/api/board') {
        const board = announce(await store.refresh());
        const tag = '"' + board.revision + '"';
        res.setHeader('ETag', tag);
        if (headers['if-none-match'] === tag) return res.writeHead(304).end();
        return send(res, 200, board);
      }
      if (route === '/api/events' && method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' });
        res.write('data: ' + revision + '\n\n');
        clients.add(res);
        res.on('close', () => clients.delete(res));
        return;
      }
      if (route === '/api/export') {
        const snapshot = await buildPortable(await store.read());
        res.setHeader('Content-Disposition', 'attachment; filename="review.html"');
        return send(res, 200, snapshot, 'text/html');
      }
    } else if (method === 'POST') {
      if (route === '/api/update') {
        return send(res, 200, announce(await store.update(await readJSON(req, maxState))));
      }
      if (route === '/api/import') {
        const payload = await readJSON(req, maxImport);
        return send(res, 200, announce(await store.import(payload?.files)));
      }
    } else throw problem(405, 'Unsupported method');
    throw problem(404, 'Not found');
  }

  const server = createServer((req, res) => handle(req, res).catch(err => {
    if (res.headersSent) return res.destroy();
    if (!err.status) console.error('HTML Canvas:', err.message);
    send(res, err.status ?? 500, { error: err.status ? err.message : '无法读写画布目录' });
  }));
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  url = 'http://127.0.0.1:' + server.address().port;

  // Directory scans also see atomic editor saves and renames on every platform.
  // Avoid overlapping scans and avoid rereading unchanged HTML.
  let busy = false, lastError = '';
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      announce(await store.refresh());
      lastError = '';
    } catch (err) {
      if (lastError !== err.message) console.error('HTML Canvas:', err.message);
      lastError = err.message;
    } finally { busy = false; }
  }, 850);
  async function close() {
    clearInterval(timer);
    for (const client of clients) client.end();
    await new Promise(resolve => server.close(resolve));
  }
  return { url, close };
}
