import { afterEach, describe, expect, it } from 'vitest';
import { commitMerge, testMerge } from '../src/git/merge.js';
import type { Repo } from '../src/git/repo.js';
import { couple, pairBranch, trainBranch, type Car } from '../src/train/couple.js';
import { makeRepo, type TestRepo } from './helpers/repo.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function repo(): Promise<TestRepo> {
  const t = await makeRepo();
  cleanups.push(t.cleanup);
  return t;
}

async function commitOnBranch(
  t: TestRepo,
  baseSha: string,
  name: string,
  files: Record<string, string>,
  message: string,
): Promise<string> {
  await t.checkout('main');
  await t.repo.git(['checkout', '--quiet', '-b', name, baseSha]);
  for (const [path, content] of Object.entries(files)) {
    await t.write(path, content);
  }
  return t.commitAll(message);
}

function car(id: number, title: string, sha: string): Car {
  return { id: String(id), numbers: [id], title, sha };
}

async function combinedMerge(repo: Repo, baseSha: string, a: string, b: string): Promise<string> {
  const first = await testMerge(repo, baseSha, a);
  const head = await commitMerge(repo, first.tree, [baseSha, a], 'merge a into base');
  const second = await testMerge(repo, head, b);
  if (!second.clean) throw new Error('expected the pair to merge cleanly');
  return commitMerge(repo, second.tree, [head, b], 'merge b into head');
}

describe('couple', () => {
  it('boards three cars and keeps every author in the history', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    const baseSha = await t.commitAll('base');

    const sha1 = await commitOnBranch(t, baseSha, 'one', { 'one.txt': 'one\n' }, 'add one');
    const sha2 = await commitOnBranch(t, baseSha, 'two', { 'two.txt': 'two\n' }, 'add two');
    const sha3 = await commitOnBranch(t, baseSha, 'three', { 'three.txt': 'three\n' }, 'add three');
    const cars = [car(1704, 'Add one', sha1), car(1756, 'Add two', sha2), car(1800, 'Add three', sha3)];

    const result = await couple(t.repo, { baseSha, cars });

    expect(result.boarded.map((c) => c.id)).toEqual(['1704', '1756', '1800']);
    expect(result.bumped).toEqual([]);
    expect(result.sha).not.toBe(baseSha);

    const { stdout } = await t.repo.git(['log', '--format=%s', result.sha]);
    const subjects = stdout.trim().split('\n');
    expect(subjects).toContain('add one');
    expect(subjects).toContain('add two');
    expect(subjects).toContain('add three');
    expect(subjects).toContain('Board pull request 1704: Add one');
    expect(subjects).toContain('Board pull request 1756: Add two');
    expect(subjects).toContain('Board pull request 1800: Add three');

    const top = await t.repo.git(['rev-list', '--parents', '-n', '1', result.sha]);
    const parents = top.stdout.trim().split(' ').slice(1);
    expect(parents[1]).toBe(sha3);
  });

  it('bumps a three-way clash that no pair shows', async () => {
    const t = await repo();
    const lines = Array.from({ length: 40 }, (_, i) => `line ${String(i).padStart(2, '0')} some common text here\n`);
    await t.write('f.txt', lines.join(''));
    const baseSha = await t.commitAll('base');

    await t.checkout('main');
    await t.repo.git(['checkout', '--quiet', '-b', 'rename', baseSha]);
    await t.repo.git(['mv', 'f.txt', 'bar.txt']);
    const renameSha = await t.commitAll('rename f');

    const two = [...lines];
    for (let i = 0; i < 24; i += 1) two[i] = `two changed line ${i}\n`;
    const twoSha = await commitOnBranch(t, baseSha, 'two', { 'f.txt': two.join('') }, 'edit most of f');

    const three = [...lines];
    for (let i = 25; i < 40; i += 1) three[i] = `three changed line ${i}\n`;
    const threeSha = await commitOnBranch(t, baseSha, 'three', { 'f.txt': three.join('') }, 'edit the rest of f');

    await combinedMerge(t.repo, baseSha, renameSha, twoSha);
    await combinedMerge(t.repo, baseSha, renameSha, threeSha);
    await combinedMerge(t.repo, baseSha, twoSha, threeSha);

    const cars = [
      car(1704, 'Rename f', renameSha),
      car(1756, 'Edit most of f', twoSha),
      car(1800, 'Edit the rest of f', threeSha),
    ];
    const result = await couple(t.repo, { baseSha, cars });

    expect(result.boarded.map((c) => c.id)).toEqual(['1704', '1756']);
    expect(result.bumped.map((b) => b.car.id)).toEqual(['1800']);
    expect(result.bumped[0]?.files).toEqual(['f.txt']);
  });

  it('gives the same sha for the same base and cars', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    const baseSha = await t.commitAll('base');
    const sha1 = await commitOnBranch(t, baseSha, 'one', { 'one.txt': 'one\n' }, 'add one');
    const sha2 = await commitOnBranch(t, baseSha, 'two', { 'two.txt': 'two\n' }, 'add two');
    const cars = [car(1704, 'Add one', sha1), car(1756, 'Add two', sha2)];

    const first = await couple(t.repo, { baseSha, cars });
    const second = await couple(t.repo, { baseSha, cars });

    expect(second.sha).toBe(first.sha);
    const { stdout } = await t.repo.git(['log', '--format=%s', first.sha]);
    const boards = stdout.split('\n').filter((line) => line.startsWith('Board pull request'));
    expect(boards).toHaveLength(2);
  });

  it('boards a repaired pair as one car', async () => {
    const t = await repo();
    await t.write('f.txt', 'base\n');
    const baseSha = await t.commitAll('base');
    const a = await commitOnBranch(t, baseSha, 'a', { 'f.txt': 'from a\n' }, 'change from a');
    const b = await commitOnBranch(t, baseSha, 'b', { 'f.txt': 'from b\n' }, 'change from b');

    await t.checkout('main');
    await t.repo.git(['checkout', '--quiet', '-b', 'repair', a]);
    await t.write('f.txt', 'fixed\n');
    await t.repo.git(['add', '-A']);
    const { stdout: tree } = await t.repo.git(['write-tree']);
    const { stdout: repaired } = await t.repo.git([
      'commit-tree',
      tree.trim(),
      '-p',
      a,
      '-p',
      b,
      '-m',
      'repair the clash',
    ]);
    const repairSha = repaired.trim();

    const cars: Car[] = [
      { id: '1704+1756', numbers: [1704, 1756], title: 'Fix clash', sha: repairSha },
    ];
    const result = await couple(t.repo, { baseSha, cars });

    expect(result.boarded).toEqual(cars);
    expect(result.bumped).toEqual([]);
    const { stdout } = await t.repo.git(['log', '--format=%s', result.sha]);
    expect(stdout).toContain('Board repaired pair 1704+1756: Fix clash');
    expect(stdout).toContain('change from a');
    expect(stdout).toContain('change from b');
    expect(stdout).toContain('repair the clash');
  });

  it('counts an already contained car as boarded without a new commit', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    const baseSha = await t.commitAll('base');
    const sha1 = await commitOnBranch(t, baseSha, 'one', { 'one.txt': 'one\n' }, 'add one');
    const c = car(1704, 'Add one', sha1);

    const result = await couple(t.repo, { baseSha, cars: [c, c] });

    expect(result.boarded).toEqual([c, c]);
    const { stdout } = await t.repo.git(['log', '--format=%s', result.sha]);
    const boards = stdout.split('\n').filter((line) => line.startsWith('Board pull request'));
    expect(boards).toHaveLength(1);
  });
});

describe('branch names', () => {
  it('names train and pair branches from content', () => {
    const cars = [car(1704, 'a', 'a'.repeat(40)), car(1756, 'b', 'b'.repeat(40))];
    const train = trainBranch('c'.repeat(40), cars);
    expect(train).toMatch(/^first-train\/[a-z0-9-]+$/);
    expect(trainBranch('c'.repeat(40), cars)).toBe(train);
    expect(train).not.toBe(trainBranch('d'.repeat(40), cars));

    const pair = pairBranch('c'.repeat(40), ['a'.repeat(40), 'b'.repeat(40)], 1);
    expect(pair).toMatch(/^first-train\/pair-[a-z0-9]+$/);
    const again = pairBranch('c'.repeat(40), ['a'.repeat(40), 'b'.repeat(40)], 2);
    expect(again).toMatch(/^first-train\/again-2-[a-z0-9]+$/);
    expect(pair).not.toBe(again);
  });
});
