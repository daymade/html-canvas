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
