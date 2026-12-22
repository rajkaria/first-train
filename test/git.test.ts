import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commitMerge, testMerge, testMerges } from '../src/git/merge.js';
import { assertSafeRef, fetchRefs, openMirror, resolveSha } from '../src/git/repo.js';
import { mirrorSetup } from './helpers/repo.js';

const { repo, tempDir } = mirrorSetup();

describe('testMerge', () => {
  it('merges non-overlapping changes cleanly', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    await t.commitAll('base');
    await t.branch('ours');
    await t.branch('theirs');

    await t.checkout('ours');
    await t.write('ours.txt', 'ours\n');
    const ours = await t.commitAll('ours');

    await t.checkout('theirs');
    await t.write('theirs.txt', 'theirs\n');
    const theirs = await t.commitAll('theirs');

    const result = await testMerge(t.repo, ours, theirs);
    expect(result.clean).toBe(true);
    expect(result.files).toEqual([]);
    expect(result.tree).toMatch(/^[0-9a-f]{40}$/);
  });

  it('names the file when two cars edit the same line', async () => {
    const t = await repo();
    await t.write('f.txt', 'hello\n');
    await t.commitAll('base');
    await t.branch('ours');
    await t.branch('theirs');

    await t.checkout('ours');
    await t.write('f.txt', 'hello ours\n');
    const ours = await t.commitAll('ours');

    await t.checkout('theirs');
    await t.write('f.txt', 'hello theirs\n');
    const theirs = await t.commitAll('theirs');

    const result = await testMerge(t.repo, ours, theirs);
    expect(result.clean).toBe(false);
    expect(result.files).toEqual(['f.txt']);
  });

  it('names the file when one side deletes what the other edits', async () => {
    const t = await repo();
    await t.write('f.txt', 'hello\n');
    await t.commitAll('base');
    await t.branch('ours');
    await t.branch('theirs');

    await t.checkout('ours');
    await t.write('f.txt', 'changed\n');
    const ours = await t.commitAll('ours');

    await t.checkout('theirs');
    await t.source.git(['rm', '--quiet', 'f.txt']);
    const theirs = await t.commitAll('theirs');

    const result = await testMerge(t.repo, ours, theirs);
    expect(result.clean).toBe(false);
    expect(result.files).toEqual(['f.txt']);
  });

  it('names the file when both add the same new file with different content', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    await t.commitAll('base');
    await t.branch('ours');
    await t.branch('theirs');

    await t.checkout('ours');
    await t.write('new.txt', 'ours\n');
    const ours = await t.commitAll('ours');

    await t.checkout('theirs');
    await t.write('new.txt', 'theirs\n');
    const theirs = await t.commitAll('theirs');

    const result = await testMerge(t.repo, ours, theirs);
    expect(result.clean).toBe(false);
    expect(result.files).toEqual(['new.txt']);
  });

  it('handles file names with spaces and accents', async () => {
    const t = await repo();
    await t.write('with space.txt', 'base\n');
    await t.write('café.txt', 'base\n');
    await t.commitAll('base');
    await t.branch('ours');
    await t.branch('theirs');

    await t.checkout('ours');
    await t.write('with space.txt', 'ours\n');
    await t.write('café.txt', 'ours\n');
    const ours = await t.commitAll('ours');

    await t.checkout('theirs');
    await t.write('with space.txt', 'theirs\n');
    await t.write('café.txt', 'theirs\n');
    const theirs = await t.commitAll('theirs');

    const result = await testMerge(t.repo, ours, theirs);
    expect(result.clean).toBe(false);
    expect(result.files).toEqual(['café.txt', 'with space.txt']);
  });

  it('throws on a missing sha instead of reporting a clash', async () => {
    const t = await repo();
    await t.write('f.txt', 'base\n');
    const base = await t.commitAll('base');
    await expect(testMerge(t.repo, base, '0'.repeat(40))).rejects.toThrow();
  });
});

describe('testMerges', () => {
  it('matches testMerge on mixed clean and clashing pairs with spaces in names', async () => {
    const t = await repo();
    await t.write('shared file.txt', 'base\n');
    await t.write('clean.txt', 'base\n');
    await t.commitAll('base');
    for (const name of ['p1', 'p2', 'p3', 'p4']) await t.branch(name);

    await t.checkout('p1');
    await t.write('shared file.txt', 'p1\n');
    const p1 = await t.commitAll('p1');

    await t.checkout('p2');
    await t.write('shared file.txt', 'p2\n');
    const p2 = await t.commitAll('p2');

    await t.checkout('p3');
    await t.write('p3 file.txt', 'p3\n');
    const p3 = await t.commitAll('p3');

    await t.checkout('p4');
    await t.write('clean.txt', 'p4\n');
    const p4 = await t.commitAll('p4');

    const pairs = [
      { ours: p1, theirs: p2 },
      { ours: p1, theirs: p3 },
      { ours: p2, theirs: p3 },
      { ours: p3, theirs: p4 },
    ];
    const batch = await testMerges(t.repo, pairs);
    const single = await Promise.all(pairs.map((pair) => testMerge(t.repo, pair.ours, pair.theirs)));
    expect(batch).toEqual(single);
    expect(batch[0]!.clean).toBe(false);
    expect(batch[0]!.files).toEqual(['shared file.txt']);
    expect(batch[1]!.clean).toBe(true);
    expect(batch[3]!.clean).toBe(true);
  });

  it('returns nothing for no pairs', async () => {
    const t = await repo();
    expect(await testMerges(t.repo, [])).toEqual([]);
  });

  it('refuses a sha that is not 40 hex characters before calling git', async () => {
    let called = false;
    const fake = {
      dir: '',
      async git() {
        called = true;
        return { code: 0, stdout: '', stderr: '', timedOut: false };
      },
    };
    await expect(testMerges(fake, [{ ours: 'abc', theirs: '0'.repeat(40) }])).rejects.toThrow(/40 character/);
    expect(called).toBe(false);
  });

  it('throws when merge-tree gives a different number of answers', async () => {
    const fake = {
      dir: '',
      async git() {
        return { code: 0, stdout: `1\0${'a'.repeat(40)}\0\0`, stderr: '', timedOut: false };
      },
    };
    await expect(
      testMerges(fake, [
        { ours: '0'.repeat(40), theirs: '1'.repeat(40) },
        { ours: '0'.repeat(40), theirs: '2'.repeat(40) },
      ]),
    ).rejects.toThrow(/answered 1 merges for 2 pairs/);
  });

  it('throws when git exits with an error', async () => {
    const t = await repo();
    await t.write('a.txt', 'a\n');
    const base = await t.commitAll('base');
    await expect(testMerges(t.repo, [{ ours: base, theirs: '0'.repeat(40) }])).rejects.toThrow();
  });
});

describe('commitMerge', () => {
  it('is repeatable with the same date', async () => {
    const t = await repo();
    await t.write('f.txt', 'x\n');
    const base = await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();
    const date = '2024-01-02T03:04:05Z';

    const first = await commitMerge(t.repo, tree, [base], 'merge message', date);
    const second = await commitMerge(t.repo, tree, [base], 'merge message', date);

    expect(first).toMatch(/^[0-9a-f]{40}$/);
    expect(second).toBe(first);
  });

  it('sets the First Train identity and honors the date on both dates', async () => {
    const t = await repo();
    await t.write('f.txt', 'x\n');
    const base = await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();

    const sha = await commitMerge(t.repo, tree, [base], 'merge message', '2024-01-02T03:04:05Z');
    const who = (await t.repo.git(['show', '-s', '--format=%an%x00%ae%x00%cn%x00%ce', sha])).stdout;
    expect(who.trimEnd().split('\0').slice(0, 4)).toEqual([
      'First Train',
      'first-train@users.noreply.github.com',
      'First Train',
      'first-train@users.noreply.github.com',
    ]);

    const dates = (await t.repo.git(['show', '-s', '--format=%aI%x00%cI', sha])).stdout;
    const [authorDate, committerDate] = dates.trimEnd().split('\0');
    expect(authorDate).toBe(committerDate);
  });

  it('adds a cleaned run id as the last line of the message', async () => {
    const t = await repo();
    await t.write('f.txt', 'x\n');
    const base = await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();

    const sha = await commitMerge(
      t.repo,
      tree,
      [base],
      'merge message',
      '2024-01-02T03:04:05Z',
      'run / bad!',
    );
    const message = (await t.repo.git(['log', '-1', '--format=%B', sha])).stdout.trimEnd();
    expect(message.split('\n').at(-1)).toBe('First-Train-Run: runbad');
  });

  it('uses a different date to make a different sha', async () => {
    const t = await repo();
    await t.write('f.txt', 'x\n');
    const base = await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();

    const a = await commitMerge(t.repo, tree, [base], 'msg', '2024-01-02T03:04:05Z');
    const b = await commitMerge(t.repo, tree, [base], 'msg', '2024-01-03T03:04:05Z');
    expect(a).not.toBe(b);
  });
});

describe('repo', () => {
  it('resolveSha returns a full sha and throws when missing', async () => {
    const t = await repo();
    await t.write('f.txt', 'x\n');
    const base = await t.commitAll('base');

    expect(await resolveSha(t.repo, 'HEAD')).toBe(base);
    expect(base).toMatch(/^[0-9a-f]{40}$/);
    await expect(resolveSha(t.repo, 'refs/heads/nope')).rejects.toThrow();
  });

  it('openMirror creates a bare repo and fetchRefs brings refs across', async () => {
    const src = await repo();
    await src.write('f.txt', 'x\n');
    const main = await src.commitAll('base');
    await src.branch('feature');
    await src.checkout('feature');
    await src.write('g.txt', 'y\n');
    const feature = await src.commitAll('feature');

    const mirrorDir = await tempDir('first-train-mirror-');
    const mirror = await openMirror(src.dir, join(mirrorDir, 'mirror.git'));
    await fetchRefs(mirror, [
      'refs/heads/main:refs/first-train/main',
      'refs/heads/feature:refs/first-train/feature',
    ]);

    expect(await resolveSha(mirror, 'refs/first-train/main')).toBe(main);
    expect(await resolveSha(mirror, 'refs/first-train/feature')).toBe(feature);
  });

  it('assertSafeRef refuses unsafe refs and accepts safe ones', () => {
    for (const bad of ['', '-lead', 'a b', 'a..b', 'a~b', 'a^b', 'a:b', 'a?b', 'a*b', 'a[b', 'a\\b', 'a\nb']) {
      expect(() => assertSafeRef(bad)).toThrow();
    }
    for (const good of ['refs/heads/main', 'refs/pull/1/head', 'a-b', 'a/b', 'a_b', 'a.b']) {
      expect(() => assertSafeRef(good)).not.toThrow();
    }
  });
});
