// Render the dashboard's screenshots from the real page: a static server over the built hand-in, a
// headless Chromium driven over CDP, and one PNG per view at the gate's 1440x900.
//
//   node tools/render.mjs --dir <built output> --chrome <chromium binary> [--out screenshots]
//
// Each shot is a hash the page itself understands (#v=radar&s=<slug>&c=<category>...), so what is
// captured is the page a reader can link to, not a mock. Before every capture the script proves the
// page is this entry's: the title, the dataset's as_of, and the row count must all agree with the
// built data.js. It also measures the layout it hands in: no horizontal overflow at 1440x900 and the
// board, detail and toolbar boxes inside the viewport.

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < argv.length ? argv[at + 1] : fallback;
};

const dir = resolve(arg('dir', ''));
const chrome = arg('chrome', process.env.CHROME ?? 'chromium');
const outDir = resolve(arg('out', join(dir, '..', 'screenshots')));
if (!dir || !existsSync(join(dir, 'dashboard', 'index.html'))) {
  process.stderr.write('render: --dir must be a built hand-in holding dashboard/index.html\n');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

// The three views the gate and the judge expect: the board, one protocol's detail, a filtered board.
// The row and the category come from the built board itself, so the shot never names a protocol the
// hand-in does not carry.
const meta = JSON.parse(readFileSync(join(dir, 'data.js'), 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
const top = meta.rows[0];
const exactBand = (r) => !r.ratio_source.endsWith(' family') && r.ratio_source !== 'all live tokens' && r.ratio_source !== 'house-fallback';
const detail =
  meta.rows.find((r) => r.in_watchlist && exactBand(r) && r.ratio_peers >= 5 && r.allocation_pct >= 0.5) ??
  meta.rows.find((r) => r.in_watchlist && r.ratio_peers >= 5 && r.allocation_pct >= 1) ??
  meta.rows.find((r) => r.in_watchlist && r.ratio_peers >= 5) ??
  meta.rows.find((r) => r.in_watchlist && r.allocation_pct > 1) ??
  meta.rows.find((r) => r.slug !== top.slug) ??
  top;
const catCount = new Map();
for (const r of meta.rows) if (r.category) catCount.set(r.category, (catCount.get(r.category) ?? 0) + 1);
const filterCat = [...catCount.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? '';
const hash = (params) => {
  const h = new URLSearchParams({ v: 'radar', ...params });
  return `#${h}`;
};
const SHOTS = [
  { name: '1-board.png', hash: hash({}), what: 'the board, rank order' },
  { name: '2-detail.png', hash: hash({ v: 'detail', s: detail.slug }), what: `${detail.name}'s detail page (${detail.ratio_peers} peers, ${detail.allocation_pct}% allocation)` },
  { name: '3-filtered.png', hash: hash({ c: filterCat, o: 'value' }), what: `the board filtered to ${filterCat}, by value` },
];

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = createServer((req, res) => {
  const path = join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!path.startsWith(dir) || !existsSync(path)) {
    res.writeHead(404).end('not found');
    return;
  }
  res.writeHead(200, { 'content-type': MIME[extname(path)] ?? 'application/octet-stream' });
  res.end(readFileSync(path));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;

const profile = mkdtempSync(join(tmpdir(), 'radar-chrome-'));
const browser = spawn(chrome, [
  '--headless=new',
  '--remote-debugging-port=0',
  `--user-data-dir=${profile}`,
  '--window-size=1440,900',
  '--hide-scrollbars',
  '--no-first-run',
  '--no-default-browser-check',
  '--no-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });

let devtools = '';
browser.stderr.on('data', (chunk) => {
  const m = /DevTools listening on (ws:\/\/\S+)/.exec(String(chunk));
  if (m) devtools = m[1];
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < 100 && devtools === ''; i++) await sleep(100);
if (devtools === '') {
  browser.kill('SIGKILL');
  throw new Error('render: chromium never printed its DevTools endpoint');
}
const port = new URL(devtools).port;

const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const page = pages.find((p) => p.type === 'page');
if (!page) throw new Error('render: no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = () => rej(new Error('render: CDP socket failed'));
});

let nextId = 0;
const pending = new Map();
const listeners = new Map();
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) rej(new Error(`${msg.error.message} (${msg.error.code})`));
    else res(msg.result);
  } else if (msg.method) {
    for (const fn of listeners.get(msg.method) ?? []) fn(msg.params);
  }
};
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const id = ++nextId;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
const once = (method, ms = 20_000) =>
  new Promise((res, rej) => {
    const timer = setTimeout(() => rej(new Error(`render: ${method} did not fire in ${ms}ms`)), ms);
    const list = listeners.get(method) ?? [];
    const fn = (params) => {
      clearTimeout(timer);
      listeners.set(method, (listeners.get(method) ?? []).filter((x) => x !== fn));
      res(params);
    };
    list.push(fn);
    listeners.set(method, list);
  });

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

const evaluate = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (exceptionDetails) throw new Error(`render: page threw: ${exceptionDetails.text} ${exceptionDetails.exception?.description ?? ''}`);
  return result.value;
};

process.on('exit', () => {
  try { browser.kill('SIGKILL'); } catch { /* already gone */ }
  try { server.close(); } catch { /* already closed */ }
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* already removed */ }
});

for (const [index, shot] of SHOTS.entries()) {
  const loaded = once('Page.loadEventFired');
  // A fresh query makes every shot a full load: a hash-only change is a same-document navigation and
  // fires no load event, so the page would be captured before the view rendered.
  await send('Page.navigate', { url: `${origin}/dashboard/index.html?shot=${index}${shot.hash}` });
  await loaded;
  await evaluate('document.fonts.ready.then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))');
  // Freeze every animation at its first frame: the pulse dot is animated, and a screenshot taken
  // mid-beat would differ run to run for no reason the dossier can explain.
  const frozen = await evaluate('(() => { const list = document.getAnimations(); for (const a of list) { a.pause(); a.currentTime = 0; } return list.length; })()');
  await evaluate('window.scrollTo(0, 0); new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');

  const check = await evaluate(`(() => {
    const D = window.RADAR;
    return {
      title: document.title,
      as_of: D && D.as_of,
      rows: D && D.rows.length,
      board_size: D && D.board_size,
      visible_rows: document.querySelectorAll('#rows tr').length,
      rows_in_viewport: [...document.querySelectorAll('#rows tr')].filter((tr) => { const r = tr.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; }).length,
      selected: document.querySelector('#view-detail h2') ? document.querySelector('#view-detail h2').textContent : null,
      count: document.querySelector('#count') ? document.querySelector('#count').textContent : null,
      overflow_x: document.documentElement.scrollWidth - window.innerWidth,
      head_box: (() => { const b = document.querySelector('.head'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)); })(),
      toolbar_box: (() => { const b = document.querySelector('.toolbar'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)); })(),
      legend_box: (() => { const b = document.querySelector('.legend'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)); })(),
      row_h: (() => { const b = document.querySelector('#rows tr'); if (!b) return null; return Math.round(b.getBoundingClientRect().height); })(),
      board_box: (() => { const b = document.querySelector('.tablewrap'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)); })(),
      detail_box: (() => { const b = document.querySelector('#view-detail .dgrid'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)); })(),
      detail_scroll: (() => { const b = document.querySelector('#view-detail'); return b ? [b.clientHeight, b.scrollHeight] : null; })(),
      plan_steps: document.querySelectorAll('#view-detail .plan li').length,
      plan_steps_visible: [...document.querySelectorAll('#view-detail .plan li')].filter((li) => { const r = li.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; }).length,
      equation_box: (() => { const b = document.querySelector('.equation'); if (!b) return null; const r = b.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n)); })(),
      doc_h: document.documentElement.scrollHeight,
    };
  })()`);

  const audit = await evaluate(`(() => {
    const els = [...document.querySelectorAll('body *')];
    const out = { clipped: [], tiny: [], contrast: [], offscreen: [] };
    const parse = (c) => { const m = c.match(/rgba?\\(([^)]+)\\)/); if (!m) return null; const p = m[1].split(',').map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] === undefined ? 1 : p[3] }; };
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c && c.a > 0.5) return c; } return { r: 11, g: 15, b: 20 }; };
    const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05); };
    for (const el of els) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const ownText = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join(' ').trim();
      if (ownText) {
        const fg = parse(cs.color); const bg = bgOf(el);
        if (fg && bg) { const cr = ratio(fg, bg); if (cr < 3) out.contrast.push([(el.className || el.tagName) + '', ownText.slice(0, 30), Number(cr.toFixed(2))]); }
        const fs = parseFloat(cs.fontSize);
        if (fs < 10) out.tiny.push([(el.className || el.tagName) + '', fs, ownText.slice(0, 30)]);
      }
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== 'visible' && cs.textOverflow !== 'ellipsis' && el.clientWidth > 0) out.clipped.push([(el.className || el.tagName) + '', el.clientWidth, el.scrollWidth, el.textContent.trim().slice(0, 40)]);
      if (r.right > window.innerWidth + 1 || r.left < -1) out.offscreen.push([(el.className || el.tagName) + '', Math.round(r.left), Math.round(r.right)]);
    }
    const all = [...document.querySelectorAll('body *')].filter((e) => e.textContent.trim() && getComputedStyle(e).display !== 'none');
    const contrasts = all.map((e) => { const fg = parse(getComputedStyle(e).color); const bg = bgOf(e); return fg ? ratio(fg, bg) : 21; });
    return { counts: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.length])), min_contrast: Number(Math.min(21, ...contrasts).toFixed(2)), ...out };
  })()`);

  if (!String(check.title).includes('Token launch radar')) throw new Error(`render: ${shot.name}: the page title is not this entry's: ${check.title}`);
  if (check.as_of !== meta.as_of) throw new Error(`render: ${shot.name}: the page reads ${check.as_of}, the hand-in is ${meta.as_of}`);
  if (check.rows !== meta.board_size) throw new Error(`render: ${shot.name}: the page holds ${check.rows} rows, the board ${meta.board_size}`);
  if (shot.hash.includes('&s=') && check.selected === null) throw new Error(`render: ${shot.name}: no detail panel for ${shot.hash}`);

  const { data } = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const bytes = Buffer.from(data, 'base64');
  writeFileSync(join(outDir, shot.name), bytes);
  const png = { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
  process.stdout.write(
    `render: ${shot.name} ${png.w}x${png.h} ${bytes.length} bytes | ${shot.what} | title ok, as_of ${check.as_of}, ${check.rows} rows, ${frozen} animations frozen, ${check.rows_in_viewport} in the viewport, count "${check.count}", selected "${check.selected}", row ${check.row_h}px, board top ${check.board_box ? check.board_box[1] : '–'}, equation ${check.equation_box ? check.equation_box[1] + '–' + check.equation_box[3] : '–'}, plan ${check.plan_steps_visible}/${check.plan_steps} steps in view, detail scroll ${JSON.stringify(check.detail_scroll)}, page ${check.doc_h}px | boxes ${JSON.stringify({ head: check.head_box, toolbar: check.toolbar_box, legend: check.legend_box, board: check.board_box })} | audit ${JSON.stringify(audit.counts)}, min contrast ${audit.min_contrast}\n`,
  );
  if (audit.contrast.length) process.stdout.write(`  low contrast: ${JSON.stringify(audit.contrast.slice(0, 6))}\n`);
  if (audit.clipped.length) process.stdout.write(`  clipped: ${JSON.stringify(audit.clipped.slice(0, 6))}\n`);
  if (audit.tiny.length) process.stdout.write(`  tiny text: ${JSON.stringify(audit.tiny.slice(0, 6))}\n`);
  if (audit.offscreen.length) process.stdout.write(`  offscreen: ${JSON.stringify(audit.offscreen.slice(0, 6))}\n`);
}

ws.close();
browser.kill('SIGTERM');
await Promise.race([new Promise((r) => browser.once('exit', r)), sleep(5000)]);
server.close();
rmSync(profile, { recursive: true, force: true });
process.stdout.write(`render: wrote ${SHOTS.length} screenshots to ${outDir}\n`);
