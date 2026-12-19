import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../lib/store.mjs';

async function setup(t) {
  const parent = await mkdtemp(join(tmpdir(), 'canvas-storage-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'review');
  await mkdir(root);
  return { root, store: createStore(root), dir: join(root, '.html-canvas') };
}

test('ordinary files require no manifest, with numeric sorting and scoped discovery', async t => {
  const { root, store } = await setup(t);
  for (const dir of ['.trash', 'node_modules', 'dist', 'build', 'out', 'target', 'vendor', 'coverage', '__pycache__', 'mobile']) {
    await mkdir(join(root, dir));
    await writeFile(join(root, dir, 'B.html'), 'phone');
  }
  for (const name of ['10.HTM', '2.html', '.hidden.html', 'debug.txt']) await writeFile(join(root, name), name);
  const board = await store.refresh();
  assert.deepEqual(board.frames.map(f => f.id), ['2.html', '10.HTM', 'mobile/B.html']);
  assert.ok(!(await readdir(root)).includes('.html-canvas'));
  assert.equal((await store.read()).revision, board.revision);
  await writeFile(join(root, 'mobile/B.html'), 'other');
  assert.notEqual((await store.read()).revision, board.revision, 'same-length edit should be visible');
});

test('removing a prototype hides it from current feedback but preserves its review for restoration', async t => {
  const { store, dir, root } = await setup(t);
  const id = 'one.html';
  const { revision } = await store.import([{ name: id, html: 'A' }]);
  await store.update({ revision, changes: [{ id, status: 'reject', x: 1, y: -234 }] });
  await unlink(join(root, id));
  assert.equal((await store.refresh()).frames.length, 0);
  assert.ok(!(await readFile(join(dir, 'feedback.md'), 'utf8')).includes(id));
  await writeFile(join(root, id), 'A');
  const [frame] = (await createStore(root).refresh()).frames;
  assert.equal(frame.status, 'reject');
  assert.equal(frame.y, -234);
  assert.ok((await readFile(join(dir, 'feedback.md'), 'utf8')).includes(id));
});

test('reject a whole invalid patch and keep metadata and source intact', async t => {
  const { store, root } = await setup(t);
  const id = 'one.html';
  const { revision } = await store.import([{ name: id, html: 'one' }, { name: 'two.html', html: 'two' }]);
  for (const change of [{ x: 1 }, { status: 'maybe' }, { x: null, y: 5 }, { html: '<p>' },
    { notes: [{ text: 'n', x: 1.1, y: 0, id: 'a' }] }, { id: 'missing.html', status: 'adopt' }]) {
    await assert.rejects(store.update({ revision, changes: [{ id: 'two.html', status: 'adopt' }, { id, ...change }] }));
    assert.equal((await store.read()).revision, revision);
  }
  assert.equal(await readFile(join(root, id), 'utf8'), 'one');
  assert.deepEqual((await readdir(root)).sort(), ['one.html', 'two.html']);
});

test('a bad state file is never silently overwritten', async t => {
  const { store, dir } = await setup(t);
  const { revision } = await store.import([{ name: 'A.html', html: 'first' }]);
  await mkdir(dir);
  const path = join(dir, 'state.json');
  for (const invalid of ['{', '{"version":5,"frames":{}}', '{"version":1,"frames":{"A.html":{"notes":42}}}']) {
    await writeFile(path, invalid);
    await assert.rejects(store.update({ revision, changes: [{ id: 'A.html', status: 'adopt' }] }));
    assert.equal(await readFile(path, 'utf8'), invalid);
  }
});

test('bad names, duplicate batches and existing files never leave partial imports', async t => {
  const { root, store } = await setup(t);
  await writeFile(join(root, 'A.html'), 'original');
  for (const name of ['A.html','new.html','a/b.html','..\\b.html','.hidden.html','other.js']) {
    await assert.rejects(store.import([{ name: 'new.html', html: 'new' }, { name, html: 'other' }]));
    assert.deepEqual(await readdir(root), ['A.html']);
    assert.equal(await readFile(join(root, 'A.html'), 'utf8'), 'original');
  }
});

test('symlinked sources and state entries cannot redirect file access', {skip: process.platform === 'win32'}, async t => {
  const { root, store, dir } = await setup(t);
  const outside = join(root, '..', 'outside');
  await mkdir(outside);
  const target = join(outside, 'original.html');
  await writeFile(target, 'outside');
  await symlink(outside, join(root, 'linked'));
  await symlink(target, join(root, 'one.html'));
  assert.deepEqual((await store.read()).frames, []);
  await assert.rejects(store.import([{ name: 'one.html', html: 'replacement' }]));
  await symlink(outside, dir);
  await assert.rejects(store.refresh());
  await unlink(dir);
  await mkdir(dir);
  await symlink(target, join(dir, 'state.json'));
  await assert.rejects(store.refresh());
  await unlink(join(dir, 'state.json'));
  const { revision } = await store.import([{ name: 'T.html', html: 'T' }]);
  await symlink(target, join(dir, 'feedback.md'));
  await assert.rejects(store.update({ revision, changes: [{ id:'T.html', status:'reject' }] }));
  assert.equal(await readFile(target, 'utf8'), 'outside');
});

test('independent servers on one folder must not both replace the same review', async t => {
  const { root, store } = await setup(t);
  const id = 'same.html';
  const { revision } = await store.import([{ name: id, html: 'first' }]);
  const save = (writer, status) => writer.update({ revision, changes: [{ id, status }] });
  const results = await Promise.allSettled([save(store, 'adopt'), save(createStore(root), 'reject')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.find(r => r.status === 'rejected').reason.status, 409);
  assert.equal((await store.read()).revision, results.find(r => r.status === 'fulfilled').value.revision);
});

test('a folder-wide save lock blocks writers holding any revision before they replace state', async t => {
  const { root, store, dir } = await setup(t);
  const id = 'one.html';
  const { revision } = await store.import([{ name: id, html: 'A' }]);
  await mkdir(join(dir, '.saving'), { recursive: true });
  await assert.rejects(store.update({ revision, changes: [{ id, status: 'adopt' }] }), err => err.status === 409);
  assert.equal((await store.read()).revision, revision, 'no state was written while the lock is held');
  await writeFile(join(root, 'two.html'), 'B');
  const { revision: next } = await store.read();
  assert.notEqual(next, revision);
  await assert.rejects(store.update({ revision: next, changes: [{ id, status: 'reject' }] }), err => err.status === 409);
  assert.equal((await store.read()).frames.find(f => f.id === id).status, 'keep');
  await rm(join(dir, '.saving'), { recursive: true });
  await store.update({ revision: next, changes: [{ id, status: 'reject' }] });
  assert.equal((await store.read()).frames.find(f => f.id === id).status, 'reject');
});
