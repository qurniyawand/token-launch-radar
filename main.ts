// Token launch radar (Node 22, standard library only).
//
// Entry point. It loads the sealed snapshot, scores every rankable pre-token protocol with the
// model in lib/model.ts, and lays out the entry in the output directory: the ranked board as
// board.json, the dashboard's dataset as data.js, the dashboard/ and screenshots/ trees copied
// through, and dossier.json last, the summary the judge reads, built with the vendored make.fun
// library. Two runs on the same snapshot write the same bytes.
//
// The grader mounts the sealed snapshot at /input and a writable directory at /output. Outside
// the grader, point at a snapshot with --input and at a directory with --output, or set
// MAKEFUN_OUTPUT_DIR:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** The text cap the dossier's judge-facing text is shaped to. */
const DOSSIER_TEXT_BYTES = 65_536;
/** The screenshot caps the gate refuses past. */
const SHOT_LIMITS = { max: 4, max_bytes: 524_288 };
/** The dashboard caps the gate refuses past. */
const DASH_LIMITS = { max_files: 400, max_bytes: 4_194_304 };
/** A file name the dossier and the gate both take. */
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** Stop the run with a message on stderr and a non-zero exit. */
function fail(message: string, code: number): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

/** The value of --name <value>, --name=<value>, or the fallback when neither is given. */
function flag(argv: string[], name: string, fallback: string): string {
  const at = argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < argv.length) return argv[at + 1]!;
  const joined = argv.find((a) => a.startsWith(`--${name}=`));
  return joined === undefined ? fallback : joined.slice(name.length + 3);
}

/** The snapshot file to read: a file as given, or snapshot.json inside a directory. */
function snapshotPath(given: string): string {
  return given.endsWith('.json') ? given : join(given, 'snapshot.json');
}

/** Copy a directory tree of regular files, skipping dot-names, and return what was copied. */
function copyTree(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const src = join(from, entry.name);
    const dst = join(to, entry.name);
    if (entry.isDirectory()) {
      copied.push(...copyTree(src, dst));
    } else if (entry.isFile()) {
      copyFileSync(src, dst);
      copied.push(entry.name);
    }
  }
  return copied;
}

function main(): void {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const input = snapshotPath(flag(process.argv, 'input', '/input'));
  if (!existsSync(input)) {
    fail(`no snapshot at ${input}: pass --input <snapshot.json|directory> or mount the sealed /input`, 2);
  }
  const outDir = flag(process.argv, 'output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

  const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const problem = boardIssue(board, snapshot);
  if (problem !== null) fail(`the model wrote a board the gate refuses: ${problem}`, 1);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
  writeFileSync(join(outDir, 'data.js'), dataScript(radar));

  const dash = copyTree(join(root, 'dashboard'), join(outDir, 'dashboard'));
  const shots = copyTree(join(root, 'screenshots'), join(outDir, 'screenshots'));
  if (shots.length < 3) {
    fail(`screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view`, 1);
  }
  for (const name of shots) {
    if (!PLAIN_NAME.test(name)) {
      fail(`screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters`, 1);
    }
  }

  // The dossier is written last: the scorer rebuilds it from this output and compares bytes.
  writeFileSync(
    join(outDir, 'dossier.json'),
    buildDossier(outDir, { text_max_bytes: DOSSIER_TEXT_BYTES, screenshots: SHOT_LIMITS, dashboard: DASH_LIMITS }),
  );

  process.stdout.write(
    `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
      `token radar: wrote ${join(outDir, 'board.json')}, ${join(outDir, 'data.js')}, ${join(outDir, 'dashboard')} (${dash.length} files), ${join(outDir, 'screenshots')} (${shots.length} images) and ${join(outDir, 'dossier.json')}\n`,
  );
}

main();
