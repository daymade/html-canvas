import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { startServer } from '../lib/server.mjs';
import { writeDemo } from '../examples/sidebar/index.mjs';
import { readPortable } from '../lib/portable.mjs';

async function openBoard(t, demo = false) {
  const dir = await mkdtemp(join(tmpdir(), 'html-canvas-e2e-'));
  const root = join(dir, 'prototypes');
  const errors = [];
  let server, browser;
  t.after(async () => {
    await browser?.close();
    await server?.close();
    await rm(dir, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });
  if (demo) await writeDemo(root);
  server = await startServer({ root, port: 0 });
  browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
  const page = await context.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(server.url);
  const fetchBoard = async () => (await fetch(new URL('/api/board', server.url))).json();
  return { page, root, dir, fetchBoard };
}

async function visibleFrames(page, count) {
  await page.waitForFunction(n => document.querySelectorAll('iframe').length === n, count);
  const frames = page.locator('iframe');
  await frames.first().waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts.ready);
  for (const frame of await frames.all()) {
    assert.equal(await frame.getAttribute('sandbox'), 'allow-scripts');
  }
  return frames;
}

async function exportPage(page, path) {
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: /导出/ }).first().click();
  await (await downloaded).saveAs(path);
  return readPortable(await readFile(path, 'utf8'));
}

test('the example fits on the canvas and the search field really filters rows', async t => {
  const { page } = await openBoard(t, true);
  const frames = await visibleFrames(page, 14);
  for (const frame of await frames.all()) {
    const { x, y, width, height } = await frame.boundingBox();
    assert.ok(x >= -1 && y >= -1 && x + width <= 1441 && y + height <= 961);
  }
  const sample = frames.first();
  const box = await sample.boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  const field = sample.contentFrame().locator('input');
  await page.locator('#viewer').waitFor({ state: 'visible' });
  await field.fill('收藏');
  assert.equal(await sample.contentFrame().locator('.row:visible').count(), 1);
});

test('inline previews scroll and respond independently while the canvas stays in view', async t => {
  const { page, root, dir, fetchBoard } = await openBoard(t);
  const prototype = `<meta name="canvas-width" content="520">
    <meta name="canvas-height" content="360">
    <button onclick="this.textContent='Selected'">Select</button>
    <main style="height: 1400px">Scrollable content</main>`;
  await Promise.all(['A', 'B'].map(name => writeFile(join(root, name + '.html'), prototype)));
  const frames = await visibleFrames(page, 2);
  const [first, second] = await Promise.all((await frames.all()).map(async locator => {
    const handle = await locator.elementHandle();
    return handle.contentFrame();
  }));
  const toggle = page.getByRole('button', { name: '在画布内操作原型' });
  const camera = () => page.locator('#world').evaluate(el => el.style.transform);
  const scrollY = frame => frame.evaluate(() => window.scrollY);
  const wheelOver = async locator => {
    const box = await locator.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 140);
  };

  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  const initial = await camera();
  await wheelOver(frames.first());
  await page.waitForFunction(transform => document.querySelector('#world').style.transform !== transform, initial);
  assert.equal(await scrollY(first), 0);
  await page.locator('#tool-fit').click();

  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  const overview = await camera();
  await first.getByRole('button', { name: 'Select' }).click();
  assert.equal(await first.getByRole('button', { name: 'Selected' }).count(), 1);
  await wheelOver(frames.first());
  await first.waitForFunction(() => window.scrollY > 0);
  const firstPosition = await scrollY(first);
  assert.equal(await scrollY(second), 0);
  await wheelOver(frames.last());
  await second.waitForFunction(() => window.scrollY > 0);
  assert.equal(await scrollY(first), firstPosition);
  assert.equal(await camera(), overview);
  assert.equal(await page.locator('#viewer').isHidden(), true);

  await page.mouse.move(12, 480);
  await page.mouse.wheel(0, 90);
  await page.waitForFunction(transform => document.querySelector('#world').style.transform !== transform, overview);
  await page.locator('#tool-fit').click();

  await page.locator('.frame-view').first().focus();
  await page.keyboard.down('Space');
  const box = await frames.first().boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2);
  await page.mouse.up();
  await page.keyboard.up('Space');
  assert.notEqual(await camera(), overview);
  await page.locator('#tool-fit').click();

  const card = page.locator('[data-id="A.html"]');
  await card.locator('.chip-note').click();
  await card.locator('.frame-view').click();
  await page.locator('#note-input').fill('Keep this detail visible');
  const saved = apiSave(page);
  await page.locator('#note-save').click();
  await saved;
  assert.equal((await fetchBoard()).frames.find(f => f.id === 'A.html').notes[0].text, 'Keep this detail visible');

  await page.locator('#review-start').click();
  await page.locator('#viewer').waitFor({ state: 'visible' });
  await page.locator('#viewer-back').click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  const disabled = await camera();
  const secondPosition = await scrollY(second);
  await wheelOver(frames.last());
  await page.waitForFunction(transform => document.querySelector('#world').style.transform !== transform, disabled);
  assert.equal(await scrollY(second), secondPosition);

  const file = join(dir, 'inline-previews.html');
  await exportPage(page, file);
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(file).href);
  await visibleFrames(page, 2);
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  await toggle.click();
  await wheelOver(frames.last());
  const offlineFrame = await (await frames.last().elementHandle()).contentFrame();
  await offlineFrame.waitForFunction(() => window.scrollY > 0);
  assert.equal(await page.locator('#viewer').isHidden(), true);
  await page.setViewportSize({ width: 320, height: 720 });
  const toolbar = await page.locator('#toolbar').boundingBox();
  assert.ok(toolbar.x + toolbar.width <= 320);
});

test('the final journal works inside an exported board with the network off', async t => {
  const { page, dir } = await openBoard(t, true);
  await visibleFrames(page, 14);
  const file = join(dir, 'journal.html');
  await exportPage(page, file);
  const requests = [];
  page.on('request', req => { if (/^https?:/.test(req.url())) requests.push(req.url()); });
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(file).href);
  await visibleFrames(page, 14);
  const frame = page.locator('[data-id="final.html"] iframe');
  const box = await frame.boundingBox();
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await page.locator('#viewer').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#viewer-page').innerText(), '14 / 14');
  const journal = frame.contentFrame();
  await journal.locator('#cover img').waitFor();
  const sources = await journal.locator('img').evaluateAll(async images => {
    await Promise.all(images.map(img => img.decode()));
    return new Set(images.filter(img => img.naturalWidth > 0).map(img => img.currentSrc)).size;
  });
  assert.equal(sources, 5);
  const search = journal.getByRole('searchbox');
  await search.fill('伊豆');
  assert.equal(await journal.locator('#posts .entry').count(), 1);
  await journal.locator('#posts [data-open="coast"]').click();
  await journal.locator('#story p').first().waitFor();
  assert.match(await journal.locator('#story').innerText(), /灯塔/);
  await journal.locator('#save [data-save="coast"]').click();
  await journal.locator('#back').click();
  await journal.locator('[data-group="saved"]').click();
  assert.equal(await journal.locator('#posts .entry').count(), 3);
  await journal.getByRole('button', { name: '列表', exact: true }).click();
  assert.equal(await journal.locator('#posts.list [data-save="coast"]').getAttribute('aria-pressed'), 'true');
  await page.locator('#viewer-prev').click();
  await page.locator('[data-id="03-整体侧边栏/D.html"].is-live').waitFor();
  await page.locator('#viewer-next').click();
  await search.press('Escape');
  await page.locator('#viewer').waitFor({ state: 'hidden' });
  assert.deepEqual(requests, []);
});

test('a saved file joins an open board, stays isolated, and survives two offline exports', async t => {
  const { page, root, dir, fetchBoard } = await openBoard(t);
  const source = `<title>First &amp; $&amp; &lt;img&gt;</title>
    <script>try { parent.document.title = "unsafe" } catch {}</script>
    <button onclick="this.textContent='clicked'">Try</button>`;
  await writeFile(join(root, 'A.html'), source);
  await visibleFrames(page, 1);
  assert.notEqual(await page.title(), 'unsafe');
  const files = page.locator('input[type="file"]');
  await files.setInputFiles({ name: 'B.html', mimeType: 'text/html', buffer: Buffer.from('<title>Second</title>') });
  await visibleFrames(page, 2);
  assert.equal((await fetchBoard()).frames.length, 2);
  const first = join(dir, 'first.html');
  const data = await exportPage(page, first);
  assert.equal(data.frames.find(f => f.id === 'A.html').html, source);
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(first).href);
  await visibleFrames(page, 2);
  await files.setInputFiles({ name: 'C.html', mimeType: 'text/html', buffer: Buffer.from('<title>Offline</title><meta name="canvas-description" content="A > B"><meta name="canvas-width" content="375">') });
  await visibleFrames(page, 3);
  const second = join(dir, 'second.html');
  const edited = await exportPage(page, second);
  assert.equal(edited.frames.length, 3);
  assert.equal(edited.frames.find(f => f.id === 'C.html').description, 'A > B');
  assert.equal(edited.frames.find(f => f.id === 'C.html').width, 375);
  assert.equal(edited.frames.find(f => f.id === 'A.html').html, source);
  await page.goto(pathToFileURL(second).href);
  await visibleFrames(page, 3);
  assert.equal((await fetchBoard()).frames.length, 2, 'offline changes are separate from the live board');
});

const apiSave = page => page.waitForResponse(res => res.url().endsWith('/api/update') && res.status() === 200);

test('decisions, comments and manual layout survive reload; cancelling a draft never writes an empty note', async t => {
  const { page, root, fetchBoard } = await openBoard(t);
  await writeFile(join(root, 'A.html'), '<title>A</title><button>Try</button>');
  await visibleFrames(page, 1);
  const frame = page.locator('.frame').first();
  const saved = apiSave(page);
  await frame.locator('.chip-adopt').click();
  await saved;
  await frame.locator('.chip-note').click();
  await frame.locator('.frame-view').click();
  const input = page.locator('#note-input');
  await input.fill('取消这个草稿');
  await input.press('Escape');
  await frame.locator('.chip-note').click();
  const box = await frame.locator('.frame-view').boundingBox();
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.6);
  const note = '保留蓝色，位置不变';
  await input.fill(note);
  const posted = apiSave(page);
  await page.locator('#note-save').click();
  await posted;
  assert.equal(await frame.locator('.note-text').innerText(), note);
  const header = await frame.locator('.frame-title').boundingBox();
  const moved = apiSave(page);
  await page.mouse.move(header.x + 14, header.y + 8);
  await page.mouse.down();
  await page.mouse.move(header.x + 115, header.y + 40, { steps: 6 });
  await page.mouse.up();
  await moved;
  const [before] = (await fetchBoard()).frames;
  assert.equal(before.status, 'adopt');
  assert.equal(before.notes.length, 1);
  assert.ok(Math.abs(before.notes[0].x - 0.25) < 0.01);
  assert.ok(Math.abs(before.notes[0].y - 0.6) < 0.01);
  assert.ok(before.x > 100);
  assert.ok((await readFile(join(root,'.html-canvas/feedback.md'), 'utf8')).includes(note));
  await page.reload();
  await visibleFrames(page, 1);
  assert.equal(await frame.locator('.chip-adopt').getAttribute('aria-pressed'), 'true');
  await frame.locator('.pin').click();
  await frame.getByRole('button', { name: '编辑' }).click();
  await input.fill('改成红色');
  const edited = apiSave(page);
  await input.press('Enter');
  await edited;
  assert.equal((await fetchBoard()).frames[0].notes[0].text, '改成红色');
  await frame.locator('.note-text').click();
  const deleted = apiSave(page);
  await frame.getByRole('button', { name: '删除' }).click();
  await deleted;
  const reset = apiSave(page);
  await page.locator('#tool-reset').click();
  await reset;
  const [after] = (await fetchBoard()).frames;
  assert.deepEqual(after.notes, []);
  assert.equal(after.x, null);
  assert.equal(after.y, null);
});

test('a note dragged while another save lands keeps its new coordinates', async t => {
  const { page, root, fetchBoard } = await openBoard(t);
  await writeFile(join(root, 'A.html'), '<title>A</title><button>Try</button>');
  await visibleFrames(page, 1);
  const seed = await fetchBoard();
  const seeded = await fetch(new URL('/api/update', page.url()), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revision: seed.revision, changes: [{ id: 'A.html', notes: [{ id: 'pin-1', x: 0.2, y: 0.2, text: '移动我' }] }] })
  });
  assert.equal(seeded.status, 200);
  await page.reload();
  await visibleFrames(page, 1);
  const frame = page.locator('.frame').first();
  const note = frame.locator('.note');
  await note.waitFor({ state: 'visible' });
  const box = await note.boundingBox();
  const queued = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route('**/api/update', async route => {
    queued.resolve();
    await release.promise;
    await route.continue();
  }, { times: 1 });
  const statusSaved = page.waitForResponse(res => res.url().endsWith('/api/update') && res.status() === 200);
  await frame.locator('.chip-adopt').click();
  await queued.promise;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 120, start.y + 70, { steps: 6 });
  release.resolve();
  await statusSaved;
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 120)));
  const movedSave = apiSave(page);
  await page.mouse.up();
  await movedSave;
  const [saved] = (await fetchBoard()).frames;
  assert.equal(saved.status, 'adopt');
  assert.ok(saved.notes[0].x > 0.27, 'dragged x was committed: ' + saved.notes[0].x);
  assert.ok(saved.notes[0].y > 0.27, 'dragged y was committed: ' + saved.notes[0].y);
});

test('a refresh deferred by a pan runs when the pointer returns', async t => {
  const { page, root } = await openBoard(t);
  await writeFile(join(root, 'A.html'), '<title>A</title>');
  await visibleFrames(page, 1);
  await page.addInitScript(() => {
    const Native = window.EventSource;
    window.EventSource = class extends Native {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', () => { window.__sse = (window.__sse || 0) + 1; });
      }
    };
  });
  await page.reload();
  await visibleFrames(page, 1);
  await page.waitForFunction(() => (window.__sse || 0) > 0);
  const base = await page.evaluate(() => window.__sse);
  const point = await page.evaluate(() => {
    for (let y = 100; y < innerHeight - 80; y += 30) {
      for (let x = 80; x < innerWidth - 80; x += 30) {
        if (document.elementFromPoint(x, y) === document.getElementById('stage')) return { x, y };
      }
    }
    return null;
  });
  assert.ok(point, 'an empty canvas point exists');
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 16, point.y + 12, { steps: 2 });
  const before = await (await fetch(new URL('/api/board', page.url()))).json();
  const response = await fetch(new URL('/api/import', page.url()), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ files: [{ name: 'B.html', html: '<title>B</title>' }] })
  });
  assert.equal(response.status, 200);
  assert.notEqual((await response.json()).revision, before.revision);
  await page.waitForFunction(n => (window.__sse || 0) > n, base);
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 60)));
  await page.mouse.up();
  await visibleFrames(page, 2);
});

test('a conflict between two tabs never overwrites the earlier save without a choice', { timeout: 18000 }, async t => {
  const { page, root, fetchBoard } = await openBoard(t);
  await writeFile(join(root, 'review.html'), '<title>One</title><p>Choice</p>');
  await visibleFrames(page, 1);
  const other = await page.context().newPage();
  other.setDefaultTimeout(6000);
  await other.goto(page.url());
  await visibleFrames(other, 1);
  const queued = Promise.withResolvers();
  const resume = Promise.withResolvers();
  await page.route('**/api/update', async route => {
    queued.resolve();
    await resume.promise;
    await route.continue();
  }, { times: 1 });
  await page.locator('.chip-reject').click();
  await queued.promise;
  const saved = apiSave(other);
  await other.locator('.chip-adopt').click();
  await saved;
  resume.resolve();
  await page.locator('#conflict').waitFor({ state: 'visible' });
  assert.equal((await fetchBoard()).frames[0].status, 'adopt');
  await page.locator('#conflict-remote').click();
  await page.locator('.chip-adopt[aria-pressed="true"]').waitFor();
  assert.equal((await fetchBoard()).frames[0].status, 'adopt');
});

test('Escape exits from inside an isolated prototype and returns to the previous view', async t => {
  const { page } = await openBoard(t, true);
  const frames = await visibleFrames(page, 14);
  const frame = frames.first();
  const box = await frame.boundingBox();
  const before = await page.locator('#world').evaluate(el => el.style.transform);
  await page.mouse.dblclick(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.locator('#viewer').waitFor({ state: 'visible' });
  assert.ok((await frame.boundingBox()).width > box.width);
  const field = frame.contentFrame().locator('input');
  await field.fill('收藏');
  await field.press('Escape');
  await page.locator('#viewer').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#world').evaluate(el => el.style.transform), before);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => [...document.querySelectorAll('.frame')].every(el => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  }));
  for (const id of ['#toolbar', '#strip']) {
    const rect = await page.locator(id).boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 390);
  }
});

test('small-screen review lets a reader choose a version and return a pinned comment offline', async t => {
  const { page, dir } = await openBoard(t, true);
  await visibleFrames(page, 14);
  const first = join(dir, 'demo.html');
  await exportPage(page, first);
  const phone = await page.context().browser().newPage({
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  });
  phone.setDefaultTimeout(6000);
  await phone.context().setOffline(true);
  await phone.goto(pathToFileURL(first).href);
  await phone.tap('#review-start');
  assert.equal(await phone.locator('#viewer-page').innerText(), '1 / 14');
  await phone.tap('#viewer-next');
  await phone.tap('#viewer-actions [data-status=adopt]');
  await phone.tap('#viewer-note');
  await phone.locator('.is-live .frame-view').tap();
  await phone.fill('#note-input', '手机上把搜索按钮放大');
  await phone.tap('#note-save');
  await phone.tap('#viewer-back');
  const data = await exportPage(phone, join(dir, 'returned.html'));
  const choice = data.frames.find(f => f.id === '01-搜索手记/A.html');
  assert.equal(choice.status, 'adopt');
  assert.equal(choice.notes[0].text, '手机上把搜索按钮放大');
  await phone.close();
});

test('an offline blank board accepts files and returns plain feedback even without clipboard access', async t => {
  const { page, dir } = await openBoard(t);
  const file = join(dir, 'blank.html');
  await page.locator('#empty-import').waitFor();
  await exportPage(page, file);
  await page.context().setOffline(true);
  await page.goto(pathToFileURL(file).href);
  assert.equal(await page.locator('#minimap').isVisible(), false);
  const opened = page.waitForEvent('filechooser');
  await page.locator('#empty-import').click();
  const input = await opened;
  await input.setFiles(['A.html', 'B.html'].map(name => ({
    name, mimeType: 'text/html', buffer: Buffer.from('<title>Internal title</title><p>Do not copy this</p>')
  })));
  await visibleFrames(page, 2);
  await page.locator('.chip-adopt').first().click();
  await page.locator('.chip-note').first().click();
  await page.locator('.frame-view').first().click();
  await page.fill('#note-input', '让标题更明显');
  await page.click('#note-save');
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async text => { window.__copied = text; } }
    });
  });
  await page.click('#copy-feedback');
  const text = await page.evaluate(() => window.__copied);
  assert.match(text, /采纳 · A.html/);
  assert.match(text, /保留 · B.html/);
  assert.match(text, /从左 50%，从上 50%.*让标题更明显/);
  assert.doesNotMatch(text, /Internal title|Do not copy/);
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new Error('blocked'); };
  });
  await page.click('#copy-feedback');
  await page.locator('#feedback-dialog').waitFor();
  assert.equal(await page.inputValue('#feedback-text'), text);
  await page.keyboard.press('Escape');
  assert.ok(await page.locator('#strip-mode').isEnabled());
  const download = page.waitForEvent('download');
  await page.click('#strip-mode');
  const output = join(dir, 'returned.html');
  await (await download).saveAs(output);
  assert.equal(readPortable(await readFile(output, 'utf8')).frames[0].notes[0].text, '让标题更明显');
  assert.ok(await page.locator('#strip-mode').isDisabled());
});

test('a new file inserted before the active page leaves the prototype centered and interactive', async t => {
  const { page, root } = await openBoard(t);
  await writeFile(join(root, 'B.html'), '<input aria-label="Name">');
  await visibleFrames(page, 1);
  await page.locator('#review-start').click();
  const preview = page.locator('.is-live iframe');
  const field = preview.contentFrame().getByLabel('Name');
  await field.fill('keep me');
  await writeFile(join(root, 'A.html'), '<title>A</title>');
  await page.waitForFunction(() => document.querySelectorAll('iframe').length === 2);
  const box = await preview.boundingBox();
  assert.ok(Math.abs(box.x + box.width / 2 - 720) < 4, 'the camera followed the existing selection');
  assert.equal(await field.inputValue(), 'keep me');
  await rm(join(root, 'B.html'));
  await page.locator('#viewer').waitFor({ state: 'hidden' });
  await visibleFrames(page, 1);
});

test('notes toggle hides sticky bubbles while keeping pins visible, and clicking a pin restores them', async t => {
  const { page } = await openBoard(t, true);
  await visibleFrames(page, 14);
  const notes = page.locator('.note');
  const pins = page.locator('.pin');
  assert.equal(await notes.count(), 3);
  assert.equal(await pins.count(), 3);
  assert.equal(await notes.first().isVisible(), true);

  await page.locator('#tool-notes').click();
  assert.equal(await page.locator('#tool-notes').getAttribute('aria-pressed'), 'true');
  assert.equal(await notes.first().isVisible(), false);
  assert.equal(await pins.first().isVisible(), true);

  await page.keyboard.press('n');
  assert.equal(await page.locator('#tool-notes').getAttribute('aria-pressed'), 'false');
  assert.equal(await notes.first().isVisible(), true);

  await page.keyboard.press('N');
  assert.equal(await page.locator('#tool-notes').getAttribute('aria-pressed'), 'true');
  for (const note of await notes.all()) assert.equal(await note.isVisible(), false);
  for (const pin of await pins.all()) assert.equal(await pin.isVisible(), true);

  const targetFrame = page.locator('[data-id="01-搜索手记/B.html"]');
  await targetFrame.locator('.pin').click();
  assert.equal(await page.locator('#tool-notes').getAttribute('aria-pressed'), 'false');
  assert.equal(await targetFrame.locator('.note').isVisible(), true);
  assert.equal(await targetFrame.locator('.note.is-selected').count(), 1);
});

test('Escape handled inside a prototype closes its modal before exiting the viewer', async t => {
  const { page, root } = await openBoard(t);
  await writeFile(join(root, 'modal.html'), `<!doctype html>
<html>
<head><title>Modal Demo</title></head>
<body>
  <button id="open" type="button">打开弹窗</button>
  <div id="modal" hidden>
    <p>内部弹窗</p>
    <button id="close" type="button">关闭</button>
  </div>
  <script>
    const open = document.getElementById('open');
    const modal = document.getElementById('modal');
    const close = document.getElementById('close');
    open.addEventListener('click', () => { modal.hidden = false; close.focus(); });
    close.addEventListener('click', () => { modal.hidden = true; open.focus(); });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !modal.hidden) {
        e.preventDefault();
        modal.hidden = true;
        open.focus();
      }
    });
  </script>
</body>
</html>`);
  const frames = await visibleFrames(page, 1);
  const frame = frames.first();
  const box = await frame.boundingBox();
  await page.mouse.dblclick(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.locator('#viewer').waitFor({ state: 'visible' });

  const inner = frame.contentFrame();
  await inner.locator('#open').click();
  await inner.locator('#modal').waitFor({ state: 'visible' });

  await page.keyboard.press('Escape');
  await inner.locator('#modal').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('#viewer').isVisible(), true, 'first Escape only closes the inner modal');

  await page.keyboard.press('Escape');
  await page.locator('#viewer').waitFor({ state: 'hidden' });
});
