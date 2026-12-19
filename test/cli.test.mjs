import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readPortable } from '../lib/portable.mjs';

const bin = fileURLToPath(new URL('../bin/html-canvas.mjs', import.meta.url));
const run = (...args) => promisify(execFile)(process.execPath, [bin, ...args]);

async function workspace(t) {
  const dir = await mkdtemp(join(tmpdir(), 'canvas-cli-'));
  const processes = [];
  t.after(async () => {
    try {
      for (const { child } of processes) child.kill('SIGTERM');
      for (const { exit } of processes) {
        const [code] = await exit;
        if (process.platform !== 'win32') assert.equal(code, 0);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  async function launch(...args) {
    const child = spawn(process.execPath, [bin, ...args, '--port', '0', '--no-open'], {
      cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir },
    });
    const exit = once(child, 'exit');
    processes.push({ child, exit });
    let output = '';
    child.stderr.on('data', chunk => { output += chunk; });
    for await (const chunk of child.stdout) {
      output += chunk;
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) return url;
    }
    assert.fail('CLI exited without a local URL. ' + output);
  }
  return { dir, launch };
}

test('CLI prints usage, its package version and actionable argument errors', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal((await run('--version')).stdout.trim(), pkg.version);
  const { stdout } = await run('--help');
  assert.match(stdout, /--demo/);
  assert.match(stdout, /feedback/);
  await assert.rejects(run('--port', '65536'), /65535/);
  await assert.rejects(run('export', 'prototypes'), /--out/);
});

test('the demo can start outside the checkout and an empty export only contains a blank board', async t => {
  const { dir, launch } = await workspace(t);
  const url = await launch('--demo');
  const board = await (await fetch(url + '/api/board')).json();
  assert.equal(board.frames.length, 14);
  assert.equal(board.frames.filter(frame => frame.status === 'adopt').length, 4);
  const output = join(dir, 'blank.html');
  await run('export', '--blank', '--out', output);
  const blank = readPortable(await readFile(output, 'utf8'));
  assert.deepEqual(blank.frames, []);
  await assert.rejects(run('export', '--blank', dir, '--out', join(dir, 'another.html')));
  await assert.rejects(run('export', '--blank', '--out', output));
});

test('two running CLI processes cannot both save a change from the same revision', async t => {
  const { dir, launch } = await workspace(t);
  const root = join(dir, '评审 board');
  await mkdir(root);
  await writeFile(join(root, 'A.html'), '<title>Original</title>');
  const urls = [await launch(root), await launch(root)];
  const get = async url => (await fetch(url + '/api/board')).json();
  for (let round = 0; round < 3; round++) {
    const [a, b] = await Promise.all(urls.map(get));
    assert.equal(a.revision, b.revision);
    const writes = await Promise.all(urls.map(async (url, i) => {
      const notes = [{ id: 'pick', x: 0.2, y: 0.6, text: 'round-' + round + '-' + i }];
      const res = await fetch(url + '/api/update', {
        method: 'POST', headers: { Origin: url, 'Content-Type': 'application/json' },
        body: JSON.stringify({ revision: a.revision, changes: [{ id: 'A.html', notes }] }),
      });
      await res.text();
      return res.status;
    }));
    assert.deepEqual(writes.slice().sort(), [200, 409]);
    const saved = (await get(urls[0])).frames[0];
    assert.equal(saved.notes[0].text, 'round-' + round + '-' + writes.indexOf(200));
  }
});
