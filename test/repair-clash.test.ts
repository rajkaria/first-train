import { rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openClash, readBlob } from '../src/repair/clash.js';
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

describe('openClash', () => {
  it('opens a content clash with diff3 markers', async () => {
    const t = await repo();
    await t.write('f.txt', 'base\n');
    const base = await t.commitAll('base');
    await t.branch('a');
    await t.branch('b');

    await t.checkout('a');
    await t.write('f.txt', 'from a\n');
    const a = await t.commitAll('a');

    await t.checkout('b');
    await t.write('f.txt', 'from b\n');
    const b = await t.commitAll('b');

    const clash = await openClash(t.repo, {
      baseSha: base,
      a: { number: 1, title: 'A', sha: a },
      b: { number: 2, title: 'B', sha: b },
    });

    expect(clash.clashing).toEqual([{ path: 'f.txt', kind: 'content', mode: '100644' }]);
    expect(clash.allowed).toContain('f.txt');
    expect(clash.mergedA).toMatch(/^[0-9a-f]{40}$/);
    const text = await readBlob(t.repo, clash.tree, 'f.txt');
    expect(text).toContain('<<<<<<< ');
    expect(text).toContain('||||||| ');
    expect(text).toContain('=======');
    expect(await readBlob(t.repo, clash.tree, 'missing.txt')).toBeNull();
  });

  it('marks delete against edit as other', async () => {
    const t = await repo();
    await t.write('gone.txt', 'base\n');
    const base = await t.commitAll('base');
    await t.branch('a');
    await t.branch('b');

    await t.checkout('a');
    await t.repo.git(['rm', '--quiet', 'gone.txt']);
    const a = await t.commitAll('a');

    await t.checkout('b');
    await t.write('gone.txt', 'edited\n');
    const b = await t.commitAll('b');

    const clash = await openClash(t.repo, {
      baseSha: base,
      a: { number: 1, title: 'A', sha: a },
      b: { number: 2, title: 'B', sha: b },
    });
    expect(clash.clashing.map((file) => file.path)).toEqual(['gone.txt']);
    expect(clash.clashing[0]!.kind).toBe('other');
  });

  it('handles a file both sides added', async () => {
    const t = await repo();
    await t.write('base.txt', 'base\n');
    const base = await t.commitAll('base');
    await t.branch('a');
    await t.branch('b');

    await t.checkout('a');
    await t.write('new.txt', 'from a\n');
    const a = await t.commitAll('a');

    await t.checkout('b');
    await t.write('new.txt', 'from b\n');
    const b = await t.commitAll('b');

    const clash = await openClash(t.repo, {
      baseSha: base,
      a: { number: 1, title: 'A', sha: a },
      b: { number: 2, title: 'B', sha: b },
    });
    expect(clash.clashing[0]).toMatchObject({ path: 'new.txt', kind: 'content' });
  });

  it('marks a symlink against text as other', async () => {
    const t = await repo();
    await t.write('f.txt', 'base\n');
    const base = await t.commitAll('base');
    await t.branch('a');
    await t.branch('b');

    await t.checkout('a');
    await rm(join(t.dir, 'f.txt'));
    await symlink('elsewhere', join(t.dir, 'f.txt'));
    const a = await t.commitAll('a');

    await t.checkout('b');
    await t.write('f.txt', 'edited\n');
    const b = await t.commitAll('b');

    const clash = await openClash(t.repo, {
      baseSha: base,
      a: { number: 1, title: 'A', sha: a },
      b: { number: 2, title: 'B', sha: b },
    });
    expect(clash.clashing[0]).toMatchObject({ path: 'f.txt', kind: 'other' });
  });
});
