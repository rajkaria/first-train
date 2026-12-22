import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openMirror } from '../src/git/repo.js';
import { fetchBase, fetchPull } from '../src/queue/fetch.js';
import { tempSetup } from './helpers/repo.js';

const { repo, tempDir } = tempSetup();

describe('fetchBase and fetchPull', () => {
  it('fetches the base from another repository and a pull request head', async () => {
    const source = await repo();
    await source.write('a.txt', 'main\n');
    const main = await source.commitAll('main');
    await source.repo.git(['checkout', '--quiet', '-b', 'develop']);
    await source.write('a.txt', 'develop\n');
    const develop = await source.commitAll('develop');
    await source.repo.git(['checkout', '--quiet', '-b', 'pr']);
    await source.write('b.txt', 'pr\n');
    const pr = await source.commitAll('pr');
    await source.repo.git(['update-ref', 'refs/pull/205/head', pr]);

    const cache = await tempDir('first-train-fetch-cache-');
    const mirror = await openMirror(source.dir, join(cache, 'queue.git'));

    const baseSha = await fetchBase(mirror, {
      repo: 'owner/queue',
      base: 'develop',
      baseRepo: 'owner/repo',
      baseCloneUrl: source.dir,
    });
    expect(baseSha).toBe(develop);
    expect(baseSha).not.toBe(main);

    const headSha = await fetchPull(mirror, 205);
    expect(headSha).toBe(pr);
  });
});
