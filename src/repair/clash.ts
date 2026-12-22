import { commitMerge, testMerge } from '../git/merge.js';
import { resolveSha, type Repo } from '../git/repo.js';
import { needsPerson } from '../queue/scout.js';
import { byText } from '../util/text.js';

export interface Side {
  number: number;
  title: string;
  sha: string;
}

export interface ClashFile {
  path: string;
  kind: 'content' | 'other';
  mode: string;
}

export interface ClashCase {
  baseSha: string;
  a: Side;
  b: Side;
  mergedA: string;
  treeB: string;
  tree: string;
  clashing: ClashFile[];
  allowed: string[];
}

const FIXED_DATE = '2000-01-01T00:00:00Z';
const SHA_PATTERN = /^[0-9a-f]{40}$/;

interface StageEntry {
  mode: string;
  oid: string;
}

interface ParsedStages {
  tree: string;
  paths: Map<string, Map<number, StageEntry>>;
}

function parseStages(stdout: string): ParsedStages {
  const tokens = stdout.split('\0');
  const tree = tokens[0] ?? '';
  if (!SHA_PATTERN.test(tree)) {
    throw new Error('merge-tree did not return a tree sha');
  }
  const paths = new Map<string, Map<number, StageEntry>>();
  for (let i = 1; i < tokens.length; i += 1) {
    const record = tokens[i]!;
    if (record === '') break;
    const tab = record.indexOf('\t');
    if (tab === -1) continue;
    const left = record.slice(0, tab).split(' ');
    const mode = left[0];
    const oid = left[1];
    const stage = Number(left[2]);
    if (mode === undefined || oid === undefined || !Number.isInteger(stage) || stage < 1 || stage > 3) {
      continue;
    }
    const path = record.slice(tab + 1);
    let byStage = paths.get(path);
    if (byStage === undefined) {
      byStage = new Map<number, StageEntry>();
      paths.set(path, byStage);
    }
    byStage.set(stage, { mode, oid });
  }
  return { tree, paths };
}

function isRegularMode(mode: string): boolean {
  return mode === '100644' || mode === '100755';
}

async function readTextBlob(repo: Repo, oid: string): Promise<string | null> {
  const result = await repo.git(['cat-file', 'blob', oid]);
  if (result.stdout.includes('\0') || result.stdout.includes('\uFFFD')) return null;
  return result.stdout;
}

export async function readBlob(repo: Repo, treeish: string, path: string): Promise<string | null> {
  if (path === '') return null;
  const result = await repo.git(['ls-tree', '-z', treeish, '--', path]);
  const record = result.stdout.split('\0').find((part) => part !== '');
  if (record === undefined) return null;
  const tab = record.indexOf('\t');
  if (tab === -1 || record.slice(tab + 1) !== path) return null;
  const [mode, type, oid] = record.slice(0, tab).split(' ');
  if (type !== 'blob' || !isRegularMode(mode ?? '') || oid === undefined) return null;
  return readTextBlob(repo, oid);
}

async function changedFiles(repo: Repo, baseSha: string, sha: string): Promise<string[]> {
  const mergeBaseResult = await repo.git(['merge-base', baseSha, sha]);
  const mergeBase = mergeBaseResult.stdout.trim();
  if (!SHA_PATTERN.test(mergeBase)) {
    throw new Error(`cannot find the merge base of ${sha} and the base branch`);
  }
  const diff = await repo.git(['diff', '--name-only', '-z', '--no-renames', mergeBase, sha]);
  return diff.stdout.split('\0').filter((part) => part !== '');
}

export async function openClash(
  repo: Repo,
  input: { baseSha: string; a: Side; b: Side; run?: string; runId?: string },
): Promise<ClashCase> {
  const runId = input.run ?? input.runId;
  const baseSha = await resolveSha(repo, input.baseSha);
  const aSha = await resolveSha(repo, input.a.sha);
  const bSha = await resolveSha(repo, input.b.sha);

  const mergedIntoBase = await testMerge(repo, baseSha, aSha);
  if (!mergedIntoBase.clean) {
    throw new Error(
      `pull request ${input.a.number} does not merge cleanly into the base; it cannot be repaired as a clash`,
    );
  }
  const mergedA = await commitMerge(
    repo,
    mergedIntoBase.tree,
    [baseSha, aSha],
    `First Train merge of pull request ${input.a.number}`,
    FIXED_DATE,
    runId,
  );

  const mergedIntoBaseB = await testMerge(repo, baseSha, bSha);
  if (!mergedIntoBaseB.clean) {
    throw new Error(
      `pull request ${input.b.number} does not merge cleanly into the base; it cannot be repaired as a clash`,
    );
  }

  const mergeResult = await repo.git(
    ['-c', 'merge.conflictStyle=diff3', 'merge-tree', '--write-tree', '--no-messages', '-z', mergedA, bSha],
    { okCodes: [0, 1] },
  );
  const parsed = parseStages(mergeResult.stdout);

  const clashing: ClashFile[] = [];
  for (const [path, stages] of parsed.paths) {
    const two = stages.get(2);
    const three = stages.get(3);
    let kind: 'content' | 'other' = 'other';
    if (
      two !== undefined &&
      three !== undefined &&
      isRegularMode(two.mode) &&
      isRegularMode(three.mode)
    ) {
      const [textTwo, textThree] = await Promise.all([
        readTextBlob(repo, two.oid),
        readTextBlob(repo, three.oid),
      ]);
      if (textTwo !== null && textThree !== null) kind = 'content';
    }
    const mode =
      kind === 'content'
        ? two!.mode
        : (two ?? three ?? stages.get(1))?.mode ?? '000000';
    clashing.push({ path, kind, mode });
  }
  clashing.sort((x, y) => byText(x.path, y.path));

  const [changedA, changedB] = await Promise.all([
    changedFiles(repo, baseSha, aSha),
    changedFiles(repo, baseSha, bSha),
  ]);
  const allowed = Array.from(new Set([...changedA, ...changedB]))
    .filter((path) => needsPerson([path]) === null)
    .sort(byText);

  return {
    baseSha,
    a: { ...input.a, sha: aSha },
    b: { ...input.b, sha: bSha },
    mergedA,
    treeB: mergedIntoBaseB.tree,
    tree: parsed.tree,
    clashing,
    allowed,
  };
}
