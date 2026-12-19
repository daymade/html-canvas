// The demo writes ordinary, editable HTML to a new directory.
// Keep shared styles here so a theme change doesn't require editing 13 copies.
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const options = [
  ['01-查找页面', 208, [
    ['A · 简洁搜索', '搜索入口和列表对齐，留出更多空间展示常用页面。'],
    ['B · 常驻快捷键', '输入前就能看到快捷键，鼠标和键盘用户都能快速开始。'],
    ['C · 底线输入框', '用一条细线划分搜索和列表，减少侧边栏里的色块。'],
    ['D · 居中搜索', '将搜索做成独立按钮，突出入口，但会打断左侧的阅读动线。'],
  ]],
  ['02-列表与图标', 208, [
    ['A · 左侧标线', '保留一条细线表示当前页，长列表里能快速找回位置。'],
    ['B · 柔和圆角', '浅绿底色覆盖整行，保留图标和条目数量，便于扫读。'],
    ['C · 反色选中', '当前页最醒目，其他条目的视觉权重随之降低。'],
    ['D · 仅强调图标', '只给图标和文字上色，减少重复的视觉分隔。'],
  ]],
  ['03-整体侧边栏', 492, [
    ['A · 暖色纸张', '用米色拉近阅读距离，更适合以文字为主的工作区。'],
    ['B · 双栏导航', '工具集中在左侧竖栏，右侧保留当前项目的完整目录。'],
    ['C · 无边界列表', '减去卡片外框，把空间留给长标题和多级目录。'],
    ['D · 浮动面板', '浮动白色面板区分导航和编辑区，延续浅绿色的选中态。'],
  ]],
];

const paths = {
  arrow: 'm8 10 4 4 4-4',
  panel: 'M3 4h18v16H3zM9 4v16',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  home: 'm3 10 9-7 9 7v10H3zM9 20v-7h6v7',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  pages: 'M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h4',
  folder: 'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2z',
  layers: 'm12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  chat: 'M6 3h12q3 0 3 3v9a3 3 0 0 1-3 3H9l-6 4V6a3 3 0 0 1 3-3Zm1 6h10M7 13h6',
  pen: 'M4 20l1-5L17 3l4 4L9 19zM14 6l4 4M3 21h18',
  check: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0Zm5 0 3 3 5-6',
  clock: 'M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0ZM12 6v6l4 2',
  star: 'm12 2 3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z',
  inbox: 'M2 14 5 5h14l3 9v5H2zM2 14h6l2 2h4l2-2h6',
  mountain: 'M2 18 9 6l4 7 3-5 6 10Z',
};

function icon(key) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[key]}"/></svg>`;
}

const pages = [
  ['home', '工作台'], ['inbox', '收件箱', 3], ['book', '团队手册'],
  ['folder', '产品迭代', 12], ['layers', '设计系统', 8],
  ['grid', '界面设计评审', 24], ['check', '本周任务', 6],
  ['chat', '用户访谈', 9], ['pen', '研究笔记'], ['clock', '会议记录'],
  ['star', '灵感收藏'], ['pages', '归档'],
];

function list(group, variant) {
  const entries = group === 1 ? pages.slice(0, 4) : group === 2 ? pages.slice(2, 8) : pages;
  return entries.map(([key, label, count]) => {
    const active = key === 'grid' ? 'aria-current="page"' : '';
    const heading = group === 1 || group === 2 ? '' : key === 'folder' ? '<h2>项目空间</h2>' :
      key === 'pen' ? '<h2>我的资料</h2>' : '';
    const counter = count && !(group === 2 && variant === 3) ? `<small>${count}</small>` : '';
    return `${heading}<button class="row" ${active}>${icon(key)}${label}${counter}</button>`;
  }).join('\n');
}

const css = `
* { box-sizing: border-box }
body { margin:0; color:#333531; font:14px -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif; background:#f4f3ee; padding:12px 16px }
svg { width:17px; height:17px; stroke:currentColor; stroke-width:1.65; fill:none; stroke-linecap:round; stroke-linejoin:round; flex:none }
header, label, button { display:flex; align-items:center; gap:10px }
header { height:36px; font-size:16px; font-weight:620; margin:0 8px 7px }
header svg:last-child { margin-left:auto; opacity:.64 }
.logo { background:#304c42; color:white; width:22px; height:22px; display:grid; place-items:center; border-radius:6px }
.logo svg { width:18px; height:18px; stroke-width:2 }
label { height:34px; margin:0 0 8px; border-radius:7px; padding:0 10px; background:#e9e8e2; color:#66675f; cursor:text }
input { min-width:0; width:100%; color:#222; background:transparent; border:0; outline:none; font:inherit }
label:focus-within { outline:1.5px solid #3e7965 }
kbd { flex:none; padding:1px 4px; font:12px system-ui; border:1px solid #0002; border-radius:4px; background:#fff9 }
button { border:none; background:none; color:inherit; width:100%; font:inherit; line-height:1; cursor:pointer; border-radius:5px; height:30px; padding:0 10px; position:relative }
button:hover { background:#00000009 }
button[aria-current] { color:#22573f; background:#d9e9dd; font-weight:600 }
small { font-size:12px; margin-left:auto; opacity:.65; font-variant-numeric:tabular-nums }
h2 { font-size:11px; letter-spacing:.07em; font-weight:500; margin:14px 10px 5px; color:#83837c }
[hidden] { display:none }
#empty { font-size:13px; text-align:center; color:#666 }
`;

const styles = [
  ['body { padding:18px 13px; background:white } button { height:34px } h2 { margin-top:23px }'],
  [
    'label { background:#fff; border:1px solid #deded7 }',
    'label { background:#e7e6de }',
    'label { background:none; border-radius:0; border-bottom:1px solid #bdbdb3 }',
    'label { justify-content:center; background:white; border-radius:30px } input { width:70px } label:focus-within input { width:100% }',
  ],
  [
    'button[aria-current] { border-radius:0; border-left:3px solid #317456; background:#e8e9e0; padding-left:7px }',
    'button { border-radius:10px } button[aria-current] { background:#d4e8da; color:#195b3c }',
    'button { border-radius:20px } button[aria-current] { background:#20211d; color:white }',
    'button[aria-current] { color:#236649; background:transparent } button[aria-current] svg { stroke-width:2.6 }',
  ],
  [
    'body { background:#f9f2df; color:#5e4a35 } .logo { background:#9a7136 } label { background:#ede4cc } button[aria-current] { background:#e8d8b6; color:#644418 }',
    'body { background:#fff; padding-left:68px } aside { display:flex; flex-direction:column; align-items:center; position:absolute; top:0; bottom:0; left:0; padding:24px 15px; background:#eee; gap:24px } aside svg:first-child { color:#376b58 } label { background:#f5f5f5 } button[aria-current] { background:#ebeaee; color:#3b3744 }',
    'body { background:#f7f6f2 } button[aria-current] { color:#292b29; background:#e6e6df } label { border:1px solid #dddcd5; background:transparent }',
    'body { background:#d6e0d9; padding:12px 32px } main { padding:9px 12px; border-radius:15px; box-shadow:0 8px 18px #19392920; background:white } button { border-radius:7px } label { background:#f3f3ef } button[aria-current] { background:#32684d; color:white }',
  ],
];

const interactions = `
const search = document.querySelector('input');
const rows = [...document.querySelectorAll('.row')];
for (const row of rows) {
  row.addEventListener('click', () => {
    for (const other of rows) other.removeAttribute('aria-current');
    row.setAttribute('aria-current', 'page');
  });
}
if (search) {
  search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    for (const row of rows) row.hidden = !row.textContent.toLowerCase().includes(query);
    for (const heading of document.querySelectorAll('h2')) heading.hidden = !!query;
    document.querySelector('#empty').hidden = rows.some(row => !row.hidden);
  });
  document.addEventListener('keydown', event => {
    if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      search.focus();
    }
  });
}
`;

function page(group, variant, title, height, description) {
  const header = `<header><span class="logo">${icon('mountain')}</span>山岚工作室 ${icon('arrow')}${icon('panel')}</header>`;
  const hint = group === 1 && variant === 1 || group === 3 ? '<kbd>⌘ K</kbd>' : '';
  const search = `<label>${icon('search')}<input type="search" placeholder="查找页面" aria-label="查找页面">${hint}</label>`;
  const rail = group === 3 && variant === 1
    ? `<aside>${['grid', 'home', 'inbox', 'star', 'clock'].map(icon).join('')}</aside>` : '';
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<meta name="canvas-width" content="${group ? 360 : 320}">
<meta name="canvas-height" content="${height}">
${group ? '<meta name="canvas-parent" content="base.html">' : ''}
<meta name="canvas-description" content="${description}">
<style>${css}
${group === 1 ? 'button { height:34px }' : ''}
${group === 3 ? 'button { height:25px } h2 { margin-top:9px }' : ''}
${styles[group][variant]}
</style>
</head>
<body>
${rail}
<main>
${group === 0 || group === 3 ? header : ''}
${group !== 2 ? search : ''}
${list(group, variant)}
<p id="empty" hidden>没有匹配的页面</p>
</main>
<script>${interactions}</script>
</body>
</html>`;
}

// Call with an empty, disposable folder. Every write is exclusive.
export async function writeDemo(root) {
  async function save(id, text) {
    const path = join(root, id);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text, { flag: 'wx' });
  }
  await save('base.html', page(0, 0, '侧边栏 · 原稿', 620, '保留现有目录，分别比较搜索、选中态和面板样式。'));
  const frames = {
    'base.html': { notes: [{ id: 'scope', text: '先看搜索和选中态，最后再选整体风格。', x: 0.12, y: 0.12 }] },
  };
  for (const [i, [group, height, variants]] of options.entries()) {
    for (const [j, [title, description]] of variants.entries()) {
      const id = group + '/' + 'ABCD'[j] + '.html';
      await save(id, page(i + 1, j, title, height, description));
      if (j === [1, 1, 3][i]) frames[id] = { status: 'adopt' };
      if (i === 0 && j === 3) frames[id] = { status: 'reject' };
      if (i === 0 && j === 1) frames[id].notes = [{ id: 'key', text: '保留这个快捷键！', x: 0.85, y: 0.15 }];
      if (i === 2 && j === 3) frames[id].notes = [{ id: 'combine', text: '下一版试试配上第二组的浅绿选中态。', x: 0.74, y: 0.59 }];
    }
  }
  await save('.html-canvas/state.json', JSON.stringify({ version: 1, frames }, null, 2) + '\n');
}
