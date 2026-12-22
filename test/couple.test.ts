import { describe, expect, it } from 'vitest';
import { commitMerge, testMerge } from '../src/git/merge.js';
import type { Repo } from '../src/git/repo.js';
import { couple, pairBranch, trainBranch, type Car } from '../src/train/couple.js';
import { commitOnBranch, mirrorSetup } from './helpers/repo.js';

const { repo } = mirrorSetup();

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

    const sha1 = await commitOnBranch(t, baseSha, 'one', { 'one.txt': 'one\n' }, null, 'add one');
    const sha2 = await commitOnBranch(t, baseSha, 'two', { 'two.txt': 'two\n' }, null, 'add two');
    const sha3 = await commitOnBranch(t, baseSha, 'three', { 'three.txt': 'three\n' }, null, 'add three');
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
    await t.source.git(['checkout', '--quiet', '-b', 'rename', baseSha]);
    await t.source.git(['mv', 'f.txt', 'bar.txt']);
    const renameSha = await t.commitAll('rename f');

    const two = [...lines];
    for (let i = 0; i < 24; i += 1) two[i] = `two changed line ${i}\n`;
    const twoSha = await commitOnBranch(t, baseSha, 'two', { 'f.txt': two.join('') }, null, 'edit most of f');

    const three = [...lines];
    for (let i = 25; i < 40; i += 1) three[i] = `three changed line ${i}\n`;
    const threeSha = await commitOnBranch(t, baseSha, 'three', { 'f.txt': three.join('') }, null, 'edit the rest of f');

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
    const sha1 = await commitOnBranch(t, baseSha, 'one', { 'one.txt': 'one\n' }, null, 'add one');
    const sha2 = await commitOnBranch(t, baseSha, 'two', { 'two.txt': 'two\n' }, null, 'add two');
    const cars = [car(1704, 'Add one', sha1), car(1756, 'Add two', sha2)];

    const first = await couple(t.repo, { baseSha, cars });
    const second = await couple(t.repo, { baseSha, cars });

    expect(second.sha).toBe(first.sha);
    const { stdout } = await t.repo.git(['log', '--format=%s', first.sha]);
    const boards = stdout.split('\n').filter((line) => line.startsWith('Board pull request'));
    expect(boards).toHaveLength(2);
  });

  it('gives different commits and branches for another run id and the same tree', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    const baseSha = await t.commitAll('base');
    const sha1 = await commitOnBranch(t, baseSha, 'one', { 'one.txt': 'one\n' }, null, 'add one');
    const sha2 = await commitOnBranch(t, baseSha, 'two', { 'two.txt': 'two\n' }, null, 'add two');
    const cars = [car(1704, 'Add one', sha1), car(1756, 'Add two', sha2)];

    const first = await couple(t.repo, { baseSha, cars, run: 'run-a' });
    const again = await couple(t.repo, { baseSha, cars, run: 'run-a' });
    const other = await couple(t.repo, { baseSha, cars, run: 'run-b' });

    expect(again.sha).toBe(first.sha);
    expect(other.sha).not.toBe(first.sha);
    expect(trainBranch(baseSha, cars, 'run-a')).toBe(trainBranch(baseSha, cars, 'run-a'));
    expect(trainBranch(baseSha, cars, 'run-a')).not.toBe(trainBranch(baseSha, cars, 'run-b'));
    expect(pairBranch(baseSha, [sha1, sha2], 'run-a')).not.toBe(pairBranch(baseSha, [sha1, sha2], 'run-b'));
    const tree = async (sha: string): Promise<string> =>
      (await t.repo.git(['rev-parse', `${sha}^{tree}`])).stdout.trim();
    expect(await tree(other.sha)).toBe(await tree(first.sha));
    const message = (await t.repo.git(['log', '-1', '--format=%B', first.sha])).stdout.trimEnd();
    expect(message.split('\n').at(-1)).toBe('First-Train-Run: run-a');
  });

  it('boards a repaired pair as one car', async () => {
    const t = await repo();
    await t.write('f.txt', 'base\n');
    const baseSha = await t.commitAll('base');
    const a = await commitOnBranch(t, baseSha, 'a', { 'f.txt': 'from a\n' }, null, 'change from a');
    const b = await commitOnBranch(t, baseSha, 'b', { 'f.txt': 'from b\n' }, null, 'change from b');

    await t.checkout('main');
    await t.source.git(['checkout', '--quiet', '-b', 'repair', a]);
    await t.write('f.txt', 'fixed\n');
    await t.source.git(['add', '-A']);
    const { stdout: tree } = await t.source.git(['write-tree']);
    const { stdout: repaired } = await t.source.git([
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
    await t.source.git(['update-ref', 'refs/heads/repair', repairSha]);
    await t.sync();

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

  it('joins list files in the merge commit and keeps every added line', async () => {
    const t = await repo();
    await t.write('CHANGELOG.md', '# Changelog\n- base\n');
    const baseSha = await t.commitAll('base');
    const one = await commitOnBranch(t, baseSha, 'one', { 'CHANGELOG.md': '# Changelog\n- base\n- Added one\n' }, null, 'one');
    const two = await commitOnBranch(t, baseSha, 'two', { 'CHANGELOG.md': '# Changelog\n- base\n- Added two\n' }, null, 'two');
    const three = await commitOnBranch(t, baseSha, 'three', { 'CHANGELOG.md': '# Changelog\n- base\n- Added three\n' }, null, 'three');
    const threeCars = [car(1, 'One', one), car(2, 'Two', two), car(3, 'Three', three)];

    const result = await couple(t.repo, { baseSha, cars: threeCars });

    expect(result.boarded.map((item) => item.id)).toEqual(['1', '2', '3']);
    expect(result.bumped).toEqual([]);
    expect(result.joined).toEqual([
      { car: '2', files: ['CHANGELOG.md'] },
      { car: '3', files: ['CHANGELOG.md'] },
    ]);
    const text = (await t.repo.git(['show', `${result.sha}:CHANGELOG.md`])).stdout;
    expect(text).toContain('- Added one');
    expect(text).toContain('- Added two');
    expect(text).toContain('- Added three');
    expect(text).not.toContain('<<<<<<<');
    expect(text).not.toContain('>>>>>>>');
    const message = (await t.repo.git(['log', '--format=%B', '-n', '1', result.sha])).stdout;
    expect(message).toContain('Both lists kept: CHANGELOG.md');
  });

  it('counts an already contained car as boarded without a new commit', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    const baseSha = await t.commitAll('base');
    const sha1 = await commitOnBranch(t, baseSha, 'one', { 'one.txt': 'one\n' }, null, 'add one');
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

    const pair = pairBranch('c'.repeat(40), ['a'.repeat(40), 'b'.repeat(40), 'e'.repeat(40)]);
    expect(pair).toMatch(/^first-train\/pair-[a-z0-9]+$/);
    const other = pairBranch('c'.repeat(40), ['a'.repeat(40), 'b'.repeat(40), 'f'.repeat(40)]);
    expect(other).toMatch(/^first-train\/pair-[a-z0-9]+$/);
    expect(pair).not.toBe(other);
  });
});
