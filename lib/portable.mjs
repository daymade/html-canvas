import { readFile } from 'node:fs/promises';
import { marker } from './frame.mjs';

const read = file => readFile(new URL('../web/' + file, import.meta.url), 'utf8');

export async function buildPortable(board) {
  const [page, css, js] = await Promise.all(['index.html', 'style.css', 'app.js'].map(read));
  const data = JSON.stringify(board).replaceAll('<', '\\u003c');
  const boot = `<script id="canvas-data" type="application/json">${data}</script>
<script>window.__CANVAS__=JSON.parse(document.getElementById('canvas-data').textContent);</script>
<script id="canvas-runtime">${js}</script>`;
  if (!page.includes('<link rel="stylesheet" href="style.css">') || !page.includes('<script src="app.js"></script>')) {
    throw new Error('Viewer template is missing a stylesheet or runtime');
  }
  return page.replace(/<!doctype html>/i, '<!doctype html>' + marker)
    .replace('<link rel="stylesheet" href="style.css">', () => '<style>' + css + '</style>')
    .replace('<script src="app.js"></script>', () => boot.replace('<script id="canvas-runtime">', '<script id="canvas-runtime">window.__CANVAS_TEMPLATE__="<!doctype html>' + marker + '"+document.documentElement.outerHTML;\n'));
}
