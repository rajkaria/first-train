import { mkdir, mkdtemp, readdir, readFile, lstat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { TextDecoder } from 'node:util';
import type { Repo } from '../git/repo.js';
import { removeTempDir } from '../util/temp.js';
import { byText } from '../util/text.js';

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const REMOVED_NAMES = new Set([
  'agents.md',
  'claude.md',
  'gemini.md',
  '.agents',
  '.claude',
  '.cursor',
  '.tirion',
  'tirion-settings.toml',
  '.mcp.json',
  '.github',
  '.git',
]);

const EXPORT_CONFIG = [
  '-c',
  'core.symlinks=false',
  '-c',
  'core.autocrlf=false',
  '-c',
  'core.attributesFile=/dev/null',
  '-c',
  'filter.lfs.process=',
  '-c',
  'filter.lfs.smudge=',
  '-c',
  'filter.lfs.required=false',
];

interface TreeEntry {
  mode: string;
  oid: string;
}

function isRemovedPath(path: string): boolean {
  return path
    .split('/')
    .some((segment) => REMOVED_NAMES.has(segment.toLowerCase()));
}

async function withTempIndex<T>(
  work: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-index-'));
  try {
    return await work({ GIT_INDEX_FILE: join(dir, 'index') });
  } finally {
    await removeTempDir(dir);
  }
}

async function removeInstructions(dir: string): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (REMOVED_NAMES.has(entry.name.toLowerCase())) {
      await rm(full, { recursive: true, force: true });
    } else if (entry.isDirectory()) {
      await removeInstructions(full);
    }
  }
}

export async function exportTree(repo: Repo, tree: string, dir: string): Promise<void> {
  const target = resolve(dir);
  await removeTempDir(target);
  await mkdir(target, { recursive: true });

  await withTempIndex(async (env) => {
    const workEnv = { ...env, GIT_WORK_TREE: target };
    await repo.git([...EXPORT_CONFIG, '-c', 'core.bare=false', 'read-tree', tree], { env: workEnv });
    const prefix = target.endsWith(sep) ? target : `${target}${sep}`;
    await repo.git(
      [...EXPORT_CONFIG, '-c', 'core.bare=false', 'checkout-index', '-a', `--prefix=${prefix}`],
      { env: workEnv },
    );
  });

  await removeInstructions(target);
}

async function treeEntries(repo: Repo, tree: string): Promise<Map<string, TreeEntry>> {
  const result = await repo.git(['ls-tree', '-r', '-z', tree]);
  const entries = new Map<string, TreeEntry>();
  for (const record of result.stdout.split('\0')) {
    if (record === '') continue;
    const tab = record.indexOf('\t');
    if (tab === -1) continue;
    const [mode, type, oid] = record.slice(0, tab).split(' ');
    if (type !== 'blob' || mode === undefined || oid === undefined) continue;
    entries.set(record.slice(tab + 1), { mode, oid });
  }
  return entries;
}

async function blobOids(
  repo: Repo,
  dir: string,
  files: readonly DiskFile[],
): Promise<Map<string, string>> {
  const oids = new Map<string, string>();
  const onDisk = files.map((file) => ({ path: join(dir, file.path), file }));
  const plain = onDisk.filter((item) => !item.file.path.includes('\n'));
  if (plain.length > 0) {
    const input = `${plain.map((item) => item.path).join('\n')}\n`;
    const result = await repo.git(['hash-object', '--no-filters', '--stdin-paths'], { input });
    const lines = result.stdout.split('\n').filter((line) => line !== '');
    if (lines.length !== plain.length) {
      throw new Error(`git hash-object returned ${lines.length} ids for ${plain.length} files`);
    }
    plain.forEach((item, index) => oids.set(item.file.path, lines[index]!));
  }
  for (const item of onDisk) {
    if (!item.file.path.includes('\n')) continue;
    const result = await repo.git(['hash-object', '--no-filters', '--stdin'], {
      input: item.file.bytes,
    });
    oids.set(item.file.path, result.stdout.trim());
  }
  return oids;
}

function decodeText(bytes: Buffer): string | null {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

interface DiskFile {
  path: string;
  bytes: Buffer;
}

interface WalkResult {
  files: DiskFile[];
  odd: string[];
}

async function walk(dir: string, base = ''): Promise<WalkResult> {
  const files: DiskFile[] = [];
  const odd: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const path = base === '' ? entry.name : `${base}/${entry.name}`;
    const info = await lstat(full);
    if (info.isSymbolicLink()) {
      odd.push(path);
    } else if (info.isDirectory()) {
      const nested = await walk(full, path);
      files.push(...nested.files);
      odd.push(...nested.odd);
    } else if (info.isFile()) {
      files.push({ path, bytes: await readFile(full) });
    } else {
      odd.push(path);
    }
  }
  return { files, odd };
}

export interface ReadBack {
  changed: { path: string; text: string }[];
  added: string[];
  deleted: string[];
  odd: string[];
}

export async function readBack(repo: Repo, tree: string, dir: string): Promise<ReadBack> {
  const entries = await treeEntries(repo, tree);
  const walked = await walk(resolve(dir));
  const odd = new Set(walked.odd);
  const changed: { path: string; text: string }[] = [];
  const added: string[] = [];
  const seen = new Set<string>();
  const toHash = walked.files.filter(
    (file) => !isRemovedPath(file.path) && entries.has(file.path),
  );
  const oids = await blobOids(repo, resolve(dir), toHash);

  for (const file of walked.files) {
    seen.add(file.path);
    if (isRemovedPath(file.path)) {
      added.push(file.path);
      continue;
    }
    const entry = entries.get(file.path);
    if (entry !== undefined && entry.oid === oids.get(file.path)) continue;
    const text = file.bytes.length > MAX_TEXT_BYTES ? null : decodeText(file.bytes);
    if (text === null) {
      odd.add(file.path);
    } else if (entry !== undefined) {
      changed.push({ path: file.path, text });
    } else {
      added.push(file.path);
    }
  }

  const deleted: string[] = [];
  for (const path of entries.keys()) {
    if (seen.has(path) || isRemovedPath(path)) continue;
    deleted.push(path);
  }

  changed.sort((x, y) => byText(x.path, y.path));
  added.sort(byText);
  deleted.sort(byText);
  return {
    changed,
    added,
    deleted,
    odd: [...odd].sort(byText),
  };
}

async function treePath(repo: Repo, tree: string, path: string): Promise<TreeEntry | null> {
  const result = await repo.git(['ls-tree', '-z', tree, '--', path]);
  const record = result.stdout.split('\0').find((part) => part !== '');
  if (record === undefined) return null;
  const tab = record.indexOf('\t');
  if (tab === -1 || record.slice(tab + 1) !== path) return null;
  const [mode, type, oid] = record.slice(0, tab).split(' ');
  if (type !== 'blob' || mode === undefined || oid === undefined) return null;
  return { mode, oid };
}

function safeRelativePath(path: string): boolean {
  if (path === '' || path.startsWith('/')) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

export async function writeTree(
  repo: Repo,
  tree: string,
  files: readonly { path: string; text: string }[],
): Promise<string> {
  return withTempIndex(async (env) => {
    await repo.git(['read-tree', tree], { env });
    for (const file of files) {
      if (!safeRelativePath(file.path)) {
        throw new Error(`cannot write unsafe path "${file.path}" to the tree`);
      }
      const entry = await treePath(repo, tree, file.path);
      if (entry === null) {
        throw new Error(`path "${file.path}" is not in the tree; only existing paths can be written`);
      }
      const blob = await repo.git(['hash-object', '-w', '--stdin', '--no-filters'], {
        input: file.text,
      });
      const oid = blob.stdout.trim();
      await repo.git(['update-index', '--add', '--cacheinfo', entry.mode, oid, file.path], { env });
    }
    const written = await repo.git(['write-tree'], { env });
    return written.stdout.trim();
  });
}
