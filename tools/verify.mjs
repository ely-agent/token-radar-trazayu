// Check a built hand-in against the gate's seven rows, locally: the same shape the sealed scorer reads,
// from this repository's own vendor copy of the dossier library.
//
//   node tools/verify.mjs --out <built output> --input <snapshot.json>
//
// Prints one line per gate row with its measurement and exits non-zero if any row fails. It does not
// replace the sealed scorer; it is the same seven checks done here so a change is measured before a
// submission.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildDossier } from '../vendor/makefun-board.ts';

const argv = process.argv.slice(2);
const arg = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && at + 1 < argv.length ? argv[at + 1] : fallback;
};

const out = resolve(arg('out', ''));
const input = resolve(arg('input', '/home/ubuntu/projects/makefun/token-radar-01-kit/input/snapshot.json'));
if (!out || !existsSync(join(out, 'board.json'))) {
  process.stderr.write('verify: --out must be a built hand-in holding board.json\n');
  process.exit(2);
}

const TEXT_MAX = 65_536;
const SHOT_CAP = 524_288;
const DASH_CAP = { files: 400, bytes: 4_194_304 };
const DOSSIER_CAP = 1_572_864;
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

const snapshot = JSON.parse(readFileSync(input, 'utf8'));
const known = new Set(snapshot.protocols.map((p) => p.slug));
const watchlist = new Set(snapshot.watchlist);
const results = [];
const row = (name, ok, measure) => results.push({ name, ok, measure });

// ---- dashboard_files --------------------------------------------------------------------------
const dashDir = join(out, 'dashboard');
let dashOk = existsSync(dashDir);
let dashFiles = [];
let dashBytes = 0;
let dashDetail = '';
if (dashOk) {
  const walk = (rel) => {
    for (const e of readdirSync(join(dashDir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name.startsWith('.')) dashDetail = `dot-directory ${p}`;
        walk(p);
      } else if (e.isFile()) {
        if (!IMAGE_NAME.test(e.name)) dashDetail = `bad name ${p}`;
        dashFiles.push(p);
        dashBytes += statSync(join(dashDir, p)).size;
      } else dashDetail = `not a plain file: ${p}`;
    }
  };
  walk('');
  const hasHtml = dashFiles.some((f) => f.endsWith('.html'));
  const hasCss = dashFiles.some((f) => f.endsWith('.css'));
  const hasJs = dashFiles.some((f) => f.endsWith('.js'));
  if (!hasHtml || !hasCss || !hasJs) dashDetail = dashDetail || 'needs index.html and at least one .css and one .js';
  if (dashFiles.length > DASH_CAP.files) dashDetail = `too many files: ${dashFiles.length}`;
  if (dashBytes > DASH_CAP.bytes) dashDetail = `too many bytes: ${dashBytes}`;
  for (const f of dashFiles) {
    const text = readFileSync(join(dashDir, f), 'utf8');
    if (/\.(html|htm)$/.test(f)) {
      for (const m of text.matchAll(/<[^>]*\b(?:href|src|action|srcset|poster|data)\s*=\s*["']([^"']*https?:\/\/[^"']*)["']/gi)) dashDetail = dashDetail || `${f}: attribute URL ${m[1].slice(0, 60)}`;
      for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) if (/url\(\s*["']?https?:\/\//i.test(m[1])) dashDetail = dashDetail || `${f}: style URL`;
    }
    if (/\.css$/.test(f)) for (const m of text.matchAll(/url\(\s*["']?(https?:\/\/[^)"']*)/gi)) dashDetail = dashDetail || `${f}: css URL ${m[1].slice(0, 60)}`;
    if (/\.(js|mjs)$/.test(f)) for (const m of text.matchAll(/(?:import|export)[\s\S]*?from\s*["'](https?:\/\/[^"']*)["']|require\(\s*["'](https?:\/\/[^"']*)["']|import\(\s*["'](https?:\/\/[^"']*)["']/g)) dashDetail = dashDetail || `${f}: import URL`;
  }
  dashOk = dashDetail === '';
}
row('dashboard_files', dashOk, dashDetail || `${dashFiles.length} files, ${dashBytes} bytes`);

// ---- board_file -------------------------------------------------------------------------------
let board = [];
let boardOk = true;
let boardDetail = '';
const boardBytes = statSync(join(out, 'board.json')).size;
try {
  const parsed = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
  board = Array.isArray(parsed) ? parsed : parsed.rows;
  if (!Array.isArray(board)) throw new Error('rows is not an array');
} catch (e) {
  boardOk = false;
  boardDetail = `unreadable: ${e.message}`;
}
if (boardOk) {
  if (board.length < 100 || board.length > 4000) {
    boardOk = false;
    boardDetail = `${board.length} rows`;
  }
  if (boardBytes > 8 * 1024 * 1024) {
    boardOk = false;
    boardDetail = `${boardBytes} bytes`;
  }
  const seen = new Set();
  for (const [i, r] of board.entries()) {
    if (typeof r.slug !== 'string' || !known.has(r.slug)) { boardOk = false; boardDetail = `row ${i}: slug ${JSON.stringify(r.slug)} not in the snapshot`; break; }
    if (seen.has(r.slug)) { boardOk = false; boardDetail = `row ${i}: duplicate ${r.slug}`; break; }
    seen.add(r.slug);
    if (typeof r.name !== 'string' || !r.name.trim()) { boardOk = false; boardDetail = `row ${i}: no name`; break; }
    if (!Number.isSafeInteger(r.rank) || r.rank < 1) { boardOk = false; boardDetail = `row ${i}: rank ${r.rank}`; break; }
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd < 1 || r.implied_value_usd > 100_000_000_000_000) { boardOk = false; boardDetail = `row ${i}: implied ${r.implied_value_usd}`; break; }
    if (!Array.isArray(r.farm_steps) || r.farm_steps.length < 3 || r.farm_steps.length > 12) { boardOk = false; boardDetail = `row ${i}: ${r.farm_steps?.length} farm steps`; break; }
    const bad = r.farm_steps.find((s) => typeof s !== 'string' || s.trim().length < 20 || s.trim().length > 600);
    if (bad !== undefined) { boardOk = false; boardDetail = `row ${i}: a farm step of ${String(bad).length} chars`; break; }
  }
  const values = new Set(board.map((r) => r.implied_value_usd));
  if (board.length >= 2 && values.size === 1) { boardOk = false; boardDetail = 'every row shares one implied value'; }
}
row('board_file', boardOk, boardDetail || `${board.length} rows, ${boardBytes} bytes`);

// ---- sorted_by_value --------------------------------------------------------------------------
let sortedOk = true;
let sortedDetail = '';
if (board.length > 0) {
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) { sortedOk = false; sortedDetail = `rank ${i + 1} is ${ranks[i]}`; break; }
  for (let i = 1; i < board.length && sortedOk; i++) if (board[i].implied_value_usd > board[i - 1].implied_value_usd) { sortedOk = false; sortedDetail = `row ${i + 1} outranks row ${i}`; }
}
row('sorted_by_value', sortedOk, sortedDetail || `ranks 1..${board.length}, non-increasing implied value`);

// ---- coverage ---------------------------------------------------------------------------------
const missing = [...watchlist].filter((s) => !board.some((r) => r.slug === s));
row('coverage', missing.length === 0, missing.length ? `${missing.length} watchlist slugs missing: ${missing.slice(0, 3).join(', ')}` : `${watchlist.size}/${watchlist.size} watchlist slugs covered`);

// ---- farm_steps -------------------------------------------------------------------------------
const stepLens = board.flatMap((r) => (r.farm_steps ?? []).map((s) => String(s).trim().length));
row('farm_steps', board.every((r) => Array.isArray(r.farm_steps) && r.farm_steps.length >= 3 && r.farm_steps.length <= 12), `per row ${Math.min(...board.map((r) => r.farm_steps.length))}..${Math.max(...board.map((r) => r.farm_steps.length))} steps, each ${Math.min(...stepLens)}..${Math.max(...stepLens)} chars`);

// ---- screenshots ------------------------------------------------------------------------------
const shotsDir = join(out, 'screenshots');
let shotsOk = true;
let shotsDetail = '';
let shots = [];
try {
  shots = readdirSync(shotsDir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.startsWith('.')).map((e) => e.name).sort();
  if (shots.length < 3 || shots.length > 4) { shotsOk = false; shotsDetail = `${shots.length} images`; }
  const dims = [];
  for (const name of shots) {
    const bytes = readFileSync(join(shotsDir, name));
    if (!IMAGE_NAME.test(name)) { shotsOk = false; shotsDetail = `bad name ${name}`; }
    if (bytes.length > SHOT_CAP) { shotsOk = false; shotsDetail = `${name}: ${bytes.length} bytes`; }
    let w = 0;
    let h = 0;
    if (bytes.length > 24 && bytes.readUInt32BE(0) === 0x89504e47) {
      w = bytes.readUInt32BE(16);
      h = bytes.readUInt32BE(20);
    } else if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      for (let i = 2; i + 8 < bytes.length; ) {
        if (bytes[i] !== 0xff) { i++; continue; }
        const marker = bytes[i + 1];
        const len = bytes.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          h = bytes.readUInt16BE(i + 5);
          w = bytes.readUInt16BE(i + 7);
          break;
        }
        i += 2 + len;
      }
    } else {
      shotsOk = false;
      shotsDetail = `${name}: not a PNG or JPEG`;
    }
    const long = Math.max(w, h);
    const short = Math.min(w, h);
    if (long > 1440 || short < 800) { shotsOk = false; shotsDetail = `${name}: ${w}x${h}`; }
    dims.push(`${name} ${w}x${h} ${bytes.length}B`);
  }
  shotsDetail = shotsDetail || dims.join(', ');
} catch (e) {
  shotsOk = false;
  shotsDetail = `screenshots/: ${e.message}`;
}
row('screenshots', shotsOk, shotsDetail);

// ---- dossier_matches --------------------------------------------------------------------------
let dossierOk = true;
let dossierDetail = '';
try {
  const actual = readFileSync(join(out, 'dossier.json'));
  const expected = Buffer.from(buildDossier(out, { text_max_bytes: TEXT_MAX, screenshots: { max: 4, max_bytes: SHOT_CAP }, dashboard: { max_files: 400, max_bytes: DASH_CAP.bytes } }));
  dossierOk = actual.equals(expected);
  dossierDetail = `${actual.length} bytes, ${dossierOk ? 'byte for byte what buildDossier writes' : `differs from buildDossier's ${expected.length} bytes`}`;
  if (actual.length > DOSSIER_CAP) { dossierOk = false; dossierDetail += `, over ${DOSSIER_CAP}`; }
} catch (e) {
  dossierOk = false;
  dossierDetail = `dossier: ${e.message}`;
}
row('dossier_matches', dossierOk, dossierDetail);

// ---- report -----------------------------------------------------------------------------------
for (const r of results) process.stdout.write(`${r.ok ? 'pass' : 'FAIL'}  ${r.name.padEnd(18)} ${r.measure}\n`);
const failed = results.filter((r) => !r.ok);
process.stdout.write(`${results.length - failed.length}/${results.length} gate rows pass${failed.length ? `: ${failed.map((r) => r.name).join(', ')}` : ''}\n`);
process.exit(failed.length ? 1 : 0);
