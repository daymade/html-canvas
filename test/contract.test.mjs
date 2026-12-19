import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrame, isPortable, marker } from '../lib/frame.mjs';

test('plain HTML needs no manifest or project setup', () => {
  const frame = parseFrame('首页 A.html', '<button>start</button>');
  assert.equal(frame.title,'首页 A');
  assert.equal(frame.group,'');
  assert.equal(frame.status,'keep');
  assert.equal(frame.width,1280);
  assert.equal(frame.parent,null);
  assert.deepEqual(frame.notes, []);
  assert.ok(isPortable('<!doctype html>'+marker));
  assert.ok(!isPortable(frame.html));
});
test('a file can specify its own viewport, parent and rationale', () => {
  const frame = parseFrame('01-search/B.htm', `<title>B &amp; C</title>
    <meta content='base.html' name="canvas-parent">
    <meta name=canvas-width content=420>
    <meta name="canvas-height" content=50000>
    <meta name="canvas-description" content="One &lt; Two">`);
  assert.equal(frame.title,'B & C');
  assert.equal(frame.group,'01-search');
  assert.equal(frame.width,420);
  assert.equal(frame.height,800);
  assert.equal(frame.description,'One < Two');
  assert.equal(frame.parent,'base.html');
});

test('standalone data survives markup and replacement characters without escaping its data block', async () => {
  const { buildPortable } = await import('../lib/portable.mjs');
  const html = "<title>$& $' $1</title><script>console.log('你好')</script><b>test</b>";
  const board = { name: '<test>', revision: '1', frames: [parseFrame('test.html', html)] };
  const output = await buildPortable(board);
  assert.ok(isPortable(output));
  const data = output.match(/<script id="canvas-data" type="application\/json">([^<]+)<\/script>/)?.[1];
  assert.ok(data);
  assert.deepEqual(JSON.parse(data), board);
  assert.ok(!output.includes('<script src="app.js"></script>'));
  assert.ok(!output.includes('<link rel="stylesheet" href="style.css">'));
});

test('descriptions allow comparisons and ignore markup inside unrelated elements', () => {
  const source = `<!doctype html>
    <script>const wrapper = "<body><title>hidden</title>"</script>
    <!-- <title>old</title> -->
    <title>Buy &#x26; sell</title>
    <meta content="Price > €5" NAME='canvas-description'>
    <body><meta name="canvas-width" content="640"></body>`;
  const frame = parseFrame('a.html', source);
  assert.equal(frame.description, 'Price > €5');
  assert.equal(frame.title, 'Buy & sell');
  assert.equal(frame.width, 1280);
});

test('read feedback in a returned HTML snapshot without launching the viewer', async () => {
  const { buildPortable, readPortable } = await import('../lib/portable.mjs');
  const frame = parseFrame('sample.html', '<button>▶</button>');
  frame.status = 'adopt';
  frame.notes.push({ id: 'p1', x: 0, y: 1, text: 'keep </script> & $&' });
  const board = { name: 'Demo', revision: '3', frames: [frame] };
  const page = await buildPortable(board);
  assert.deepEqual(readPortable(page), board);
  assert.throws(() => readPortable(frame.html), /exported/);
  assert.throws(() => readPortable(page.replace('"status":"adopt"', '"status":"unknown"')), /Invalid review/);
});
