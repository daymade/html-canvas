import { test } from 'node:test';
import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startServer } from '../lib/server.mjs';
import { isPortable } from '../lib/frame.mjs';

const cli = fileURLToPath(new URL('../bin/html-canvas.mjs', import.meta.url));
const run = (...args) => promisify(execFile)(process.execPath, [cli, ...args]);

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), 'review-board-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const server = await startServer({ root, port: 0 });
  t.after(() => server.close());
  const api = (path, data) => fetch(new URL('/api/' + path, server.url), data && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const board = async () => (await api('board')).json();
  return { root, api, board };
}

async function eventually(check, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!await check()) {
    if (Date.now() >= end) assert.fail('Expected file update was never reflected in board');
    await new Promise(resolve => setTimeout(resolve, 60));
  }
}

test('write HTML, review a version, read feedback, then add a child without losing the original', async t => {
  const { root, api, board } = await setup(t);
  const original = '<html><title>初稿</title><button>下单</button></html>';
  const id = 'cart.html';
  await writeFile(join(root, id), original);
  await eventually(async () => (await board()).frames.length === 1);
  const { revision } = await board();
  const note = { id: 'pin-1', x: 0.23, y: 0.71, text: '保留价格，简化按钮。' };
  const result = await api('update', { revision, changes: [{ id, status: 'adopt', notes: [note] }] });
  assert.equal(result.status, 200);
  const { stdout } = await run('feedback', root);
  assert.ok(stdout.includes(note.text) && stdout.includes(id));
  const parent = await readFile(join(root, id), 'utf8');
  assert.equal(parent, original);

  const group = join(root, '02-下一轮');
  await mkdir(group);
  const draft = join(group, 'B.pending');
  await writeFile(draft, '<meta name="canvas-parent" content="cart.html"><button>购买</button>');
  await rename(draft, join(group, 'B.html'));
  await eventually(async () => (await board()).frames.length === 2);
  const frames = (await board()).frames;
  assert.equal(frames.find(f => f.id !== id).parent, id);
  assert.deepEqual(frames.find(f => f.id === id).notes, [note]);

  const snapshot = join(root, 'review.html');
  await run('export', root, '--out', snapshot);
  const page = await readFile(snapshot, 'utf8');
  assert.ok(isPortable(page));
  assert.ok(page.includes(note.text));
  assert.equal((await run('feedback', snapshot)).stdout, (await run('feedback', root)).stdout);
  assert.equal((await board()).frames.length, 2, 'an export must not become its own frame');
  await assert.rejects(run('export', root, '--out', join(root, id)));
  assert.equal(await readFile(join(root, id), 'utf8'), original);
});

test('two simultaneous reviewers cannot silently overwrite a decision', async t => {
  const { root, api, board } = await setup(t);
  const id = '决策.html';
  const response = await api('import', { files: [{ name: id, html: '<p>初稿</p>' }] });
  assert.ok(response.ok);
  const { revision } = await response.json();
  const statuses = ['adopt', 'reject'];
  const writes = await Promise.all(statuses.map(status => api('update', { revision, changes: [{ id, status }] })));
  assert.deepEqual(writes.map(r => r.status).sort(), [200, 409]);
  const [saved] = (await board()).frames;
  assert.equal(saved.status, statuses[writes.findIndex(r => r.ok)]);
  assert.ok((await readdir(join(root, '.html-canvas'))).includes('feedback.md'));
  const duplicate = await api('import', { files: [{ name: id, html: '<p>新稿</p>' }] });
  assert.ok(!duplicate.ok);
  assert.equal(await readFile(join(root, id), 'utf8'), '<p>初稿</p>');
});
