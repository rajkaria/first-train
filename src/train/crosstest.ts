import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commitMerge, testMerge } from '../git/merge.js';
import { resolveSha, type Repo } from '../git/repo.js';
import { isTestFile } from '../repair/inspect.js';
import type { Side } from '../repair/clash.js';
import { byText, shortHash } from '../util/text.js';
import { removeTempDir } from '../util/temp.js';
import type { Light } from './locate.js';

const SHA_PATTERN = /^[0-9a-f]{40}$/;

interface CrossInput {
  baseSha: string;
  code: Side;
  tests: Side;
  run?: string;
  runId?: string;
}

interface TreeEntry {
  mode: string;
  oid: string;
}

export interface CrossResult {
  code: number;
  tests: number;
  light: Light;
  failures: string[];
  url: string;
  testFiles: string[];
}

async function committerDate(repo: Repo, sha: string): Promise<string> {
  const { stdout } = await repo.git(['show', '-s', '--format=%cI', sha]);
  const date = stdout.trim();
  if (date === '') {
    throw new Error(`cannot read the committer date of ${sha}`);
  }
  return date;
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

async function entryAt(repo: Repo, sha: string, path: string): Promise<TreeEntry | null> {
  const result = await repo.git(['ls-tree', '-z', sha, '--', path]);
  const record = result.stdout.split('\0').find((part) => part !== '');
  if (record === undefined) return null;
  const tab = record.indexOf('\t');
  if (tab === -1 || record.slice(tab + 1) !== path) return null;
  const [mode, type, oid] = record.slice(0, tab).split(' ');
  if (type !== 'blob' || mode === undefined || oid === undefined) return null;
  return { mode, oid };
}

async function treeWithFiles(
  repo: Repo,
  tree: string,
  files: readonly { path: string; entry: TreeEntry }[],
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-cross-'));
  try {
    const env = { GIT_INDEX_FILE: join(dir, 'index') };
    await repo.git(['read-tree', tree], { env });
    for (const file of files) {
      await repo.git(
        ['update-index', '--add', '--cacheinfo', file.entry.mode, file.entry.oid, file.path],
        { env },
      );
    }
    const written = await repo.git(['write-tree'], { env });
    return written.stdout.trim();
  } finally {
    await removeTempDir(dir);
  }
}

export async function crossCommit(
  repo: Repo,
  input: CrossInput,
): Promise<{ sha: string; testFiles: string[]; skipped: string[] } | null> {
  const baseSha = await resolveSha(repo, input.baseSha);
  const codeSha = await resolveSha(repo, input.code.sha);
  const testsSha = await resolveSha(repo, input.tests.sha);
  const runId = input.run ?? input.runId;

  const testChanged = (await changedFiles(repo, baseSha, testsSha))
    .filter(isTestFile)
    .sort(byText);
  if (testChanged.length === 0) return null;

  const merged = await testMerge(repo, baseSha, codeSha);
  if (!merged.clean) {
    throw new Error(
      `pull request ${input.code.number} does not merge cleanly into the base; it cannot be cross-tested`,
    );
  }
  const date = await committerDate(repo, baseSha);
  const mergedCode = await commitMerge(
    repo,
    merged.tree,
    [baseSha, codeSha],
    `First Train merge of pull request ${input.code.number}`,
    date,
    runId,
  );

  const files: { path: string; entry: TreeEntry }[] = [];
  const skipped: string[] = [];
  for (const path of testChanged) {
    const entry = await entryAt(repo, testsSha, path);
    if (entry === null) {
      skipped.push(path);
      continue;
    }
    files.push({ path, entry });
  }

  const tree = files.length === 0 ? merged.tree : await treeWithFiles(repo, merged.tree, files);
  const sha = await commitMerge(
    repo,
    tree,
    [mergedCode],
    `First Train cross test of pull request ${input.tests.number} on pull request ${input.code.number}`,
    date,
    runId,
  );
  return { sha, testFiles: files.map((file) => file.path), skipped };
}

export async function crossTest(input: {
  repo: Repo;
  baseSha: string;
  a: Side;
  b: Side;
  runId?: string;
  run: (
    sha: string,
    name: string,
  ) => Promise<{ light: Light; url: string; newFailures: string[] }>;
}): Promise<CrossResult[]> {
  const results: CrossResult[] = [];
  const directions: [Side, Side][] = [
    [input.a, input.b],
    [input.b, input.a],
  ];
  for (const [code, tests] of directions) {
    const commit = await crossCommit(input.repo, {
      baseSha: input.baseSha,
      code,
      tests,
      ...(input.runId === undefined ? {} : { runId: input.runId }),
    });
    if (commit === null) {
      results.push({
        code: code.number,
        tests: tests.number,
        light: 'unknown',
        failures: [],
        url: '',
        testFiles: [],
      });
      continue;
    }
    const name =
      input.runId === undefined || input.runId === ''
        ? `first-train/cross-${shortHash(commit.sha)}`
        : `first-train/cross-${shortHash(commit.sha, input.runId)}`;
    const outcome = await input.run(commit.sha, name);
    results.push({
      code: code.number,
      tests: tests.number,
      light: outcome.light,
      failures: outcome.newFailures,
      url: outcome.url,
      testFiles: commit.testFiles,
    });
  }
  return results;
}

export function crossSentence(results: readonly CrossResult[]): string {
  const parts: string[] = [];
  for (const result of results) {
    if (result.testFiles.length === 0) {
      parts.push(`${result.tests} has no test files to run on ${result.code}.`);
      continue;
    }
    if (result.light === 'unknown') {
      parts.push(`The run of ${result.code} with the tests of ${result.tests} did not finish.`);
      continue;
    }
    if (result.light === 'green') {
      parts.push(`${result.code} passes the tests of ${result.tests}.`);
      continue;
    }
    const count = result.failures.length;
    if (count === 0) {
      parts.push(`${result.code} fails the tests of ${result.tests}.`);
    } else {
      parts.push(
        `${result.code} fails ${count} ${count === 1 ? 'test' : 'tests'} of ${result.tests}.`,
      );
    }
  }
  return parts.join(' ');
}
