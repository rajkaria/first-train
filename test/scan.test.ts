import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFakeGitHub } from '../src/github/fake.js';
import { scan } from '../src/queue/scan.js';
import { scanText } from '../src/report/scan-text.js';
import type { PullRequest } from '../src/types.js';
import { makeRepo, type TestRepo } from './helpers/repo.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function setup(): Promise<{ source: TestRepo; cache: string }> {
  const source = await makeRepo();
  cleanups.push(source.cleanup);
  const cache = await mkdtemp(join(tmpdir(), 'first-train-cache-'));
  cleanups.push(() => rm(cache, { recursive: true, force: true }));
  return { source, cache };
}

function pull(number: number, overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    number,
    title: `Pull ${number}`,
    author: 'alice',
    headSha: 'wrong-sha',
    baseRef: 'main',
    createdAt: '2024-01-01T00:00:00Z',
    updatedAt: '2024-01-02T00:00:00Z',
    isDraft: false,
    mergeable: 'MERGEABLE',
    checks: 'passed',
    approved: false,
    additions: 1,
    deletions: 0,
    url: `https://github.com/owner/repo/pull/${number}`,
    ...overrides,
  };
}

describe('scan', () => {
  it('maps clashes from a local clone URL and writes a clean report', async () => {
    const { source, cache } = await setup();
    await source.write('pair.txt', 'hello\n');
    await source.write('base.txt', 'line\n');
    await source.commitAll('base');

    await source.branch('pr1');
    await source.branch('pr2');

    await source.checkout('pr1');
    await source.write('pair.txt', 'hello pr1\n');
    const pr1 = await source.commitAll('pr1');

    await source.checkout('pr2');
    await source.write('pair.txt', 'hello pr2\n');
    const pr2 = await source.commitAll('pr2');

    await source.checkout('main');
    const main = await source.sha('main');

    await source.repo.git(['update-ref', 'refs/pull/1/head', pr1]);
    await source.repo.git(['update-ref', 'refs/pull/2/head', pr2]);

    const fake = createFakeGitHub();
    fake.state.repos['owner/repo'] = { defaultBranch: 'main', private: false };
    fake.state.pulls = [
      pull(1, { title: '\u001b[31mRed\u001b[0m title' }),
      pull(2),
      pull(3, { isDraft: true }),
      pull(5),
    ];

    const result = await scan({
      repo: 'owner/repo',
      github: fake.github,
      cacheDir: cache,
      cloneUrl: source.dir,
      now: () => new Date('2024-06-01T12:00:00Z'),
    });

    expect(result.base).toBe('main');
    expect(result.baseSha).toBe(main);
    expect(result.open).toBe(4);
    expect(result.read).toBe(4);
    expect(result.ready.map((p) => p.number)).toEqual([1, 2]);
    expect(result.notReady).toEqual([
      { number: 3, reason: 'draft' },
      { number: 5, reason: 'could not be fetched' },
    ]);
    expect(result.ready.find((p) => p.number === 1)?.headSha).toBe(pr1);
    expect(result.ready.find((p) => p.number === 2)?.headSha).toBe(pr2);
    expect(result.pairsTested).toBe(1);
    expect(result.clashes).toEqual([{ a: 1, b: 2, files: ['pair.txt'] }]);
    expect(result.train).toEqual([1]);

    const text = scanText(result);
    expect(text).toContain('2 pull requests in owner/repo look ready to merge.');
    expect(text).toContain('2 of them clash with at least one other.');
    expect(text).toContain('1 can land together:');
    expect(text).toContain('#1');
    expect(text).toContain('Red title');
    expect(text).not.toContain('\u001b');
    expect(text).not.toContain('\x07');
    expect(text).toContain('Read 4 of 4 open. Tested 1 pairs.');
    expect(text).toContain(`Base ${main.slice(0, 7)}.`);
    expect(text).toContain('No code from the pull requests was run.');
    expect([...text].every((ch) => ch === '\n' || (ch >= ' ' && ch <= '~'))).toBe(true);
    expect(text.startsWith('2 pull requests')).toBe(true);
  });

  it('says how many more clash and points at --json', () => {
    const ready = Array.from({ length: 16 }, (_, i) => pull(i + 1));
    const clashes = Array.from({ length: 15 }, (_, i) => ({ a: i + 1, b: i + 2, files: ['f.txt'] }));
    const text = scanText({
      repo: 'owner/repo',
      base: 'main',
      baseSha: 'a'.repeat(40),
      scannedAt: '2024-06-01T12:00:00Z',
      open: 16,
      read: 16,
      ready,
      notReady: [],
      clashesWithBase: [],
      pairsTested: 120,
      clashes,
      train: [],
    });
    expect(text).toContain('1 more clash too. Use --json to see all of them.');
    expect(text).not.toContain('... and');
  });

  it('says none clash when the queue is clean', async () => {
    const { source, cache } = await setup();
    await source.write('a.txt', 'a\n');
    await source.commitAll('base');
    await source.branch('pr1');
    await source.checkout('pr1');
    await source.write('b.txt', 'b\n');
    const pr1 = await source.commitAll('pr1');
    await source.checkout('main');
    await source.repo.git(['update-ref', 'refs/pull/1/head', pr1]);

    const fake = createFakeGitHub();
    fake.state.pulls = [pull(1)];

    const result = await scan({
      repo: 'owner/repo',
      github: fake.github,
      cacheDir: cache,
      cloneUrl: source.dir,
    });
    expect(result.clashes).toEqual([]);
    expect(result.train).toEqual([1]);
    const text = scanText(result);
    expect(text).toContain('None of them clash.');
  });
});
