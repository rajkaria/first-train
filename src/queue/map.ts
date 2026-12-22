import { pool } from '../util/pool.js';
import { commitMerge, testMerge, testMerges } from '../git/merge.js';
import type { Repo } from '../git/repo.js';
import { readBlob } from '../repair/clash.js';
import { canMergeLists, mergeLists } from '../repair/listmerge.js';
import type { Clash } from '../types.js';

export interface MapInput {
  repo: Repo;
  baseSha: string;
  cars: readonly { number: number; sha: string }[];
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
  run?: string;
  runId?: string;
}

export interface ClashMap {
  clashesWithBase: { number: number; files: string[] }[];
  merged: Map<number, string>;
  pairsTested: number;
  clashes: Clash[];
}

const FIXED_DATE = '2000-01-01T00:00:00Z';

async function isSoftClash(repo: Repo, tree: string, files: readonly string[]): Promise<boolean> {
  if (files.length === 0 || !files.every(canMergeLists)) return false;
  for (const path of files) {
    const text = await readBlob(repo, tree, path);
    if (text === null) return false;
    const merged = mergeLists(text);
    if (!merged.ok) return false;
  }
  return true;
}

export async function mapClashes(input: MapInput): Promise<ClashMap> {
  const { repo, baseSha } = input;
  const runId = input.run ?? input.runId;
  const cars = [...input.cars].sort((a, b) => a.number - b.number);
  const merged = new Map<number, string>();
  const clashesWithBase: { number: number; files: string[] }[] = [];

  for (const car of cars) {
    const result = await testMerge(repo, baseSha, car.sha);
    if (!result.clean) {
      clashesWithBase.push({ number: car.number, files: result.files });
      continue;
    }
    const commit = await commitMerge(
      repo,
      result.tree,
      [baseSha, car.sha],
      `First Train test merge of pull request ${car.number}`,
      FIXED_DATE,
      runId,
    );
    merged.set(car.number, commit);
  }

  const paired = cars.filter((car) => merged.has(car.number));
  const pairs: { a: number; b: number; sha: string }[] = [];
  for (let i = 0; i < paired.length; i += 1) {
    const a = paired[i]!;
    for (let j = i + 1; j < paired.length; j += 1) {
      const b = paired[j]!;
      pairs.push({ a: a.number, b: b.number, sha: b.sha });
    }
  }

  const chunks: typeof pairs[] = [];
  for (let i = 0; i < pairs.length; i += 200) {
    chunks.push(pairs.slice(i, i + 200));
  }

  const clashes: Clash[] = [];
  let done = 0;
  await pool(chunks, input.concurrency ?? 4, async (chunk) => {
    const results = await testMerges(
      repo,
      chunk.map((pair) => ({ ours: merged.get(pair.a)!, theirs: pair.sha })),
    );
    for (let i = 0; i < chunk.length; i += 1) {
      const pair = chunk[i]!;
      const result = results[i]!;
      if (!result.clean) {
        const soft = await isSoftClash(repo, result.tree, result.files);
        clashes.push(soft ? { a: pair.a, b: pair.b, files: result.files, soft: true } : { a: pair.a, b: pair.b, files: result.files });
      }
    }
    done += chunk.length;
    input.onProgress?.(done, pairs.length);
  });

  clashes.sort((x, y) => x.a - y.a || x.b - y.b);
  clashesWithBase.sort((x, y) => x.number - y.number);

  return {
    clashesWithBase,
    merged,
    pairsTested: pairs.length,
    clashes,
  };
}
