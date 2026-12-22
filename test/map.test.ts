import { describe, expect, it } from 'vitest';
import { mapClashes } from '../src/queue/map.js';
import { commitOnBranch, tempSetup } from './helpers/repo.js';

const { repo } = tempSetup();

describe('mapClashes', () => {
  it('finds a clashing pair and a pull request that clashes with the base', async () => {
    const t = await repo();
    await t.write('shared.txt', 'line\n');
    await t.write('pair.txt', 'hello\n');
    await t.write('only-one.txt', 'one\n');
    const initial = await t.commitAll('initial');

    await t.branch('pr1');
    await t.branch('pr2');
    await t.branch('pr3');

    await t.checkout('pr1');
    await t.write('pair.txt', 'hello pr1\n');
    await t.write('only-one.txt', 'pr1\n');
    const pr1 = await t.commitAll('pr1');

    await t.checkout('pr2');
    await t.write('pair.txt', 'hello pr2\n');
    const pr2 = await t.commitAll('pr2');

    await t.checkout('pr3');
    await t.write('shared.txt', 'pr3\n');
    const pr3 = await t.commitAll('pr3');

    await t.checkout('main');
    await t.write('shared.txt', 'main\n');
    const base = await t.commitAll('base moved');

    const progress: number[] = [];
    const result = await mapClashes({
      repo: t.repo,
      baseSha: base,
      cars: [
        { number: 1, sha: pr1 },
        { number: 2, sha: pr2 },
        { number: 3, sha: pr3 },
      ],
      onProgress: (_done, total) => progress.push(total),
    });

    expect(result.clashesWithBase).toEqual([{ number: 3, files: ['shared.txt'] }]);
    expect(result.pairsTested).toBe(1);
    expect(result.clashes).toEqual([{ a: 1, b: 2, files: ['pair.txt'] }]);
    expect([...result.merged.keys()].sort((a, b) => a - b)).toEqual([1, 2]);
    expect(result.merged.get(1)).toMatch(/^[0-9a-f]{40}$/);
    expect(progress.every((total) => total === 1)).toBe(true);
    expect(initial).not.toBe(base);
  });

  it('marks a clash that only touches joinable lists as soft', async () => {
    const t = await repo();
    await t.write('CHANGELOG.md', '# Changelog\n- base\n');
    const base = await t.commitAll('base');
    const one = await commitOnBranch(t, base, 'one', { 'CHANGELOG.md': '# Changelog\n- base\n- Added one\n' }, null, 'one');
    const two = await commitOnBranch(t, base, 'two', { 'CHANGELOG.md': '# Changelog\n- base\n- Added two\n' }, null, 'two');

    const result = await mapClashes({
      repo: t.repo,
      baseSha: base,
      cars: [{ number: 1, sha: one }, { number: 2, sha: two }],
    });

    expect(result.clashes).toEqual([{ a: 1, b: 2, files: ['CHANGELOG.md'], soft: true }]);
  });

  it('makes the same merge commits on a second run', async () => {
    const t = await repo();
    await t.write('a.txt', 'a\n');
    const base = await t.commitAll('base');
    await t.branch('pr1');
    await t.checkout('pr1');
    await t.write('b.txt', 'b\n');
    const pr1 = await t.commitAll('pr1');

    const first = await mapClashes({ repo: t.repo, baseSha: base, cars: [{ number: 1, sha: pr1 }] });
    const second = await mapClashes({ repo: t.repo, baseSha: base, cars: [{ number: 1, sha: pr1 }] });
    expect(second.merged.get(1)).toBe(first.merged.get(1));
    expect(first.pairsTested).toBe(0);
  });
});
