import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { startServer } from '../lib/server.mjs';

async function open(t) {
  const root = await mkdtemp(join(tmpdir(), 'canvas-http-'));
  const { url, close } = await startServer({ root, port: 0 });
  t.after(async () => {
    await close();
    await rm(root, { recursive: true, force: true });
  });
  return { root, url };
}

test('only same-origin JSON can change a board, and source paths are never web routes', async t => {
  const { root, url } = await open(t);
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+/);
  const body = JSON.stringify({ files: [{ name: 'A.html', html: 'hello' }] });
  for (const headers of [
    { 'content-type': 'text/plain' },
    { 'content-type': 'application/json', origin: 'null' },
    { 'content-type': 'application/json', origin: 'https://example.org' },
    { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
  ]) {
    const res = await fetch(url + '/api/import', { method: 'POST', body, headers });
    assert.ok([403, 415].includes(res.status));
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
  assert.deepEqual(await readdir(root), []);
  const hostStatus = await new Promise((resolve, reject) => {
    request(url + '/api/board', { headers: { Host: 'example.org' } }, res => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject).end();
  });
  assert.equal(hostStatus, 403);
  const sent = await fetch(url + '/api/import', {
    method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8', origin: url }, body,
  });
  assert.ok(sent.ok);
  for (const path of ['/A.html', '/.html-canvas/state.json', '/package.json']) {
    assert.equal((await fetch(url + path)).status, 404);
  }
});

test('a live connection sees creation, same-size replacement, and removal inside a new subfolder', async t => {
  const { root, url } = await open(t);
  const response = await fetch(url + '/api/events', {signal: AbortSignal.timeout(10000)});
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  async function next() {
    while (!buffer.includes('\n\n')) {
      const { done, value } = await reader.read();
      assert.equal(done, false);
      buffer += value;
    }
    const end = buffer.indexOf('\n\n');
    const message = buffer.slice(0, end);
    buffer = buffer.slice(end + 2);
    return message.replace(/^data: */, '');
  }
  try {
    const first = await next();
    const group = join(root, '01-支付');
    await mkdir(group);
    const file = join(group, 'A.html');
    await writeFile(file, '<p>A');
    const created = await next();
    assert.notEqual(first, created);
    const board = await fetch(url + '/api/board');
    assert.equal((await board.json()).revision, created);
    const etag = board.headers.get('etag');
    const cached = await fetch(url + '/api/board', { headers: { 'if-none-match': etag } });
    assert.equal(cached.status, 304);
    await writeFile(join(group, 'draft.tmp'), '<p>B');
    await rename(join(group, 'draft.tmp'), file);
    const changed = await next();
    assert.notEqual(changed, created);
    await rm(file);
    assert.equal(await next(), first);
  } finally { await reader.cancel(); }
});
