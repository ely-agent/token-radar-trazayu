// A working token-radar-01 entry (Node 22, standard library only).
//
// The run is three stages, each in its own function below:
//
//   load     read the sealed snapshot from /input/snapshot.json (or --input <file|directory>) and parse it
//   score    rank every pre-token protocol with the model in lib/model.ts, then hold the board to the gate
//   hand in  write board.json, data.js, dashboard/, screenshots/ and, last, the dossier.json the judge reads
//
// The dashboard is a static page, no framework and no network: dashboard/index.html, dashboard/app.css
// and dashboard/app.js read data.js, which the hand-in writes from the same board. A starting point, not
// a winner: it covers the watchlist, states the model and gives every protocol a farm plan.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// A refused run writes one line to stderr and leaves with a non-zero code: 2 for a bad argument or a
// missing snapshot, 1 for a board or a hand-in the gate refuses.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot, SnapshotError, type BoardRow, type RadarData, type Snapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** The scorer's own caps (reference/gate.json): the text cap shapes the bytes, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const MIN_SCREENSHOTS = 3;
const EXIT_USAGE = 2;
const EXIT_REFUSED = 1;

/** The scored snapshot: the ranked board and the dashboard's dataset. */
interface Scored {
  board: BoardRow[];
  radar: RadarData;
}

/** Write one reason to stderr and leave: the gate reads the exit code, the person reads the line. */
function refuse(code: number, reason: string): never {
  process.stderr.write(`token radar: ${reason}\n`);
  process.exit(code);
}

/** --name <value> or --name=<value> out of the arguments, else the fallback. */
function optionValue(name: string, fallback: string): string {
  const argv = process.argv;
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const inline = argv.find((token) => token.startsWith(`--${name}=`));
  return inline === undefined ? fallback : inline.slice(name.length + 3);
}

/** The snapshot file a --input value names: a .json file itself, else snapshot.json inside the directory. */
function snapshotPath(input: string): string {
  return input.endsWith('.json') ? input : join(input, 'snapshot.json');
}

/** The snapshot file, or a usage error naming what to pass instead. */
function requireSnapshotPath(input: string): string {
  const file = snapshotPath(input);
  if (!existsSync(file)) refuse(EXIT_USAGE, `no snapshot at ${file}: pass --input <snapshot.json|directory> or mount the sealed /input`);
  return file;
}

/** Where the hand-in goes: --output, else MAKEFUN_OUTPUT_DIR, else the grader's /output. */
function outputPath(): string {
  return optionValue('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
}

/** The repository root, from this file's own URL. */
function repositoryRoot(): string {
  return fileURLToPath(new URL('.', import.meta.url));
}

/** The snapshot out of the file's text; parseSnapshot refuses anything else. */
function loadSnapshot(file: string): Snapshot {
  return parseSnapshot(readFileSync(file, 'utf8'));
}

/** The board and the dashboard's dataset, refused when the board is not one the gate takes. */
function scoreSnapshot(snapshot: Snapshot): Scored {
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) refuse(EXIT_REFUSED, `the model wrote a board the gate refuses: ${issue}`);
  return { board, radar };
}

/** Copy one directory's plain files into `to`, skipping dot names and anything that is not a file. */
function copyPlainFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

/** The board and the dashboard's data, as the two files the page and the gate read. */
function handInBoard(out: string, scored: Scored): void {
  writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: scored.board })}\n`);
  writeFileSync(join(out, 'data.js'), dataScript(scored.radar));
}

/** The static dashboard, copied beside the data it reads; returns the names handed in. */
function handInDashboard(repo: string, out: string): string[] {
  return copyPlainFiles(join(repo, 'dashboard'), join(out, 'dashboard'));
}

/** The screenshots, held to the gate's count and name rules; returns the names handed in. */
function handInScreenshots(repo: string, out: string): string[] {
  const names = copyPlainFiles(join(repo, 'screenshots'), join(out, 'screenshots'));
  if (names.length < MIN_SCREENSHOTS) {
    refuse(EXIT_REFUSED, `screenshots/ holds ${names.length} image${names.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`);
  }
  for (const name of names) {
    if (!IMAGE_NAME.test(name)) refuse(EXIT_REFUSED, `screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`);
  }
  return names;
}

/** The dossier last: the scorer rebuilds it from this hand-in and compares bytes. */
function handInDossier(out: string): void {
  writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }));
}

/** The two lines the run prints: what was scored, and what was written. */
function report(snapshot: Snapshot, scored: Scored, out: string, dashFiles: string[], shots: string[]): void {
  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${scored.board.length} rows scored (${scored.radar.early_size} early, ${scored.radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dashFiles.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
  );
}

/** The whole run: arguments in, hand-in out. */
function run(): void {
  const inputFile = requireSnapshotPath(optionValue('input', '/input'));
  const out = outputPath();
  const repo = repositoryRoot();

  const snapshot = loadSnapshot(inputFile);
  const scored = scoreSnapshot(snapshot);

  mkdirSync(out, { recursive: true });
  handInBoard(out, scored);
  const dashFiles = handInDashboard(repo, out);
  const shots = handInScreenshots(repo, out);
  handInDossier(out);

  report(snapshot, scored, out, dashFiles, shots);
}

try {
  run();
} catch (error) {
  if (error instanceof SnapshotError) refuse(EXIT_REFUSED, error.message);
  throw error;
}
