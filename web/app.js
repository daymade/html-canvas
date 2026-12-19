/*
 * html-canvas viewer.
 *
 * Plain script, no dependencies, no build. Runs in two modes:
 *   - served by bin/html-canvas.mjs: /api/board, /api/update, /api/import,
 *     /api/events, /api/export;
 *   - standalone snapshot: window.__CANVAS__ (board) plus
 *     window.__CANVAS_TEMPLATE__ (pristine markup) - never touches the network.
 *
 * Frame HTML is data only: it is rendered exclusively inside a sandboxed
 * iframe (sandbox="allow-scripts", srcdoc). Every label that reaches the page
 * is written with textContent.
 */
(function (global) {
  'use strict';

  /* ================================ constants ================================ */

  var PAD = 44;            // outer margin of the laid out board, canvas units
  var GUTTER = 88;         // base column -> children column
  var ITEM_GAP = 24;       // gap between sibling cards
  var ROW_GAP = 40;        // gap between group rows
  var SUB_GAP = 22;        // gap before a wrapped sub row of the same group
  var BLOCK_GAP = 64;      // gap between base blocks
  var TITLE_H = 34;        // group title line box
  var BUS_DY = 8;          // branch bus below the group title
  var STUB = 16;           // branch bus -> card top
  var ROW_MAX_W = 1560;    // a group row wraps beyond this width
  var DISPLAY_MAX_W = 360; // previews never display wider than this
  var DISPLAY_MAX_H = 760;
  var BAR_H = 28;          // card title bar
  var DESC_H = 56;         // card description block (two clamped lines)
  var MOUNT_MARGIN = 700;  // world units around the viewport that keep iframes alive
  var ZOOM_MIN = 0.12;
  var ZOOM_MAX = 4;
  var FIT_PADS = [
    { top: 62, right: 24, bottom: 56, left: 24 },
    { top: 62, right: 236, bottom: 56, left: 24 }, // clear of the minimap column
    { top: 62, right: 24, bottom: 170, left: 24 }  // clear of the minimap row
  ];
  var STATUSES = ['adopt', 'reject', 'keep'];

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function num(v) { return Math.round(v * 100) / 100; }
  function compareText(a, b) {
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  }

  /* ================================= layout ================================= */

  function displaySize(width, height) {
    var w = Number(width) > 0 ? Number(width) : 1280;
    var h = Number(height) > 0 ? Number(height) : 800;
    var s = Math.min(1, DISPLAY_MAX_W / w, DISPLAY_MAX_H / h);
    return {
      w: Math.max(1, Math.round(w * s)),
      h: Math.max(1, Math.round(h * s)),
      nw: w, nh: h, scale: s
    };
  }

  /* "01-Search" -> { number: 1, title: "Search" } */
  function splitGroup(name) {
    var raw = String(name == null ? '' : name);
    var m = raw.match(/^\s*(\d{1,3})\s*[-_.\u00b7\u3001:\uff1a/]+\s*(.*)$/);
    if (!m) m = raw.match(/^\s*(\d{1,3})\s+(.+)$/);
    if (m) return { number: Number(m[1]), title: (m[2] || '').trim() || raw.trim() };
    return { number: null, title: raw.trim() };
  }

  function flowRows(rows, x0, y0) {
    var bands = [];
    var y = y0;
    for (var r = 0; r < rows.length; r++) {
      var row = rows[r];
      var maxW = row.items.reduce(function (m, it) { return Math.max(m, it.w); }, 0);
      var per = Math.max(1, Math.floor((ROW_MAX_W + ITEM_GAP) / (maxW + ITEM_GAP)));
      var hasHead = row.title !== '';
      for (var i = 0, first = true; i < row.items.length; i += per, first = false) {
        var chunk = row.items.slice(i, i + per);
        var headH = first ? (hasHead ? TITLE_H + BUS_DY : 0) : SUB_GAP;
        var busY = y + headH;
        var top = busY + STUB;
        var x = x0, x1 = x0, h = 0;
        for (var k = 0; k < chunk.length; k++) {
          var it = chunk[k];
          it.x = x; it.y = top; it.band = bands.length;
          x += it.w + ITEM_GAP;
          x1 = Math.max(x1, it.x + it.w);
          h = Math.max(h, it.cardH);
        }
        bands.push({
          row: row, items: chunk, x0: x0, x1: x1, busY: busY, top: top, bottom: top + h,
          head: first && hasHead, headY: first && hasHead ? y : null
        });
        y = top + h + ROW_GAP;
      }
    }
    return { bands: bands, height: Math.max(0, y - ROW_GAP - y0) };
  }

  /*
   * Deterministic auto layout. A root frame that is the parent of grouped
   * frames becomes the left origin; its descendants form numbered group rows to
   * the right. Frames without children keep their own rows. Persisted x/y
   * overrides the slot, wires follow the real boxes.
   */
  function computeLayout(frames) {
    var items = (frames || []).map(function (f, index) {
      var size = displaySize(f.width, f.height);
      var descH = f.description ? DESC_H : 0;
      var px = Number.isFinite(Number(f.x)) && f.x !== null && f.x !== '' ? Number(f.x) : null;
      var py = Number.isFinite(Number(f.y)) && f.y !== null && f.y !== '' ? Number(f.y) : null;
      return {
        id: String(f.id), index: index, group: String(f.group || ''),
        parent: f.parent == null ? null : String(f.parent),
        x: 0, y: 0, px: px, py: py,
        w: size.w, h: size.h, nw: size.nw, nh: size.nh, scale: size.scale,
        barH: BAR_H, descH: descH, cardH: BAR_H + size.h + descH,
        parentId: null, depth: 0, rootId: null, anchorId: null, band: -1
      };
    });

    var byId = new Map();
    items.forEach(function (it) { byId.set(it.id, it); });

    items.forEach(function (it) {
      it.parentId = it.parent && it.parent !== it.id && byId.has(it.parent) ? it.parent : null;
    });
    items.forEach(function (it) { // break parent cycles
      var seen = new Set([it.id]);
      var cur = it, guard = 0;
      while (cur.parentId && guard++ < 256) {
        var next = byId.get(cur.parentId);
        if (!next || seen.has(next.id)) { it.parentId = null; break; }
        seen.add(next.id);
        cur = next;
      }
    });
    items.forEach(function (it) {
      var d = 0, cur = it, guard = 0;
      while (cur.parentId && guard++ < 256) { cur = byId.get(cur.parentId); d++; }
      it.depth = d;
      it.rootId = cur.id;
    });

    var kids = new Map();
    items.forEach(function (it) {
      if (!it.parentId) return;
      if (!kids.has(it.parentId)) kids.set(it.parentId, []);
      kids.get(it.parentId).push(it);
    });

    var anchors = items.filter(function (it) { return !it.parentId && kids.has(it.id); });
    var loose = items.filter(function (it) { return !it.parentId && !kids.has(it.id); });

    function makeRows(list) {
      var groups = new Map();
      list.forEach(function (it) {
        if (!groups.has(it.group)) groups.set(it.group, []);
        groups.get(it.group).push(it);
      });
      var rows = [];
      groups.forEach(function (arr, key) {
        arr.sort(function (a, b) { return a.depth - b.depth || compareText(a.id, b.id); });
        var info = splitGroup(key);
        rows.push({
          group: key, number: info.number, title: info.title, items: arr,
          minDepth: arr.reduce(function (m, it) { return Math.min(m, it.depth); }, 99)
        });
      });
      rows.sort(function (a, b) { return a.minDepth - b.minDepth || compareText(a.group, b.group); });
      return rows;
    }

    var anchorW = anchors.reduce(function (m, it) { return Math.max(m, it.w); }, 0);
    var childX = PAD + (anchors.length ? anchorW + GUTTER : 0);
    var blocks = [];
    var y = PAD;

    anchors.forEach(function (anchor) {
      var descendants = items.filter(function (it) { return it.rootId === anchor.id && it.depth > 0; });
      var res = flowRows(makeRows(descendants), childX, y);
      anchor.anchorId = anchor.id;
      anchor.x = PAD;
      anchor.y = Math.max(y, Math.round((y + y + res.height) / 2 - anchor.cardH / 2));
      blocks.push({ anchor: anchor, bands: res.bands, top: y, bottom: y + res.height });
      y += res.height + BLOCK_GAP;
    });

    if (loose.length) {
      var res2 = flowRows(makeRows(loose), anchors.length ? childX : PAD, y);
      blocks.push({ anchor: null, bands: res2.bands, top: y, bottom: y + res2.height });
      y += res2.height + BLOCK_GAP;
    }

    var seq = 0;
    var heads = [];
    blocks.forEach(function (block) {
      block.bands.forEach(function (band) {
        if (band.row.number == null) band.row.number = ++seq;
        if (band.head) {
          heads.push({ x: band.x0, y: band.headY, number: band.row.number, title: band.row.title, band: band });
        }
      });
    });

    items.forEach(function (it) { // persisted positions win over the slot
      if (it.px !== null && it.py !== null) { it.x = Math.round(it.px); it.y = Math.round(it.py); }
    });

    var maxX = 0, maxY = 0;
    items.forEach(function (it) {
      maxX = Math.max(maxX, it.x + it.w);
      maxY = Math.max(maxY, it.y + it.cardH);
    });

    var layout = {
      items: items, byId: byId, blocks: blocks, heads: heads,
      anchorW: anchorW, childX: childX,
      trunkX: PAD + anchorW + Math.round(GUTTER * 0.42),
      width: Math.ceil(maxX + PAD), height: Math.ceil(maxY + PAD),
      wires: []
    };
    layout.wires = computeWires(layout);
    return layout;
  }

  /* Violet branches: base -> spine -> row bus -> one arrow per version. */
  function computeWires(L) {
    var wires = [];
    var R = 12;
    var trunkX = L.trunkX;
    function arrow(cx, cy) { wires.push({ arrow: [num(cx), num(cy)] }); }

    L.blocks.forEach(function (block) {
      if (!block.anchor || !block.bands.length) return;
      var a = block.anchor;
      var sx = num(a.x + a.w), sy = num(a.y + a.cardH / 2);
      var ys = block.bands.map(function (b) { return b.busY; });
      var lo = Math.min.apply(null, [sy].concat(ys));
      var hi = Math.max.apply(null, [sy].concat(ys));
      if (hi - lo > 0.5) wires.push({ d: 'M' + trunkX + ' ' + lo + 'V' + hi });
      if (sy >= ys[0] && sy <= ys[ys.length - 1]) {
        wires.push({ d: 'M' + sx + ' ' + sy + 'H' + trunkX });
      } else if (sy < ys[0]) {
        wires.push({ d: 'M' + sx + ' ' + sy + 'H' + (trunkX - R) + 'Q' + trunkX + ' ' + sy + ' ' + trunkX + ' ' + (sy + R) + 'V' + ys[0] });
      } else {
        wires.push({ d: 'M' + sx + ' ' + sy + 'H' + (trunkX - R) + 'Q' + trunkX + ' ' + sy + ' ' + trunkX + ' ' + (sy - R) + 'V' + ys[ys.length - 1] });
      }
      block.bands.forEach(function (band) {
        var list = band.items.filter(function (it) {
          var dy = it.y - band.busY;
          return dy >= 8 && dy <= 700;
        }).sort(function (p, q) { return p.x - q.x; });
        if (!list.length) return;
        var endCx = num(list[list.length - 1].x + list[list.length - 1].w / 2);
        list.forEach(function (it, i) {
          var cx = num(it.x + it.w / 2), top = num(it.y);
          if (i === list.length - 1 && endCx > trunkX + R) {
            wires.push({ d: 'M' + trunkX + ' ' + band.busY + 'H' + (cx - R) + 'Q' + cx + ' ' + band.busY + ' ' + cx + ' ' + (band.busY + R) + 'V' + (top - 5) });
          } else {
            wires.push({ d: 'M' + cx + ' ' + band.busY + 'V' + (top - 5) });
          }
          arrow(cx, top - 1);
        });
      });
    });

    L.items.forEach(function (it) { // deeper relationships: parent bottom -> child top
      if (!it.parentId || it.depth < 2) return;
      var p = L.byId.get(it.parentId);
      if (!p) return;
      var px = num(p.x + p.w / 2), py = num(p.y + p.cardH);
      var cx = num(it.x + it.w / 2), top = num(it.y);
      var span = top - py;
      if (span < 10) return;
      var dx = Math.abs(cx - px);
      if (dx < 2 || span < 2 * R + 12) {
        wires.push({ d: 'M' + px + ' ' + py + 'V' + (top - 5) });
      } else {
        var r = Math.max(2, Math.min(R, Math.floor(dx / 2) - 1));
        var dir = cx > px ? 1 : -1;
        var mid = num(py + Math.min(ROW_GAP / 2, span / 2));
        wires.push({
          d: 'M' + px + ' ' + py + 'V' + (mid - r) + 'Q' + px + ' ' + mid + ' ' + num(px + dir * r) + ' ' + mid +
            'H' + num(cx - dir * r) + 'Q' + cx + ' ' + mid + ' ' + cx + ' ' + (mid + r) + 'V' + (top - 5)
        });
      }
      arrow(cx, top - 1);
    });
    return wires;
  }
  /* ================================= camera ================================= */

  function fitCamera(contentW, contentH, viewW, viewH, pads) {
    var p = Object.assign({ top: 24, right: 24, bottom: 24, left: 24 }, pads || {});
    var availW = Math.max(80, viewW - p.left - p.right);
    var availH = Math.max(80, viewH - p.top - p.bottom);
    var scale = Math.min(availW / Math.max(1, contentW), availH / Math.max(1, contentH), 1);
    return {
      scale: scale,
      x: Math.round(p.left + (availW - contentW * scale) / 2),
      y: Math.round(p.top + (availH - contentH * scale) / 2)
    };
  }

  function blocked(cam, items, chrome) {
    if (!items || !chrome || !chrome.length) return false;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      var r = { x: it.x * cam.scale + cam.x, y: it.y * cam.scale + cam.y, w: it.w * cam.scale, h: it.cardH * cam.scale };
      for (var j = 0; j < chrome.length; j++) {
        var c = chrome[j];
        if (r.x < c.x + c.w && c.x < r.x + r.w && r.y < c.y + c.h && c.y < r.y + r.h) return true;
      }
    }
    return false;
  }

  /* Largest fit that leaves the floating strip, toolbar and minimap uncovered. */
  function bestFit(contentW, contentH, viewW, viewH, items, chrome) {
    var best = null, clean = null;
    FIT_PADS.forEach(function (pads) {
      var cam = fitCamera(contentW, contentH, viewW, viewH, pads);
      if (!best || cam.scale > best.scale) best = cam;
      if (!blocked(cam, items, chrome) && (!clean || cam.scale > clean.scale)) clean = cam;
    });
    return clean || best;
  }

  function zoomAt(cam, cx, cy, next) {
    var s = clamp(next, ZOOM_MIN, ZOOM_MAX);
    var wx = (cx - cam.x) / cam.scale, wy = (cy - cam.y) / cam.scale;
    return { scale: s, x: cx - wx * s, y: cy - wy * s };
  }

  /* Sticky placement: first quadrant that fits the card, else the least overflow. */
  function placeNote(px, py, nw, nh, W, H) {
    var GAP = 12;
    var cands = [
      [px + GAP, py - nh - GAP],
      [px + GAP, py + GAP],
      [px - nw - GAP, py - nh - GAP],
      [px - nw - GAP, py + GAP]
    ];
    var best = cands[0], bestOver = Infinity;
    for (var i = 0; i < cands.length; i++) {
      var l = cands[i][0], t = cands[i][1];
      var over = Math.max(0, -l) + Math.max(0, l + nw - W) + Math.max(0, -t) + Math.max(0, t + nh - H);
      if (over === 0) { best = cands[i]; bestOver = 0; break; }
      if (over < bestOver) { best = cands[i]; bestOver = over; }
    }
    var left = best[0], top = best[1];
    left = nw <= W ? clamp(left, 0, W - nw) : (W - nw) / 2;
    top = nh <= H ? clamp(top, 0, H - nh) : (H - nh) / 2;
    return {
      left: left, top: top,
      ax: clamp(px, left, left + nw),
      ay: clamp(py, top, top + nh)
    };
  }

  /* ============================== frame parsing ============================== */

  function decodeEntities(text) {
    var named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return String(text).replace(/&(amp|lt|gt|quot|apos|nbsp|#(?:x[\da-f]+|\d+));/gi, function (match, name) {
      if (name.charAt(0) !== '#') return named[name.toLowerCase()] || match;
      var hex = name.charAt(1).toLowerCase() === 'x';
      var n = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
    }).trim();
  }

  /* Same rules as lib/frame.mjs, so offline imports match the server exactly. */
  function parseFrameMeta(id, html) {
    var text = String(html == null ? '' : html);
    /* Built from parts: a literal comment opener inside a script breaks the
       standalone snapshot when the runtime is inlined. */
    var strip = new RegExp('<' + '!--[\\s\\S]*?-->' + '|<(script|style)\\b[^>]*>[\\s\\S]*?<' + '\\/\\1\\s*>', 'gi');
    var head = text.slice(0, 65536).split(/<\/head\s*>|<body\b/i, 1)[0].replace(strip, '');
    var meta = new Map();
    var tags = head.match(/<meta\s+[^>]*>/gi) || [];
    for (var i = 0; i < tags.length; i++) {
      var data = new Map();
      var re = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
      var m;
      while ((m = re.exec(tags[i]))) {
        data.set(m[1].toLowerCase(), decodeEntities(m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4]));
      }
      var name = data.get('name');
      if (name && name.toLowerCase().indexOf('canvas-') === 0) {
        meta.set(name.toLowerCase().slice(7), data.get('content') || '');
      }
    }
    var size = function (key, fallback) {
      var n = Number(meta.get(key));
      return Number.isInteger(n) && n >= 100 && n <= 4096 ? n : fallback;
    };
    var titleMatch = head.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);
    var path = String(id);
    var slash = path.lastIndexOf('/');
    var base = path.slice(slash + 1);
    var dot = base.lastIndexOf('.');
    return {
      id: path,
      title: decodeEntities(titleMatch ? titleMatch[1] : '') || (dot > 0 ? base.slice(0, dot) : base),
      group: slash > 0 ? path.slice(0, slash) : '',
      html: text,
      width: size('width', 1280),
      height: size('height', 800),
      parent: meta.get('parent') || null,
      description: meta.get('description') || '',
      status: 'keep', x: null, y: null, notes: []
    };
  }

  var noteSeq = 0;
  function newNoteId() {
    noteSeq += 1;
    return 'n' + Date.now().toString(36) + noteSeq.toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function clamp01(v) {
    var n = Number(v);
    return Number.isFinite(n) ? clamp(n, 0, 1) : 0.5;
  }

  function normalizeFrame(raw, index) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var id = src.id == null ? 'frame-' + index : String(src.id);
    var notes = Array.isArray(src.notes) ? src.notes.map(function (n) {
      var note = n && typeof n === 'object' ? n : {};
      return {
        id: note.id ? String(note.id) : newNoteId(),
        x: clamp01(note.x), y: clamp01(note.y),
        text: String(note.text == null ? '' : note.text)
      };
    }).filter(function (n) { return n.text !== ''; }) : [];
    var pos = function (v) {
      if (v === null || v === undefined || v === '') return null;
      var n = Number(v);
      return Number.isFinite(n) ? n : null;
    };
    return {
      id: id,
      title: String(src.title == null || src.title === '' ? id : src.title),
      group: String(src.group == null ? '' : src.group),
      html: String(src.html == null ? '' : src.html),
      width: Number(src.width) > 0 ? Number(src.width) : 1280,
      height: Number(src.height) > 0 ? Number(src.height) : 800,
      parent: src.parent ? String(src.parent) : null,
      description: String(src.description == null ? '' : src.description),
      status: STATUSES.indexOf(src.status) >= 0 ? src.status : 'keep',
      x: pos(src.x), y: pos(src.y),
      notes: notes
    };
  }

  /* ============================ standalone export ============================ */

  function escapeForScript(json) {
    return String(json)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  /* Copy the pristine snapshot, swap the board JSON, escape every "<". */
  function serializeStandalone(template, board) {
    if (typeof template !== 'string') return null;
    var open = '<script id="canvas-data" type="application/json">';
    var close = '<' + '/script>';
    var i = template.indexOf(open);
    if (i < 0) return null;
    var j = template.indexOf(close, i + open.length);
    if (j < 0) return null;
    return template.slice(0, i + open.length) + escapeForScript(JSON.stringify(board)) + template.slice(j);
  }

  /* ================================ save queue =============================== */

  /*
   * One request at a time. Local edits stay in `dirty` until the server has
   * accepted them; a 409 reloads the board, rebases the pending changes on top
   * and retries, so neither the camera nor the edits are lost.
   */
  function createSaver(opts) {
    var dirty = new Map();
    var timer = null;
    var running = null;

    function mark(id, patch) {
      var cur = dirty.get(id) || {};
      Object.assign(cur, patch);
      dirty.set(id, cur);
      if (opts.auto === false) return;
      if (!timer) timer = setTimeout(function () { timer = null; flush(); }, 140);
    }
    function take() {
      var out = [];
      dirty.forEach(function (patch, id) { out.push(Object.assign({ id: id }, patch)); });
      dirty.clear();
      return out;
    }
    function restore(changes) {
      changes.forEach(function (c) {
        var patch = Object.assign({}, c);
        delete patch.id;
        dirty.set(c.id, Object.assign(patch, dirty.get(c.id) || {}));
      });
    }
    async function run() {
      var guard = 0;
      while (dirty.size && guard++ < 10) {
        var changes = take();
        var attempt = 0;
        var board = null;
        for (;;) {
          try {
            board = await opts.post({ revision: opts.getRevision(), changes: changes });
            break;
          } catch (err) {
            if (err && err.status === 409 && attempt++ < 2) {
              opts.onConflict(err);
              try {
                opts.apply(await opts.reload(), changes);
              } catch (reloadErr) {
                restore(changes);
                opts.onError(reloadErr);
                return false;
              }
              continue;
            }
            restore(changes);
            opts.onError(err);
            return false;
          }
        }
        opts.apply(board, null);
      }
      return true;
    }
    function flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!running) {
        running = run().then(function (ok) { running = null; return ok; },
          function (err) { running = null; throw err; });
      }
      return running;
    }
    return {
      dirty: dirty, mark: mark, flush: flush,
      isBusy: function () { return dirty.size > 0 || running !== null; }
    };
  }
  /* ================================== demo ================================== */

  var DEMO_LABELS = ['概览', '项目', '任务', '文档', '成员', '设置', '通知', '日历', '报告', '收藏', '归档', '帮助'];
  var DEMO_CSS = '*{box-sizing:border-box;margin:0;padding:0}' +
    'html,body{height:100%}' +
    'body{position:relative;font:12px/1.35 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1b1a18;background:#fff;padding:12px 10px}' +
    '.s{display:flex;align-items:center;gap:6px;height:26px;padding:0 8px;border:1px solid #e5e1d9;border-radius:7px;color:#a8a297;background:#fbfaf7}' +
    '.kbd{margin-left:auto;font:600 10px/1 inherit;border:1px solid #e5e1d9;border-radius:4px;padding:2px 4px;color:#a8a297;background:#fff}' +
    'h4{margin:12px 0 4px;padding:0 8px;font-size:10.5px;font-weight:600;letter-spacing:.06em;color:#a8a297}' +
    '.r{display:flex;align-items:center;gap:8px;height:28px;padding:0 8px;border-radius:7px;color:#3d3a35}' +
    '.r i{width:14px;height:14px;border-radius:4px;background:#dcd7cd;flex:none}' +
    '.r span{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}' +
    '.r em{font-style:normal;font-size:11px;color:#b6b0a6}' +
    '.on{background:#eef6f0;color:#14532d}' +
    '.on i{background:#2f9e5e}' +
    '.f{position:absolute;left:10px;right:10px;bottom:10px;display:flex;align-items:center;gap:8px;height:30px;padding:0 8px;border-top:1px solid #efebe4;color:#6b665e}' +
    '.f i{width:14px;height:14px;border-radius:50%;background:#dcd7cd}' +
    '.v-b .s{border-color:#1b1a18;color:#1b1a18}' +
    '.v-c .on{background:#1b1a18;color:#fff}' +
    '.v-c .on i{background:#fff}' +
    '.v-d .r{height:24px}' +
    '.v-e .s{position:absolute;left:10px;right:10px;bottom:10px}' +
    '.v-f .on{box-shadow:inset 2px 0 0 #2f9e5e;background:#f4f2ee;border-radius:0}' +
    '.v-g .r i{display:none}' +
    '.v-h .r{border-bottom:1px solid #f3f0ea;border-radius:0}';

  /* Demo markup only: never used for file names, titles or descriptions. */
  function demoAttr(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  }

  function sidebarDoc(o) {
    var rows = o.rows || 5;
    var html = [];
    for (var i = 0; i < rows; i++) {
      html.push('<div class="r' + (i === (o.active || 0) ? ' on' : '') + '"><i></i><span>' +
        DEMO_LABELS[i % DEMO_LABELS.length] + '</span>' + (i % 3 === 0 ? '<em>' + (12 - i) + '</em>' : '') + '</div>');
    }
    var search = o.search === false ? '' :
      '<div class="s"><span>' + (o.searchText || '搜索') + '</span>' + (o.kbd ? '<b class="kbd">⌘K</b>' : '') + '</div>';
    var head = o.head ? '<h4>' + demoAttr(o.head) + '</h4>' : '';
    var foot = o.foot ? '<div class="f"><i></i><span>' + demoAttr(o.foot) + '</span></div>' : '';
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>' + demoAttr(o.title) + '</title>' +
      (o.w ? '<meta name="canvas-width" content="' + o.w + '">' : '') +
      (o.h ? '<meta name="canvas-height" content="' + o.h + '">' : '') +
      (o.parent ? '<meta name="canvas-parent" content="' + demoAttr(o.parent) + '">' : '') +
      '<meta name="canvas-description" content="' + demoAttr(o.desc) + '">' +
      '<style>' + DEMO_CSS + '</style></head><body class="' + (o.variant || '') + '">' +
      (o.top || '') + search + head + html.join('') + foot + '</body></html>';
  }

  function demoBoard() {
    var files = [{
      id: 'base.html',
      html: sidebarDoc({
        title: '侧边栏（基准）', w: 320, h: 620,
        desc: '当前线上版本：搜索、列表与底部操作区，间距与字号以此为基准。',
        variant: '', rows: 11, active: 2, head: '工作区', foot: '设置与帮助'
      })
    }];
    var groups = [
      {
        dir: '01-搜索', w: 360, h: 200, rows: 4,
        items: [
          ['A', '顶部搜索框', '把搜索框放在列表上方，回车即筛选，键盘提示放在右侧不占行高。', 'v-a', { active: 1, kbd: true }],
          ['B', '快捷键唤起', '默认折叠搜索，按 ⌘K 唤起，列表保持完整高度，适合高频浏览。', 'v-b', { search: false, active: 0 }],
          ['C', '分组结果', '搜索结果按类型分组，命中项高亮，未命中组折叠，减少视线跳动。', 'v-c', { active: 2, searchText: '筛选文档' }],
          ['D', '底部搜索', '搜索框固定在侧栏底部，列表可滚动到底，筛选结果就地替换。', 'v-e', { active: 3 }]
        ]
      },
      {
        dir: '02-列表与图标', w: 360, h: 200, rows: 4,
        items: [
          ['A', '线性图标', '统一使用 16px 线性图标，图标与文字基线对齐，间距固定 8px。', 'v-a', { active: 1 }],
          ['B', '选中态描边', '选中项用左侧竖线加浅底色，不改变字重，避免整行重排。', 'v-f', { active: 1 }],
          ['C', '深色选中', '选中项改为深色胶囊，层级更明确，但与深色模式需要额外对照。', 'v-c', { active: 1 }],
          ['D', '紧凑密度', '行高从 32 降到 28，一屏多显示三行，适合小屏笔记本。', 'v-d', { active: 2, rows: 6 }]
        ]
      },
      {
        dir: '03-侧边栏整体', w: 360, h: 470, rows: 9,
        items: [
          ['A', '分组标题', '每组加小标题与计数，组间留白 12px，长列表更容易定位。', 'v-a', { active: 2, head: '工作区', foot: '设置与帮助', rows: 9 }],
          ['B', '顶部操作区', '把新建与筛选放在顶部，底部只留设置与帮助，主次更清楚。', 'v-b', { active: 3, head: '最近', foot: '设置与帮助', rows: 8 }],
          ['C', '图标加文字', '图标加文字并保留分组，适合新用户，但宽度占用更多。', 'v-c', { active: 4, head: '工作区', foot: '设置与帮助', rows: 9 }],
          ['D', '极简留白', '去掉图标只留文字，靠字重区分层级，最安静也最省空间。', 'v-g', { active: 1, head: '工作区', foot: '设置与帮助', rows: 10 }]
        ]
      }
    ];
    groups.forEach(function (g) {
      g.items.forEach(function (it) {
        var o = it[4] || {};
        o.title = it[1]; o.desc = it[2]; o.variant = it[3];
        o.w = g.w; o.h = g.h; o.parent = 'base.html';
        if (o.rows == null) o.rows = g.rows;
        files.push({ id: g.dir + '/' + it[0] + '.html', html: sidebarDoc(o) });
      });
    });

    var statuses = {
      '01-搜索/A.html': 'adopt',
      '02-列表与图标/B.html': 'adopt',
      '03-侧边栏整体/A.html': 'adopt',
      '02-列表与图标/C.html': 'reject'
    };
    var notes = {
      '01-搜索/A.html': [{ x: 0.72, y: 0.2, text: '这个方向好，键盘提示保留。' }],
      'base.html': [{ x: 0.34, y: 0.08, text: '基准版先不动，其余都对照它来比较间距。' }]
    };
    var frames = files.map(function (file) {
      var f = parseFrameMeta(file.id, file.html);
      f.status = statuses[file.id] || 'keep';
      f.notes = (notes[file.id] || []).map(function (n) {
        return { id: newNoteId(), x: n.x, y: n.y, text: n.text };
      });
      return f;
    });
    return { name: '侧边栏', revision: 'demo', frames: frames };
  }

  /* ============================== test surface ============================== */

  if (typeof document === 'undefined') {
    global.__CANVAS_INTERNALS__ = {
      computeLayout: computeLayout, computeWires: computeWires, displaySize: displaySize,
      splitGroup: splitGroup, fitCamera: fitCamera, bestFit: bestFit, zoomAt: zoomAt,
      placeNote: placeNote, parseFrameMeta: parseFrameMeta, normalizeFrame: normalizeFrame,
      escapeForScript: escapeForScript, serializeStandalone: serializeStandalone,
      createSaver: createSaver, newNoteId: newNoteId, demoBoard: demoBoard,
      constants: {
        PAD: PAD, GUTTER: GUTTER, ITEM_GAP: ITEM_GAP, ROW_GAP: ROW_GAP, BAR_H: BAR_H,
        DESC_H: DESC_H, DISPLAY_MAX_W: DISPLAY_MAX_W, DISPLAY_MAX_H: DISPLAY_MAX_H,
        ZOOM_MIN: ZOOM_MIN, ZOOM_MAX: ZOOM_MAX, FIT_PADS: FIT_PADS
      }
    };
    return;
  }

  /* ================================= runtime ================================ */

  var d = document;
  function $(id) { return d.getElementById(id); }
  function el(tag, cls, text) {
    var node = d.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  var SVGNS = 'http://www.w3.org/2000/svg';
  function svgEl(tag, attrs) {
    var node = d.createElementNS(SVGNS, tag);
    for (var k in attrs) node.setAttribute(k, attrs[k]);
    return node;
  }

  var STANDALONE = typeof global.__CANVAS__ === 'object' && global.__CANVAS__ !== null &&
    Array.isArray(global.__CANVAS__.frames);
  var DEMO = !STANDALONE && /(^|[?&#])demo\b/.test(String(location.search) + String(location.hash));

  var state = {
    board: { name: '画板', revision: '', frames: [] },
    boxes: new Map(),
    layout: null,
    camera: { x: 0, y: 0, scale: 1 },
    autoFit: true,
    interacting: null,
    placing: null,
    selected: null,
    conn: 'online',
    etag: null,
    error: null,
    spaceDown: false
  };
  var frameEls = new Map();
  var drag = null;
  var pointers = new Map();
  var pinch = null;
  var renderDeferred = false;
  var mountQueued = false;
  var mini = { s: 1, w: 0, h: 0 };

  var stage = $('stage'), world = $('world'), wiresEl = $('wires');
  var headsEl = $('heads'), framesEl = $('frames');
  var miniInner = $('mini-inner'), miniView = null;

  function find(id) {
    for (var i = 0; i < state.board.frames.length; i++) {
      if (state.board.frames[i].id === id) return state.board.frames[i];
    }
    return null;
  }
  function boxOf(id) { return state.boxes.get(id) || null; }

  /* --------------------------------- network -------------------------------- */

  function readError(res) {
    return res.text().then(function (text) {
      try {
        var j = JSON.parse(text);
        if (j && j.error) return String(j.error);
      } catch (e) { /* not JSON */ }
      return '请求失败（' + res.status + '）';
    });
  }
  function apiBoard() {
    var headers = { Accept: 'application/json' };
    if (state.etag) headers['If-None-Match'] = state.etag;
    return fetch('/api/board', { headers: headers }).then(function (res) {
      if (res.status === 304) return null;
      if (!res.ok) return readError(res).then(function (msg) { throw new Error(msg); });
      var etag = res.headers.get('etag');
      if (etag) state.etag = etag;
      return res.json();
    });
  }
  function apiPost(path, body) {
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      if (!res.ok) {
        return readError(res).then(function (msg) {
          var err = new Error(msg);
          err.status = res.status;
          throw err;
        });
      }
      return res.json();
    });
  }

  var saver = createSaver({
    post: function (payload) {
      if (STANDALONE || DEMO) return Promise.resolve(state.board);
      return apiPost('/api/update', payload);
    },
    reload: function () { return apiBoard(); },
    getRevision: function () { return state.board.revision; },
    apply: function (board, rebase) {
      if (!board || !Array.isArray(board.frames)) return;
      applyBoard(board, rebase);
    },
    onConflict: function () {
      showBanner('画板已被其他修改更新，已重新载入并保留你的改动。', '重新载入', function () { refresh(); });
    },
    onError: function (err) {
      setConn('offline');
      showBanner('保存未成功：' + (err && err.message ? err.message : '网络错误'), '重试', function () {
        hideBanner();
        saver.flush();
      });
    }
  });

  function setConn(next) {
    if (state.conn === next) return;
    state.conn = next;
    renderMode();
  }

  function refresh() {
    if (STANDALONE || DEMO) return Promise.resolve();
    return apiBoard().then(function (board) {
      setConn('online');
      if (!board) return;
      if (board.revision !== state.board.revision || board.frames.length !== state.board.frames.length) {
        applyBoard(board, null);
      }
    }).catch(function () { setConn('offline'); });
  }

  var pollTimer = null;
  var source = null;
  function startPolling() {
    if (pollTimer || STANDALONE || DEMO) return;
    pollTimer = setInterval(function () {
      if (document.hidden) return;
      if (!source || source.readyState !== 1) refresh();
    }, 3000);
  }
  function connectEvents() {
    if (STANDALONE || DEMO) return;
    if (typeof EventSource === 'undefined') { startPolling(); return; }
    try {
      source = new EventSource('/api/events');
      source.onopen = function () { setConn('online'); };
      source.onmessage = function (event) {
        var rev = String(event.data || '').trim();
        if (rev && rev !== state.board.revision) refresh();
      };
      source.onerror = function () { setConn('offline'); startPolling(); };
    } catch (e) {
      startPolling();
    }
  }

  /* ------------------------------- board state ------------------------------ */

  function applyBoard(board, rebase) {
    var frames = [];
    var seen = new Set();
    (board.frames || []).forEach(function (raw, i) {
      var f = normalizeFrame(raw, i);
      if (seen.has(f.id)) return;
      seen.add(f.id);
      frames.push(f);
    });
    state.board = {
      name: String(board.name == null || board.name === '' ? '画板' : board.name),
      revision: board.revision == null ? '' : String(board.revision),
      frames: frames
    };
    function patchInto(patch, id) {
      var f = find(id);
      if (!f) return;
      var copy = Object.assign({}, patch);
      delete copy.id;
      Object.assign(f, copy);
    }
    (rebase || []).forEach(function (c) { patchInto(c, c.id); });
    saver.dirty.forEach(function (patch, id) { patchInto(patch, id); });
    state.error = null;
    relayout();
    scheduleRender();
  }

  function relayout() {
    state.layout = computeLayout(state.board.frames);
    state.boxes = new Map();
    state.layout.items.forEach(function (it) { state.boxes.set(it.id, it); });
  }

  function commit(id, patch) {
    saver.mark(id, patch);
  }

  /* -------------------------------- rendering ------------------------------- */

  function scheduleRender() {
    if (drag && drag.moved) { renderDeferred = true; return; }
    render();
  }

  function render() {
    if (!state.layout) return;
    d.title = (state.board.name || '画板') + ' · HTML 画布';
    renderStrip();
    renderMode();
    renderHeads();
    renderFrames();
    renderWires();
    renderMini();
    applyCamera();
    renderEmpty();
  }

  function renderStrip() {
    $('strip-name').textContent = state.board.name || '画板';
    var counts = { adopt: 0, reject: 0, keep: 0 };
    state.board.frames.forEach(function (f) { counts[f.status] = (counts[f.status] || 0) + 1; });
    var host = $('strip-counts');
    host.textContent = '';
    [['adopt', '采用'], ['reject', '却下'], ['keep', '保留']].forEach(function (pair) {
      var wrap = el('span', 'count count-' + pair[0]);
      wrap.appendChild(el('i', 'dot'));
      wrap.appendChild(el('span', null, pair[1] + ' ' + counts[pair[0]]));
      host.appendChild(wrap);
    });
  }

  function renderMode() {
    var chip = $('strip-mode');
    var text = '';
    if (DEMO) text = '演示';
    else if (STANDALONE) text = '离线 · 修改需导出';
    else if (state.conn === 'offline') text = '连接中断 · 重试中';
    chip.textContent = text;
    chip.hidden = text === '';
  }

  function renderHeads() {
    headsEl.textContent = '';
    state.layout.heads.forEach(function (h) {
      var node = el('div', 'head');
      node.style.left = h.x + 'px';
      node.style.top = h.y + 'px';
      node.title = '聚焦此分组';
      node.appendChild(el('span', 'head-num', String(h.number)));
      node.appendChild(el('span', 'head-title', h.title));
      node.addEventListener('click', function () { focusBand(h.band); });
      headsEl.appendChild(node);
    });
  }

  function createFrame(f) {
    var root = el('article', 'frame');
    root.dataset.id = f.id;
    var bar = el('header', 'frame-bar');
    var title = el('span', 'frame-title');
    var badge = el('span', 'frame-badge', '基准');
    badge.hidden = true;
    var actions = el('div', 'frame-actions');
    var btns = {};
    [['adopt', '采用', '采用此版本'], ['reject', '却下', '却下此版本'], ['keep', '保留', '暂不决定']].forEach(function (spec) {
      var b = el('button', 'chip chip-' + spec[0], spec[1]);
      b.type = 'button';
      b.dataset.tip = spec[2];
      b.dataset.status = spec[0];
      btns[spec[0]] = b;
      actions.appendChild(b);
    });
    var noteBtn = el('button', 'chip chip-note', '批注');
    noteBtn.type = 'button';
    noteBtn.dataset.tip = '添加批注';
    actions.appendChild(noteBtn);
    bar.appendChild(title);
    bar.appendChild(badge);
    bar.appendChild(actions);

    var view = el('div', 'frame-view');
    var ifr = d.createElement('iframe');
    ifr.setAttribute('sandbox', 'allow-scripts');
    ifr.setAttribute('referrerpolicy', 'no-referrer');
    var live = el('button', 'live-chip', '交互中 · Esc 退出');
    live.type = 'button';
    view.appendChild(ifr);
    view.appendChild(live);

    var desc = el('p', 'frame-desc');
    var pins = el('div', 'pins');
    root.appendChild(bar);
    root.appendChild(view);
    root.appendChild(desc);
    root.appendChild(pins);

    actions.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('button') : null;
      if (!btn) return;
      var frame = find(f.id);
      if (!frame) return;
      if (btn === noteBtn) { beginPlacing(frame.id); return; }
      var status = btn.dataset.status;
      if (status && frame.status !== status) {
        frame.status = status;
        commit(frame.id, { status: status });
        scheduleRender();
      }
    });
    live.addEventListener('click', function (event) { event.stopPropagation(); setInteracting(null); });

    return {
      id: f.id, root: root, title: title, badge: badge, btns: btns, noteBtn: noteBtn,
      view: view, ifr: ifr, live: live, desc: desc, pins: pins,
      notes: [], mounted: false, srcdoc: null
    };
  }

  function mount(rec, f) {
    rec.ifr.setAttribute('srcdoc', f.html);
    rec.srcdoc = f.html;
    rec.mounted = true;
  }

  function updateFrame(rec, f, box) {
    rec.root.style.left = box.x + 'px';
    rec.root.style.top = box.y + 'px';
    rec.root.style.width = box.w + 'px';
    rec.view.style.height = box.h + 'px';
    rec.ifr.style.width = box.nw + 'px';
    rec.ifr.style.height = box.nh + 'px';
    rec.ifr.style.transform = 'scale(' + (box.w / box.nw) + ')';
    if (rec.title.textContent !== f.title) rec.title.textContent = f.title;
    rec.title.title = f.id;
    rec.ifr.setAttribute('title', '预览：' + f.title);
    rec.badge.hidden = !box.anchorId;
    rec.root.classList.toggle('is-anchor', !!box.anchorId);
    rec.root.classList.toggle('is-adopt', f.status === 'adopt');
    rec.root.classList.toggle('is-reject', f.status === 'reject');
    rec.root.classList.toggle('is-live', state.interacting === f.id);
    rec.root.classList.toggle('is-placing', state.placing === f.id);
    for (var key in rec.btns) {
      rec.btns[key].setAttribute('aria-pressed', f.status === key ? 'true' : 'false');
    }
    if (f.description) {
      if (rec.desc.textContent !== f.description) rec.desc.textContent = f.description;
      rec.desc.title = f.description;
      rec.desc.hidden = false;
    } else {
      rec.desc.textContent = '';
      rec.desc.hidden = true;
    }
    if (rec.mounted && rec.srcdoc !== f.html) mount(rec, f);
    renderNotes(rec, f, box);
  }

  function renderFrames() {
    var seen = new Set();
    state.board.frames.forEach(function (f) {
      var box = boxOf(f.id);
      if (!box) return;
      var rec = frameEls.get(f.id);
      if (!rec) {
        rec = createFrame(f);
        frameEls.set(f.id, rec);
        framesEl.appendChild(rec.root);
      }
      updateFrame(rec, f, box);
      seen.add(f.id);
    });
    frameEls.forEach(function (rec, id) {
      if (seen.has(id)) return;
      rec.root.remove();
      frameEls.delete(id);
    });
    if (state.interacting && !frameEls.has(state.interacting)) state.interacting = null;
    if (state.placing && !frameEls.has(state.placing)) state.placing = null;
    mountVisible();
  }

  function mountVisible() {
    if (!state.layout) return;
    var cam = state.camera;
    var vw = window.innerWidth, vh = window.innerHeight;
    var x0 = (0 - cam.x) / cam.scale - MOUNT_MARGIN;
    var y0 = (0 - cam.y) / cam.scale - MOUNT_MARGIN;
    var x1 = (vw - cam.x) / cam.scale + MOUNT_MARGIN;
    var y1 = (vh - cam.y) / cam.scale + MOUNT_MARGIN;
    state.board.frames.forEach(function (f) {
      var b = boxOf(f.id);
      var rec = frameEls.get(f.id);
      if (!b || !rec || rec.mounted) return;
      if (b.x + b.w < x0 || b.x > x1 || b.y + b.cardH < y0 || b.y > y1) return;
      mount(rec, f);
    });
  }
  function mountSoon() {
    if (mountQueued) return;
    mountQueued = true;
    requestAnimationFrame(function () { mountQueued = false; mountVisible(); });
  }

  function renderWires() {
    var L = state.layout;
    wiresEl.textContent = '';
    wiresEl.setAttribute('width', L.width);
    wiresEl.setAttribute('height', L.height);
    wiresEl.setAttribute('viewBox', '0 0 ' + L.width + ' ' + L.height);
    L.wires.forEach(function (w) {
      if (w.arrow) {
        var cx = w.arrow[0], cy = w.arrow[1];
        wiresEl.appendChild(svgEl('path', {
          'class': 'arrow',
          d: 'M' + (cx - 3.4) + ' ' + (cy - 6.8) + 'L' + cx + ' ' + cy + 'L' + (cx + 3.4) + ' ' + (cy - 6.8) + 'Z'
        }));
      } else {
        wiresEl.appendChild(svgEl('path', { d: w.d }));
      }
    });
  }
  /* ---------------------------------- notes --------------------------------- */

  function renderNotes(rec, f, box) {
    rec.pins.textContent = '';
    rec.notes = [];
    if (!f.notes.length) return;
    f.notes.forEach(function (n) {
      var pin = el('button', 'pin');
      pin.type = 'button';
      pin.setAttribute('aria-label', '批注');
      pin.dataset.tip = '批注';
      var leader = el('i', 'note-leader');
      var note = el('div', 'note');
      var text = el('p', 'note-text', n.text);
      var tools = el('div', 'note-tools');
      var edit = el('button', 'note-tool', '编辑');
      edit.type = 'button';
      var del = el('button', 'note-tool', '删除');
      del.type = 'button';
      tools.appendChild(edit);
      tools.appendChild(del);
      note.appendChild(text);
      note.appendChild(tools);
      var selected = !!state.selected && state.selected.noteId === n.id && state.selected.frameId === f.id;
      note.classList.toggle('is-selected', selected);
      note.dataset.noteId = n.id;
      pin.dataset.noteId = n.id;
      pin.addEventListener('click', function (event) {
        event.stopPropagation();
        selectNote(f.id, n.id);
      });
      edit.addEventListener('click', function (event) { event.stopPropagation(); editNote(f, n, note, text); });
      del.addEventListener('click', function (event) { event.stopPropagation(); deleteNote(f, n); });
      rec.pins.appendChild(leader);
      rec.pins.appendChild(pin);
      rec.pins.appendChild(note);
      rec.notes.push({ n: n, pin: pin, note: note, leader: leader });
    });
    placeNotes(rec, box);
  }

  function placeNotes(rec, box) {
    rec.notes.forEach(function (item) {
      var px = item.n.x * box.w, py = item.n.y * box.h + box.barH;
      item.pin.style.left = px + 'px';
      item.pin.style.top = py + 'px';
      item.leader.style.left = px + 'px';
      item.leader.style.top = py + 'px';
      var nw = item.note.offsetWidth, nh = item.note.offsetHeight;
      var pos = placeNote(px, py, nw, nh, box.w, box.cardH);
      item.note.style.left = pos.left + 'px';
      item.note.style.top = pos.top + 'px';
      var dx = pos.ax - px, dy = pos.ay - py;
      var len = Math.sqrt(dx * dx + dy * dy);
      item.leader.style.width = len + 'px';
      item.leader.style.transform = 'rotate(' + Math.atan2(dy, dx) + 'rad)';
      item.leader.style.display = len < 3 ? 'none' : '';
    });
  }

  function commitNotes(f) {
    commit(f.id, { notes: f.notes.map(function (n) { return { id: n.id, x: n.x, y: n.y, text: n.text }; }) });
  }

  function selectNote(frameId, noteId) {
    state.selected = frameId && noteId ? { frameId: frameId, noteId: noteId } : null;
    frameEls.forEach(function (rec) {
      rec.notes.forEach(function (item) {
        item.note.classList.toggle('is-selected',
          !!state.selected && state.selected.frameId === rec.id && state.selected.noteId === item.n.id);
      });
    });
  }

  function deleteNote(f, n) {
    f.notes = f.notes.filter(function (x) { return x !== n; });
    if (state.selected && state.selected.noteId === n.id) state.selected = null;
    commitNotes(f);
    scheduleRender();
  }

  function editNote(f, n, noteEl, textEl) {
    var isNew = n.text === '';
    var ta = el('textarea', 'note-input');
    ta.value = n.text;
    ta.rows = 3;
    ta.setAttribute('aria-label', '批注内容');
    noteEl.replaceChild(ta, textEl);
    var done = false;
    function finish(save) {
      if (done) return;
      done = true;
      var value = ta.value.trim();
      if (isNew && !value) { deleteNote(f, n); return; }
      if (save && value && value !== n.text) { n.text = value; commitNotes(f); }
      scheduleRender();
    }
    ta.addEventListener('keydown', function (event) {
      event.stopPropagation();
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    ta.addEventListener('blur', function () { finish(true); });
    ta.addEventListener('pointerdown', function (event) { event.stopPropagation(); });
    ta.focus();
    ta.select();
  }

  function beginPlacing(frameId) {
    state.placing = frameId;
    state.selected = null;
    setInteracting(null);
    frameEls.forEach(function (rec, id) { rec.root.classList.toggle('is-placing', id === frameId); });
    d.body.classList.add('is-placing');
  }
  function endPlacing() {
    state.placing = null;
    frameEls.forEach(function (rec) { rec.root.classList.remove('is-placing'); });
    d.body.classList.remove('is-placing');
  }

  function addNoteAt(frame, clientX, clientY) {
    var rec = frameEls.get(frame.id);
    if (!rec) return;
    var rect = rec.view.getBoundingClientRect();
    var note = {
      id: newNoteId(),
      x: clamp((clientX - rect.left) / Math.max(1, rect.width), 0, 1),
      y: clamp((clientY - rect.top) / Math.max(1, rect.height), 0, 1),
      text: ''
    };
    frame.notes.push(note);
    endPlacing();
    commitNotes(frame);
    scheduleRender();
    var item = rec.notes.filter(function (x) { return x.n === note; })[0];
    if (item) {
      selectNote(frame.id, note.id);
      editNote(frame, note, item.note, item.note.querySelector('.note-text'));
    }
  }

  /* ------------------------------ interactions ------------------------------ */

  function setInteracting(id) {
    if (state.interacting && frameEls.has(state.interacting)) {
      frameEls.get(state.interacting).root.classList.remove('is-live');
    }
    state.interacting = id || null;
    if (!id) return;
    var rec = frameEls.get(id);
    var f = find(id);
    if (!rec || !f) { state.interacting = null; return; }
    if (!rec.mounted) mount(rec, f);
    rec.root.classList.add('is-live');
  }

  function setCamera(cam) {
    state.camera = cam;
    applyCamera();
  }

  function applyCamera() {
    var cam = state.camera;
    world.style.transform = 'translate(' + num(cam.x) + 'px,' + num(cam.y) + 'px) scale(' + cam.scale + ')';
    var gap = Math.max(18, 26 * cam.scale);
    stage.style.setProperty('--dot-gap', num(gap) + 'px');
    stage.style.setProperty('--dot-r', num(clamp(1.1 * cam.scale, 0.7, 1.3)) + 'px');
    stage.style.setProperty('--dot-x', num(cam.x % gap) + 'px');
    stage.style.setProperty('--dot-y', num(cam.y % gap) + 'px');
    $('zoom-label').textContent = Math.round(cam.scale * 100) + '%';
    updateMiniView();
    mountSoon();
  }

  function chromeRects() {
    var out = [];
    ['strip', 'toolbar', 'minimap'].forEach(function (id) {
      var node = $(id);
      if (!node) return;
      var r = node.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    });
    return out;
  }

  function fitAll() {
    if (!state.layout) return;
    state.camera = bestFit(state.layout.width, state.layout.height, window.innerWidth, window.innerHeight,
      state.layout.items, chromeRects());
    state.autoFit = true;
    applyCamera();
  }

  function focusBand(band) {
    var w = band.x1 - band.x0, h = band.bottom - band.top;
    var cam = fitCamera(w, h, window.innerWidth, window.innerHeight, { top: 62, right: 24, bottom: 56, left: 24 });
    state.camera = {
      scale: clamp(cam.scale, ZOOM_MIN, 1),
      x: Math.round(window.innerWidth / 2 - (band.x0 + w / 2) * cam.scale),
      y: Math.round(window.innerHeight / 2 - (band.top + h / 2) * cam.scale)
    };
    state.autoFit = false;
    applyCamera();
  }

  function zoomBy(factor) {
    var cam = state.camera;
    state.autoFit = false;
    setCamera(zoomAt(cam, window.innerWidth / 2, window.innerHeight / 2, cam.scale * factor));
  }

  function resetLayout() {
    state.board.frames.forEach(function (f) {
      if (f.x !== null || f.y !== null) { f.x = null; f.y = null; commit(f.id, { x: null, y: null }); }
    });
    relayout();
    scheduleRender();
    fitAll();
    toast('已恢复自动布局');
  }

  /* -------------------------------- minimap --------------------------------- */

  function renderMini() {
    var L = state.layout;
    var s = Math.min(196 / Math.max(1, L.width), 128 / Math.max(1, L.height));
    mini = { s: s, w: Math.max(24, Math.round(L.width * s)), h: Math.max(24, Math.round(L.height * s)) };
    miniInner.style.width = mini.w + 'px';
    miniInner.style.height = mini.h + 'px';
    miniInner.textContent = '';
    L.items.forEach(function (it) {
      var node = el('div', 'mini-frame');
      var f = find(it.id);
      if (it.anchorId) node.classList.add('is-anchor');
      if (f && f.status === 'adopt') node.classList.add('is-adopt');
      if (f && f.status === 'reject') node.classList.add('is-reject');
      node.style.left = num(it.x * s) + 'px';
      node.style.top = num(it.y * s) + 'px';
      node.style.width = Math.max(2, num(it.w * s)) + 'px';
      node.style.height = Math.max(2, num(it.cardH * s)) + 'px';
      miniInner.appendChild(node);
    });
    miniView = el('div', 'mini-view');
    miniInner.appendChild(miniView);
    updateMiniView();
  }

  function updateMiniView() {
    if (!miniView) return;
    var cam = state.camera;
    var vw = window.innerWidth, vh = window.innerHeight;
    miniView.style.left = num(((0 - cam.x) / cam.scale) * mini.s) + 'px';
    miniView.style.top = num(((0 - cam.y) / cam.scale) * mini.s) + 'px';
    miniView.style.width = num((vw / cam.scale) * mini.s) + 'px';
    miniView.style.height = num((vh / cam.scale) * mini.s) + 'px';
  }

  function miniJump(event) {
    var rect = miniInner.getBoundingClientRect();
    var wx = (event.clientX - rect.left) / mini.s;
    var wy = (event.clientY - rect.top) / mini.s;
    state.camera = {
      scale: state.camera.scale,
      x: window.innerWidth / 2 - wx * state.camera.scale,
      y: window.innerHeight / 2 - wy * state.camera.scale
    };
    state.autoFit = false;
    applyCamera();
  }

  /* ------------------------------ empty states ------------------------------ */

  function renderEmpty() {
    var box = $('empty');
    var title = $('empty-title'), text = $('empty-text');
    var retry = $('empty-retry'), importBtn = $('empty-import');
    if (state.error) {
      title.textContent = '无法读取画板';
      text.textContent = state.error;
      retry.hidden = false;
      importBtn.hidden = true;
      box.hidden = false;
    } else if (!state.board.frames.length) {
      title.textContent = '这个目录还没有 HTML 文件';
      text.textContent = '把 .html 文件拖进来，或点击下方按钮导入。';
      retry.hidden = true;
      importBtn.hidden = false;
      box.hidden = false;
    } else {
      box.hidden = true;
    }
  }

  var toastTimer = null;
  function toast(message) {
    var node = $('toast');
    node.textContent = message;
    node.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.classList.remove('is-on'); }, 3400);
  }

  function showBanner(message, action, handler) {
    var banner = $('banner');
    $('banner-text').textContent = message;
    var btn = $('banner-action');
    btn.textContent = action;
    btn.onclick = handler;
    banner.hidden = false;
  }
  function hideBanner() { $('banner').hidden = true; }

  /* ----------------------------- import / export ---------------------------- */

  function readFiles(list) {
    var files = Array.prototype.slice.call(list || []).filter(function (f) {
      return /\.html?$/i.test(f.name);
    });
    return Promise.all(files.map(function (f) {
      return f.text().then(function (html) { return { name: f.name, html: html }; });
    }));
  }

  function importFiles(list) {
    return readFiles(list).then(function (files) {
      if (!files.length) { toast('没有可导入的 .html 文件'); return; }
      var usable = files.filter(function (f) {
        return f.html.slice(0, 100).indexOf('html-canvas:standalone') < 0;
      });
      if (usable.length !== files.length) toast('已跳过导出的快照文件');
      if (!usable.length) return;
      if (STANDALONE || DEMO) { importLocal(usable); return; }
      return apiPost('/api/import', { files: usable }).then(function (board) {
        applyBoard(board, null);
        setConn('online');
        toast('已导入 ' + usable.length + ' 个文件');
      }).catch(function (err) {
        toast('导入失败：' + (err && err.message ? err.message : '未知错误'));
      });
    }).catch(function () { toast('读取文件失败'); });
  }

  function importLocal(files) {
    var added = 0, skipped = 0;
    var frames = state.board.frames.slice();
    files.forEach(function (file) {
      if (find(file.name)) { skipped++; return; }
      var f = parseFrameMeta(file.name, file.html);
      if (f.parent && !find(f.parent)) f.parent = null;
      frames.push(f);
      added++;
    });
    state.board = Object.assign({}, state.board, { frames: frames });
    relayout();
    scheduleRender();
    toast(skipped ? '已导入 ' + added + ' 个，跳过 ' + skipped + ' 个同名文件' : '已导入 ' + added + ' 个文件');
  }

  function safeFileName(name) {
    var out = String(name || 'canvas').replace(/[\\/:*?"<>|]/g, '-').trim();
    return out || 'canvas';
  }

  function exportBoard() {
    return Promise.resolve(saver.flush()).then(function () {
      if (STANDALONE || DEMO) { downloadSnapshot(); return; }
      var a = el('a');
      a.href = '/api/export';
      a.rel = 'noopener';
      d.body.appendChild(a);
      a.click();
      a.remove();
    });
  }

  function downloadSnapshot() {
    var html = serializeStandalone(global.__CANVAS_TEMPLATE__, state.board);
    if (!html) { toast('这个页面没有快照模板，无法导出'); return; }
    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = el('a');
    a.href = url;
    a.download = safeFileName(state.board.name) + '-canvas.html';
    d.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    toast('已导出包含当前修改的快照');
  }

  /* -------------------------------- pointers -------------------------------- */

  function targetFrame(node) {
    return node && node.closest ? node.closest('.frame') : null;
  }

  function onPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) { startPinch(); return; }
    if (pointers.size > 2) return;

    var target = event.target;
    if (target.closest && target.closest('button, input, textarea, a')) {
      if (state.interacting) setInteracting(null);
      return;
    }
    var frameEl = targetFrame(target);
    if (state.interacting && (!frameEl || frameEl.dataset.id !== state.interacting)) setInteracting(null);
    if (frameEl && frameEl.classList.contains('is-live')) return;

    if (state.placing && frameEl && frameEl.dataset.id === state.placing) {
      var placingFrame = find(state.placing);
      if (placingFrame && target.closest('.frame-view')) {
        event.preventDefault();
        addNoteAt(placingFrame, event.clientX, event.clientY);
        return;
      }
    }

    var start = { x: event.clientX, y: event.clientY };
    if (state.spaceDown || !frameEl) {
      drag = { kind: 'pan', start: start, cam: Object.assign({}, state.camera), moved: false };
    } else {
      var id = frameEl.dataset.id;
      var b = boxOf(id);
      var noteEl = target.closest('.note');
      var pinEl = target.closest('.pin');
      if (pinEl) { selectNote(id, pinEl.dataset.noteId); return; }
      if (noteEl) {
        var f = find(id);
        var n = f && f.notes.filter(function (x) { return x.id === noteEl.dataset.noteId; })[0];
        if (!n) return;
        selectNote(id, n.id);
        drag = { kind: 'note', id: id, note: n, box: b, start: start, ox: n.x, oy: n.y, moved: false };
      } else if (b) {
        drag = { kind: 'frame', id: id, box: b, start: start, ox: b.x, oy: b.y, moved: false, rec: frameEls.get(id) };
      } else {
        return;
      }
    }
    try { stage.setPointerCapture(event.pointerId); } catch (e) { /* synthetic events */ }
    event.preventDefault();
  }

  function startPinch() {
    var list = Array.from(pointers.values());
    if (list.length < 2) return;
    drag = null;
    pinch = {
      dist: Math.max(1, Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y)),
      scale: state.camera.scale,
      cx: (list[0].x + list[1].x) / 2,
      cy: (list[0].y + list[1].y) / 2
    };
  }

  function onPointerMove(event) {
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch && pointers.size >= 2) {
      var list = Array.from(pointers.values());
      var dist = Math.max(1, Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y));
      var cx = (list[0].x + list[1].x) / 2, cy = (list[0].y + list[1].y) / 2;
      var cam = zoomAt(state.camera, pinch.cx, pinch.cy, pinch.scale * (dist / pinch.dist));
      cam.x += cx - pinch.cx;
      cam.y += cy - pinch.cy;
      state.autoFit = false;
      setCamera(cam);
      return;
    }
    if (!drag) return;
    var dx = event.clientX - drag.start.x, dy = event.clientY - drag.start.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (!drag.moved) { drag.moved = true; d.body.classList.add('is-dragging'); }
    if (drag.kind === 'pan') {
      state.autoFit = false;
      setCamera({ scale: drag.cam.scale, x: drag.cam.x + dx, y: drag.cam.y + dy });
    } else if (drag.kind === 'frame') {
      var s = state.camera.scale;
      drag.box.x = Math.round(drag.ox + dx / s);
      drag.box.y = Math.round(drag.oy + dy / s);
      drag.rec.root.style.left = drag.box.x + 'px';
      drag.rec.root.style.top = drag.box.y + 'px';
      state.layout.wires = computeWires(state.layout);
      renderWires();
      renderMini();
    } else if (drag.kind === 'note') {
      var scale = state.camera.scale;
      drag.note.x = clamp(drag.ox + dx / scale / drag.box.w, 0, 1);
      drag.note.y = clamp(drag.oy + dy / scale / drag.box.h, 0, 1);
      var rec = frameEls.get(drag.id);
      if (rec) placeNotes(rec, drag.box);
    }
  }

  function onPointerUp(event) {
    pointers.delete(event.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!drag) return;
    var current = drag;
    drag = null;
    d.body.classList.remove('is-dragging');
    try { stage.releasePointerCapture(event.pointerId); } catch (e) { /* not captured */ }
    if (current.moved && current.kind === 'frame') {
      var f = find(current.id);
      if (f) { f.x = current.box.x; f.y = current.box.y; commit(f.id, { x: f.x, y: f.y }); }
      relayout();
      render();
    } else if (current.moved && current.kind === 'note') {
      var frame = find(current.id);
      if (frame) commitNotes(frame);
      render();
    }
    if (renderDeferred) { renderDeferred = false; render(); }
  }

  function onDoubleClick(event) {
    var frameEl = targetFrame(event.target);
    if (!frameEl || !event.target.closest('.frame-view')) return;
    if (event.target.closest('.note, .pin')) return;
    if (state.placing) { endPlacing(); return; }
    selectNote(null, null);
    setInteracting(state.interacting === frameEl.dataset.id ? null : frameEl.dataset.id);
  }

  function onWheel(event) {
    event.preventDefault();
    var cam = state.camera;
    state.autoFit = false;
    if (event.shiftKey) {
      setCamera({ scale: cam.scale, x: cam.x - (event.deltaX || event.deltaY), y: cam.y });
      return;
    }
    var delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
    if (event.ctrlKey || event.metaKey) delta *= 1.6;
    var factor = clamp(Math.exp(-delta * 0.0016), 0.5, 2);
    setCamera(zoomAt(cam, event.clientX, event.clientY, cam.scale * factor));
  }

  function onKeyDown(event) {
    var tag = event.target && event.target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (event.key === 'Escape') {
      if (state.placing) endPlacing();
      else if (state.interacting) setInteracting(null);
      else if (state.selected) selectNote(null, null);
      return;
    }
    if (event.key === ' ' && !event.repeat &&
        !(event.target && event.target.closest && event.target.closest('button, input, textarea, a'))) {
      state.spaceDown = true;
      d.body.classList.add('is-panning');
      event.preventDefault();
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && state.selected) {
      var f = find(state.selected.frameId);
      var n = f && f.notes.filter(function (x) { return x.id === state.selected.noteId; })[0];
      if (f && n) { event.preventDefault(); deleteNote(f, n); }
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'f' || event.key === '0') fitAll();
    else if (event.key === '1') {
      state.autoFit = false;
      setCamera(zoomAt(state.camera, window.innerWidth / 2, window.innerHeight / 2, 1));
    } else if (event.key === '=' || event.key === '+') zoomBy(1.2);
    else if (event.key === '-' || event.key === '_') zoomBy(1 / 1.2);
  }
  function onKeyUp(event) {
    if (event.key === ' ') { state.spaceDown = false; d.body.classList.remove('is-panning'); }
  }

  /* ---------------------------------- boot ---------------------------------- */

  function hasFiles(event) {
    var types = event.dataTransfer && event.dataTransfer.types;
    return !!types && Array.prototype.indexOf.call(types, 'Files') >= 0;
  }

  function bind() {
    stage.addEventListener('pointerdown', onPointerDown);
    stage.addEventListener('pointermove', onPointerMove);
    stage.addEventListener('pointerup', onPointerUp);
    stage.addEventListener('pointercancel', onPointerUp);
    stage.addEventListener('dblclick', onDoubleClick);
    stage.addEventListener('wheel', onWheel, { passive: false });
    d.addEventListener('keydown', onKeyDown);
    d.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', function () {
      state.spaceDown = false;
      d.body.classList.remove('is-panning');
    });
    window.addEventListener('resize', function () {
      if (state.autoFit) fitAll(); else applyCamera();
    });

    $('zoom-in').addEventListener('click', function () { zoomBy(1.25); });
    $('zoom-out').addEventListener('click', function () { zoomBy(1 / 1.25); });
    $('zoom-label').addEventListener('click', function () {
      state.autoFit = false;
      setCamera(zoomAt(state.camera, window.innerWidth / 2, window.innerHeight / 2, 1));
    });
    $('tool-fit').addEventListener('click', fitAll);
    $('tool-reset').addEventListener('click', resetLayout);
    $('tool-import').addEventListener('click', function () { $('picker').click(); });
    $('tool-export').addEventListener('click', exportBoard);
    $('tool-help').addEventListener('click', function () {
      var pop = $('help');
      pop.hidden = !pop.hidden;
      $('tool-help').setAttribute('aria-expanded', pop.hidden ? 'false' : 'true');
    });
    $('picker').addEventListener('change', function (event) {
      importFiles(event.target.files);
      event.target.value = '';
    });
    $('empty-import').addEventListener('click', function () { $('picker').click(); });
    $('empty-retry').addEventListener('click', function () {
      state.error = null;
      renderEmpty();
      refresh().then(function () { if (!state.error) fitAll(); });
    });

    miniInner.addEventListener('pointerdown', function (event) {
      event.preventDefault();
      miniJump(event);
      try { miniInner.setPointerCapture(event.pointerId); } catch (e) { /* ignore */ }
    });
    miniInner.addEventListener('pointermove', function (event) {
      if (event.buttons) miniJump(event);
    });

    window.addEventListener('dragover', function (event) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      $('drop').hidden = false;
    });
    window.addEventListener('dragleave', function (event) {
      if (event.relatedTarget) return;
      $('drop').hidden = true;
    });
    window.addEventListener('drop', function (event) {
      $('drop').hidden = true;
      if (!hasFiles(event)) return;
      event.preventDefault();
      importFiles(event.dataTransfer.files);
    });
  }

  function boot() {
    bind();
    if (DEMO) {
      applyBoard(demoBoard(), null);
      fitAll();
      return;
    }
    if (STANDALONE) {
      applyBoard(global.__CANVAS__, null);
      fitAll();
      return;
    }
    apiBoard().then(function (board) {
      if (board) applyBoard(board, null);
      else { state.layout = computeLayout([]); render(); }
      fitAll();
      connectEvents();
    }).catch(function (err) {
      state.error = err && err.message ? err.message : '无法连接本地服务';
      state.layout = computeLayout([]);
      render();
      connectEvents();
    });
  }

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', boot);
  else boot();
})(typeof globalThis !== 'undefined' ? globalThis : this);
