/**
 * Applies our changes to the vendored sheet music engine. vendor/muse-encore
 * is a git submodule of its author's repository, which we can't push to, so
 * our changes to it live in patches/muse-encore/*.patch (see the README
 * there) and are applied to the checkout before every build.
 *
 * Safe to run any number of times: a patch that's already applied is skipped.
 * A patch that neither applies nor is already applied (the engine moved on
 * under it) stops the build, naming the file and hunk.
 *
 * Plain Node, no git: the Docker build has no git. Hunks must match exactly
 * (no fuzz), so a patch is never applied to the wrong place.
 *
 *   npx tsx scripts/apply-vendor-patches.ts            # apply (npm run build / dev do this first)
 *   npx tsx scripts/apply-vendor-patches.ts --check    # exit 1 unless every patch is applied
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const TARGETS: { patches: string; dir: string }[] = [
  { patches: 'patches/muse-encore', dir: 'vendor/muse-encore' },
];

interface Hunk {
  header: string;
  oldStart: number;
  oldLines: string[];
  newLines: string[];
}
interface FilePatch {
  file: string;
  hunks: Hunk[];
}

/** A unified diff (git diff output) as files and hunks. Text before the first `diff --git` is ignored. */
function parsePatch(text: string): FilePatch[] {
  const files: FilePatch[] = [];
  let file: FilePatch | null = null;
  let hunk: Hunk | null = null;
  // A blank line is a context line whose leading space an editor trimmed; not the one after the final newline.
  for (const line of text.replace(/\n$/, '').split('\n')) {
    if (line.startsWith('diff --git ')) {
      file = null;
      hunk = null;
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (line === '+++ /dev/null') throw new Error('Deleting files is not supported');
      file = { file: line.slice(4).replace(/^b\//, ''), hunks: [] };
      files.push(file);
      continue;
    }
    if (line.startsWith('--- ') && !hunk) continue;
    const header = /^@@ -(\d+)(?:,\d+)? \+\d+(?:,\d+)? @@/.exec(line);
    if (header) {
      if (!file) throw new Error(`Hunk before any file: ${line}`);
      hunk = { header: line, oldStart: Number(header[1]), oldLines: [], newLines: [] };
      file.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (line.startsWith('\\')) continue; // "\ No newline at end of file"
    const body = line.slice(1);
    if (line.startsWith(' ') || line === '') { hunk.oldLines.push(body); hunk.newLines.push(body); }
    else if (line.startsWith('-')) hunk.oldLines.push(body);
    else if (line.startsWith('+')) hunk.newLines.push(body);
  }
  return files;
}

function indexOfLines(lines: string[], seq: string[], from: number): number {
  outer: for (let i = from; i + seq.length <= lines.length; i++) {
    for (let j = 0; j < seq.length; j++) if (lines[i + j] !== seq[j]) continue outer;
    return i;
  }
  return -1;
}

/** The file with every hunk applied (from `from` to `to`), or the first hunk that didn't match. */
function applyHunks(content: string, hunks: Hunk[], reverse: boolean): { content: string } | { failed: Hunk } {
  const lines = content.split('\n');
  let cursor = 0;
  for (const hunk of hunks) {
    const from = reverse ? hunk.newLines : hunk.oldLines;
    const to = reverse ? hunk.oldLines : hunk.newLines;
    const at = indexOfLines(lines, from, cursor);
    if (at < 0) return { failed: hunk };
    lines.splice(at, from.length, ...to);
    cursor = at + to.length;
  }
  return { content: lines.join('\n') };
}

type Outcome = 'applied' | 'already applied';

function applyPatch(dir: string, patchFile: string, checkOnly: boolean): Outcome {
  const files = parsePatch(fs.readFileSync(patchFile, 'utf8'));
  const results: { target: string; content: string }[] = [];
  let applied = 0;
  for (const fp of files) {
    const target = path.join(dir, fp.file);
    if (!fs.existsSync(target)) throw new Error(`${path.basename(patchFile)}: ${fp.file} doesn't exist in ${dir}`);
    const content = fs.readFileSync(target, 'utf8');
    const forward = applyHunks(content, fp.hunks, false);
    if ('content' in forward) {
      results.push({ target, content: forward.content });
      applied++;
      continue;
    }
    if ('content' in applyHunks(content, fp.hunks, true)) continue;
    throw new Error(
      `${path.basename(patchFile)} no longer fits ${fp.file} (hunk ${forward.failed.header}).\n`
      + 'The engine has changed under it: refresh the patch (see patches/muse-encore/README.md).',
    );
  }
  if (applied === 0) return 'already applied';
  if (applied < files.length) {
    throw new Error(`${path.basename(patchFile)} is applied to only some of its files; reset ${dir} and build again`);
  }
  if (checkOnly) throw new Error(`${path.basename(patchFile)} is not applied to ${dir}`);
  for (const r of results) fs.writeFileSync(r.target, r.content);
  return 'applied';
}

const checkOnly = process.argv.includes('--check');
try {
  for (const { patches, dir } of TARGETS) {
    const patchDir = path.join(ROOT, patches);
    const target = path.join(ROOT, dir);
    if (!fs.existsSync(path.join(target, 'package.json'))) {
      throw new Error(`${dir} is empty: run \`git submodule update --init\` first`);
    }
    for (const name of fs.readdirSync(patchDir).filter((f) => f.endsWith('.patch')).sort()) {
      const outcome = applyPatch(target, path.join(patchDir, name), checkOnly);
      if (outcome === 'applied') console.log(`[vendor-patches] ${dir}: applied ${name}`);
    }
  }
} catch (e) {
  console.error(`[vendor-patches] ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
