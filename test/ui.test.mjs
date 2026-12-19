import { test as it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseFrame } from '../lib/frame.mjs';

await import('../web/app.js');
const api = globalThis.__CANVAS_INTERNALS__;
const { constants: C } = api;

const rectsOverlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function assertNoOverlap(L) {
  for (let i = 0; i < L.items.length; i++) {
    for (let j = i + 1; j < L.items.length; j++) {
      const a = L.items[i], b = L.items[j];
      const ra = { x: a.x, y: a.y, w: a.w, h: a.cardH };
      const rb = { x: b.x, y: b.y, w: b.w, h: b.cardH };
      assert.equal(rectsOverlap(ra, rb), false, a.id + ' overlaps ' + b.id);
    }
  }
  for (const head of L.heads) {
    const band = { x: head.x, y: head.y, w: 24 + 10 + head.title.length * 24, h: 34 };
    for (const item of L.items) {
      const r = { x: item.x, y: item.y, w: item.w, h: item.cardH };
      assert.equal(rectsOverlap(band, r), false, 'group title overlaps ' + item.id);
    }
  }
  for (const item of L.items) {
    assert.ok(item.x >= 0 && item.y >= 0, item.id + ' starts inside the board');
    assert.ok(item.x + item.w <= L.width && item.y + item.cardH <= L.height, item.id + ' fits the board');
  }
}

function frame(id, extra = {}) {
  return Object.assign({
    id, title: id, group: id.includes('/') ? id.slice(0, id.lastIndexOf('/')) : '',
    html: '<!doctype html><p>' + id + '</p>', width: 1280, height: 800,
    parent: null, description: '一句话理由', status: 'keep', x: null, y: null, notes: []
  }, extra);
}

it('viewer sources stay portable and inert', async () => {
  const [js, css, html] = await Promise.all([
    readFile(new URL('../web/app.js', import.meta.url), 'utf8'),
    readFile(new URL('../web/style.css', import.meta.url), 'utf8'),
    readFile(new URL('../web/index.html', import.meta.url), 'utf8')
  ]);
  assert.equal(/<\/script/i.test(js), false, 'no literal script end tag in app.js');
  assert.equal(js.includes('<' + '!--'), false, 'no comment opener in app.js');
  assert.equal(/<\/style/i.test(css), false, 'no style end tag in style.css');
  assert.equal(html.split('<link rel="stylesheet" href="style.css">').length - 1, 1);
  assert.equal(html.split('<script src="app.js"></script>').length - 1, 1);
  assert.ok(html.indexOf('<script src="app.js"></script>') > html.indexOf('id="stage"'));
  assert.equal(/https?:\/\//.test(html + css), false, 'no remote assets');
  assert.equal(/(^|\n)\s*(import|export)\s/.test(js), false, 'no module syntax');
  assert.equal(/require\(/.test(js), false, 'no require');
});

it('offline frame parsing matches lib/frame.mjs', () => {
  const samples = [
    ['首页 A.html', '<button>start</button>'],
    ['01-search/B.htm', '<title>B &amp; C</title>\n<meta content=\'base.html\' name="canvas-parent">\n<meta name=canvas-width content=420>\n<meta name="canvas-height" content=50000>\n<meta name="canvas-description" content="One &lt; Two">'],
    ['plain.html', '<!doctype html><html><head><!-- <meta name="canvas-width" content="900"> --><title>  Spaced  </title></head><body></body></html>'],
    ['x/y/z.html', '<meta name="canvas-parent" content="a/b.html"><meta name="canvas-description" content="&#x4e2d;&#25991;">'],
    ['no-ext', '<p>no head</p>']
  ];
  for (const [id, html] of samples) {
    assert.deepEqual(api.parseFrameMeta(id, html), parseFrame(id, html), id);
  }
});

it('display size keeps small frames native and scales ordinary pages', () => {
  assert.deepEqual(api.displaySize(320, 620), { w: 320, h: 620, nw: 320, nh: 620, scale: 1 });
  assert.deepEqual(api.displaySize(360, 470), { w: 360, h: 470, nw: 360, nh: 470, scale: 1 });
  const big = api.displaySize(1280, 800);
  assert.equal(big.w, 360);
  assert.equal(big.h, 225);
  assert.ok(big.scale < 1);
  const tall = api.displaySize(400, 3000);
  assert.ok(tall.h <= C.DISPLAY_MAX_H && tall.w <= C.DISPLAY_MAX_W);
});

it('group titles drop numeric prefixes', () => {
  assert.deepEqual(api.splitGroup('01-Search'), { number: 1, title: 'Search' });
  assert.deepEqual(api.splitGroup('02_列表与图标'), { number: 2, title: '列表与图标' });
  assert.deepEqual(api.splitGroup('3 侧边栏'), { number: 3, title: '侧边栏' });
  assert.deepEqual(api.splitGroup('plain'), { number: null, title: 'plain' });
  assert.deepEqual(api.splitGroup(''), { number: null, title: '' });
});

it('demo board has the screenshot shape and lays out without overlap', () => {
  const board = api.demoBoard();
  assert.equal(board.frames.length, 13);
  const base = board.frames.find(f => f.id === 'base.html');
  assert.equal(base.width, 320);
  assert.equal(base.height, 620);
  assert.equal(base.group, '');
  const groups = new Map();
  for (const f of board.frames) {
    if (f.id === 'base.html') continue;
    assert.equal(f.parent, 'base.html');
    assert.equal(f.width, 360);
    if (!groups.has(f.group)) groups.set(f.group, []);
    groups.get(f.group).push(f);
  }
  assert.deepEqual([...groups.keys()], ['01-搜索', '02-列表与图标', '03-侧边栏整体']);
  assert.deepEqual([...groups.values()].map(g => g.length), [4, 4, 4]);
  assert.deepEqual([...groups.values()].map(g => g[0].height), [200, 200, 470]);
  for (const f of board.frames) {
    assert.ok(f.description.length >= 24 && f.description.length <= 40, f.id + ' caption length');
  }
  assert.equal(board.frames.filter(f => f.status === 'adopt').length, 3);
  assert.equal(board.frames.filter(f => f.status === 'reject').length, 1);
  assert.equal(board.frames.filter(f => f.status === 'keep').length, 9);
  assert.equal(board.frames.reduce((n, f) => n + f.notes.length, 0), 2);

  const L = api.computeLayout(board.frames);
  assertNoOverlap(L);
  assert.deepEqual(L.heads.map(h => [h.number, h.title]), [[1, '搜索'], [2, '列表与图标'], [3, '侧边栏整体']]);
  assert.equal(L.items.filter(i => i.anchorId).length, 1);
  const baseBox = L.byId.get('base.html');
  assert.equal(baseBox.x, C.PAD);
  for (const item of L.items) {
    if (item.id === 'base.html') continue;
    assert.ok(item.x >= baseBox.x + baseBox.w + C.GUTTER - 1, item.id + ' sits right of the base');
  }
  assert.equal(L.wires.filter(w => w.arrow).length, 12);
  for (const w of L.wires) {
    if (w.d) assert.match(w.d, /^[MVHQLZ0-9\-. ]+$/);
  }
  assert.ok(L.width > 1900 && L.height > 1300 && L.height < L.width, 'board is wide and vertically compact');
});

it('fit on load keeps every card clear of the floating chrome', () => {
  const L = api.computeLayout(api.demoBoard().frames);
  for (const [vw, vh] of [[1440, 900], [1280, 800], [1600, 1000], [1024, 768]]) {
    const chrome = [
      { x: 14, y: 14, w: 320, h: 38 },
      { x: 14, y: vh - 54, w: 320, h: 40 },
      { x: vw - 226, y: vh - 158, w: 212, h: 144 }
    ];
    const cam = api.bestFit(L.width, L.height, vw, vh, L.items, chrome);
    assert.ok(cam.scale > 0.35, 'readable scale at ' + vw + 'x' + vh);
    for (const item of L.items) {
      const r = {
        x: item.x * cam.scale + cam.x, y: item.y * cam.scale + cam.y,
        w: item.w * cam.scale, h: item.cardH * cam.scale
      };
      assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= vw && r.y + r.h <= vh, item.id + ' visible at ' + vw);
      for (const c of chrome) {
        assert.equal(rectsOverlap(r, c), false, item.id + ' under chrome at ' + vw + 'x' + vh);
      }
    }
  }
});

it('ordinary 1280x800 files group sensibly', () => {
  const frames = [
    frame('base.html', { width: 1280, height: 800 }),
    frame('01-home/A.html', { parent: 'base.html' }),
    frame('01-home/B.html', { parent: 'base.html' }),
    frame('02-detail/A.html', { parent: 'base.html' }),
    frame('02-detail/B.html', { parent: 'base.html' }),
    frame('02-detail/C.html', { parent: 'base.html' })
  ];
  const L = api.computeLayout(frames);
  assertNoOverlap(L);
  assert.deepEqual(L.heads.map(h => h.title), ['home', 'detail']);
  assert.equal(L.items.filter(i => i.w === 360).length, 6);
  assert.equal(L.wires.filter(w => w.arrow).length, 5);
  const rowY = new Set(L.items.filter(i => i.id !== 'base.html').map(i => i.y));
  assert.equal(rowY.size, 2, 'one row per group');
});

it('frames without a parent still group, with no branches', () => {
  const frames = ['a.html', 'b.html', '01-x/c.html', '01-x/d.html'].map(id => frame(id));
  const L = api.computeLayout(frames);
  assertNoOverlap(L);
  assert.equal(L.wires.length, 0);
  assert.deepEqual(L.heads.map(h => h.title), ['x']);
  assert.equal(L.items.filter(i => i.w === 360).length, 4);
});

it('deeper relationships and cycles stay safe', () => {
  const deep = api.computeLayout([
    frame('base.html', { width: 360, height: 200 }),
    frame('01-a/A.html', { parent: 'base.html', width: 360, height: 200 }),
    frame('02-b/B.html', { parent: '01-a/A.html', group: '02-b', width: 360, height: 200 })
  ]);
  assertNoOverlap(deep);
  assert.ok(deep.wires.some(w => w.d && w.d.includes('Q')), 'elbow wire for the grandchild');
  const cyclic = api.computeLayout([
    frame('a.html', { parent: 'b.html', width: 360, height: 200 }),
    frame('b.html', { parent: 'a.html', width: 360, height: 200 })
  ]);
  assertNoOverlap(cyclic);
  const orphan = api.computeLayout([frame('a.html', { parent: 'missing.html', width: 360, height: 200 })]);
  assertNoOverlap(orphan);
  assert.equal(api.computeLayout([]).items.length, 0);
});

it('persisted positions win and wires follow', () => {
  const frames = [
    frame('base.html', { width: 320, height: 200 }),
    frame('01-a/A.html', { parent: 'base.html', width: 360, height: 200, x: 900, y: 600 }),
    frame('01-a/B.html', { parent: 'base.html', width: 360, height: 200 })
  ];
  const L = api.computeLayout(frames);
  const moved = L.byId.get('01-a/A.html');
  assert.deepEqual([moved.x, moved.y], [900, 600]);
  assertNoOverlap(L);
  assert.ok(L.width >= 900 + 360);
  const reset = api.computeLayout(frames.map(f => (f.id === '01-a/A.html' ? { ...f, x: null, y: null } : f)));
  assert.notEqual(reset.byId.get('01-a/A.html').x, 900);
});

it('zoom keeps the world point under the cursor', () => {
  const cam = { x: 120, y: -40, scale: 0.6 };
  const next = api.zoomAt(cam, 700, 300, 1.4);
  const wx = (700 - cam.x) / cam.scale, wy = (300 - cam.y) / cam.scale;
  assert.ok(Math.abs((700 - next.x) / next.scale - wx) < 1e-9);
  assert.ok(Math.abs((300 - next.y) / next.scale - wy) < 1e-9);
  assert.equal(api.zoomAt(cam, 0, 0, 99).scale, C.ZOOM_MAX);
  assert.equal(api.zoomAt(cam, 0, 0, 0.0001).scale, C.ZOOM_MIN);
  const fit = api.fitCamera(2000, 1400, 1440, 900);
  assert.ok(fit.scale <= 1 && 2000 * fit.scale <= 1440 && 1400 * fit.scale <= 900);
  const roomy = api.bestFit(2000, 1400, 1440, 900);
  const tight = api.fitCamera(2000, 1400, 1440, 900, C.FIT_PADS[1]);
  assert.ok(roomy.scale >= tight.scale, 'never worse than the minimap-safe padding');
  assert.ok(2000 * roomy.scale + roomy.x <= 1440 && 1400 * roomy.scale + roomy.y <= 900);
});

it('sticky notes stay inside their card', () => {
  const inside = api.placeNote(40, 60, 168, 60, 360, 284);
  assert.ok(inside.left >= 0 && inside.top >= 0 && inside.left + 168 <= 360 && inside.top + 60 <= 284);
  const edge = api.placeNote(350, 10, 168, 60, 360, 284);
  assert.ok(edge.left + 168 <= 360 && edge.top >= 0);
  const tiny = api.placeNote(10, 10, 168, 60, 120, 90);
  assert.equal(tiny.left, (120 - 168) / 2);
  assert.ok(Math.abs(tiny.ax - 10) < 1e-9);
});

it('standalone snapshot re-saves edited boards safely', () => {
  const board = { name: 'X', revision: 'r', frames: [frame('a.html', { html: '<p>1 < 2 </' + 'script>' })] };
  const tpl = '<!doctype html><!-- html-canvas:standalone --><html><body>' +
    '<script id="canvas-data" type="application/json">{"old":true}</' + 'script>' +
    '<script id="canvas-runtime">runtime</' + 'script></body></html>';
  const out = api.serializeStandalone(tpl, board);
  const open = '<script id="canvas-data" type="application/json">';
  const start = out.indexOf(open) + open.length;
  const end = out.indexOf('<' + '/script>', start);
  const data = out.slice(start, end);
  assert.equal(data.includes('<'), false, 'every < is escaped');
  assert.deepEqual(JSON.parse(data), board);
  assert.ok(out.startsWith('<!doctype html><!-- html-canvas:standalone -->'));
  assert.ok(out.includes('<script id="canvas-runtime">runtime</' + 'script>'));
  assert.equal(api.serializeStandalone('no data block', board), null);
  assert.equal(api.serializeStandalone(null, board), null);
  assert.equal(api.escapeForScript('a<b'), 'a\\u003cb');
});

it('saves are serialized, merged and survive a conflict', async () => {
  const calls = [];
  let revision = 'r1';
  let local = { name: 'T', revision, frames: [frame('a.html'), frame('b.html')] };
  let conflicts = 0;
  const errors = [];
  const saver = api.createSaver({
    auto: false,
    getRevision: () => revision,
    post: async (payload) => {
      calls.push(JSON.parse(JSON.stringify(payload)));
      if (calls.length === 1) { const err = new Error('stale'); err.status = 409; throw err; }
      revision = 'r2';
      return { name: 'T', revision, frames: local.frames.map(f => ({ ...f })) };
    },
    reload: async () => ({ name: 'T', revision: 'r2', frames: [frame('a.html', { description: '别人改的' }), frame('b.html')] }),
    apply: (board, rebase) => {
      local = { name: board.name, revision: board.revision, frames: board.frames.map(f => ({ ...f })) };
      revision = board.revision;
      for (const c of rebase || []) {
        const f = local.frames.find(x => x.id === c.id);
        if (f) Object.assign(f, { ...c, id: undefined });
      }
    },
    onConflict: () => { conflicts++; },
    onError: (err) => errors.push(err)
  });

  saver.mark('a.html', { status: 'adopt' });
  saver.mark('a.html', { x: 10, y: 20 });
  saver.mark('b.html', { notes: [{ id: 'n1', x: 0.5, y: 0.5, text: '好' }] });
  assert.equal(saver.isBusy(), true);
  assert.equal(await saver.flush(), true);
  assert.equal(conflicts, 1);
  assert.equal(calls.length, 2, 'retried once after the conflict');
  assert.deepEqual(calls[0].changes, [
    { id: 'a.html', status: 'adopt', x: 10, y: 20 },
    { id: 'b.html', notes: [{ id: 'n1', x: 0.5, y: 0.5, text: '好' }] }
  ]);
  assert.equal(calls[0].revision, 'r1');
  assert.equal(calls[1].revision, 'r2', 'retry uses the reloaded revision');
  assert.equal(local.frames[0].status, 'adopt');
  assert.equal(local.frames[0].description, '别人改的', 'other edits are kept');
  assert.equal(saver.isBusy(), false);
  assert.equal(errors.length, 0);
});

it('a failed save keeps the edits for the next attempt', async () => {
  let attempts = 0;
  const saver = api.createSaver({
    auto: false,
    getRevision: () => 'r1',
    post: async () => { attempts++; const err = new Error('offline'); err.status = 500; throw err; },
    reload: async () => { throw new Error('unreachable'); },
    apply: () => {},
    onConflict: () => {},
    onError: () => {}
  });
  saver.mark('a.html', { status: 'reject' });
  assert.equal(await saver.flush(), false);
  assert.equal(attempts, 1);
  assert.deepEqual([...saver.dirty.entries()], [['a.html', { status: 'reject' }]]);
});

it('frames and notes are normalized defensively', () => {
  const f = api.normalizeFrame({ id: 'a.html', status: 'nope', x: '12', y: '', notes: [{ text: 'ok', x: 4, y: -1 }, { text: '' }] }, 0);
  assert.equal(f.status, 'keep');
  assert.deepEqual([f.x, f.y], [12, null]);
  assert.equal(f.notes.length, 1);
  assert.deepEqual([f.notes[0].x, f.notes[0].y], [1, 0]);
  assert.ok(f.notes[0].id);
  assert.equal(api.normalizeFrame(null, 3).id, 'frame-3');
  const ids = new Set(Array.from({ length: 500 }, () => api.newNoteId()));
  assert.equal(ids.size, 500);
});
