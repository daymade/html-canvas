import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeDemo } from '../examples/sidebar/index.mjs';
import { parseFrame } from '../lib/frame.mjs';

test('the demo produces an ordinary editable board and refuses to replace existing files', async t => {
  const root = await mkdtemp(join(tmpdir(), 'canvas-demo-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeDemo(root);
  const files = (await readdir(root, { recursive: true })).filter(id => id.endsWith('.html'));
  const { frames } = JSON.parse(await readFile(join(root, '.html-canvas/state.json'), 'utf8'));
  assert.equal(files.length, 13);
  const groups = new Map();
  for (const path of files) {
    const id = path.replaceAll('\\', '/');
    const frame = parseFrame(id, await readFile(join(root, id), 'utf8'));
    assert.equal(frame.parent, id === 'base.html' ? null : 'base.html');
    assert.ok(frame.description && frame.title);
    groups.set(frame.group, (groups.get(frame.group) || 0) + 1);
    delete frames[frame.id];
  }
  assert.deepEqual(Object.keys(frames), []);
  assert.deepEqual([...groups.values()].sort(), [1, 4, 4, 4]);
  await assert.rejects(writeDemo(root), { code: 'EEXIST' });
});
