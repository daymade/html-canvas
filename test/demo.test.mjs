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
  assert.equal(files.length, 14);
  const groups = new Map();
  for (const path of files) {
    const id = path.replaceAll('\\', '/');
    const html = await readFile(join(root, id), 'utf8');
    const frame = parseFrame(id, html);
    if (id === 'final.html') {
      assert.deepEqual(frame.parents, ['01-搜索手记/B.html', '02-列表与图标/B.html', '03-整体侧边栏/D.html']);
      assert.equal(frame.parent, '01-搜索手记/B.html');
      assert.equal(frames[id].status, 'adopt');
      assert.equal(frames[id].x, undefined);
      assert.equal(frames[id].y, undefined);
      assert.equal((html.match(/data:image\/webp;base64,/g) || []).length, 4);
      assert.doesNotMatch(html, /photos\/|ridge\.svg/);
    } else {
      assert.equal(frame.parent, id === 'base.html' ? null : 'base.html');
    }
    if (id === 'final.html' || id === '03-整体侧边栏/D.html') {
      assert.match(html, /data:image\/svg\+xml;base64,/);
    }
    assert.ok(frame.description && frame.title);
    groups.set(frame.group, (groups.get(frame.group) || 0) + 1);
    delete frames[frame.id];
  }
  assert.deepEqual(Object.keys(frames), []);
  assert.deepEqual([...groups.values()].sort(), [2, 4, 4, 4]);
  await assert.rejects(writeDemo(root), { code: 'EEXIST' });
});
