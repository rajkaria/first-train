import { describe, expect, it } from 'vitest';
import { createFakeGitHub } from '../src/github/fake.js';
import { scan } from '../src/queue/scan.js';
import { scanText } from '../src/report/scan-text.js';
import { pull } from './helpers/pulls.js';
import { tempSetup } from './helpers/repo.js';

const { repo, tempDir } = tempSetup();

async function setup() {
  const source = await repo();
  const cache = await tempDir('first-train-cache-');
  return { source, cache };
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

  it('syncs the fork before fetching when syncBase is true', async () => {
    const { source, cache } = await setup();
    await source.write('a.txt', 'a\n');
    await source.commitAll('base');
    await source.repo.git(['update-ref', 'refs/pull/1/head', await source.sha('main')]);
    const fake = createFakeGitHub({ writable: ['owner/fork'] });
    fake.state.pulls = [pull(1)];
    await scan({
      repo: 'owner/queue',
      github: fake.github,
      cacheDir: cache,
      cloneUrl: source.dir,
      baseRepo: 'owner/fork',
      baseCloneUrl: source.dir,
      syncBase: true,
    });
    expect(fake.calls.some((call) => call.method === 'syncFork' && call.args[0] === 'owner/fork')).toBe(true);
  });

  it('does not sync when repo and queue are the same', async () => {
    const { source, cache } = await setup();
    await source.write('a.txt', 'a\n');
    await source.commitAll('base');
    await source.repo.git(['update-ref', 'refs/pull/1/head', await source.sha('main')]);
    const fake = createFakeGitHub();
    fake.state.pulls = [pull(1)];
    await scan({
      repo: 'owner/repo',
      github: fake.github,
      cacheDir: cache,
      cloneUrl: source.dir,
      baseRepo: 'owner/repo',
      syncBase: true,
    });
    expect(fake.calls.some((call) => call.method === 'syncFork')).toBe(false);
  });

  it('shows soft list clashes as code joinable and boards both', async () => {
    const { source, cache } = await setup();
    await source.write('CHANGELOG.md', '# Changelog\n- base\n');
    await source.commitAll('base');
    await source.branch('pr1');
    await source.branch('pr2');
    await source.checkout('pr1');
    await source.write('CHANGELOG.md', '# Changelog\n- base\n- Added one\n');
    const pr1 = await source.commitAll('pr1');
    await source.checkout('pr2');
    await source.write('CHANGELOG.md', '# Changelog\n- base\n- Added two\n');
    const pr2 = await source.commitAll('pr2');
    await source.checkout('main');
    await source.repo.git(['update-ref', 'refs/pull/1/head', pr1]);
    await source.repo.git(['update-ref', 'refs/pull/2/head', pr2]);
    const fake = createFakeGitHub();
    fake.state.pulls = [pull(1), pull(2)];

    const result = await scan({
      repo: 'owner/repo',
      github: fake.github,
      cacheDir: cache,
      cloneUrl: source.dir,
    });

    expect(result.clashes).toEqual([{ a: 1, b: 2, files: ['CHANGELOG.md'], soft: true }]);
    expect(result.train).toEqual([1, 2]);
    const text = scanText(result);
    expect(text).toContain('code can join these');
    expect(text).toContain('Of 1 clashes, 0 are hard and 1 code can join these.');
  });

  it('leaves out pull requests that change .github, including a rename into it', async () => {
    const { source, cache } = await setup();
    await source.write('.github/workflows/ci.yml', 'on: push\n');
    await source.write('move.txt', 'move me\n');
    await source.commitAll('base');
    await source.branch('add');
    await source.branch('edit');
    await source.branch('rename');
    await source.branch('docs');

    await source.checkout('add');
    await source.write('.github/workflows/new.yml', 'on: pull_request\n');
    const addSha = await source.commitAll('add workflow');

    await source.checkout('edit');
    await source.write('.github/workflows/ci.yml', 'on: pull_request\n');
    const editSha = await source.commitAll('edit workflow');

    await source.checkout('rename');
    await source.source.git(['mv', 'move.txt', '.github/moved.txt']);
    const renameSha = await source.commitAll('rename into workflows');

    await source.checkout('docs');
    await source.write('docs/.github-notes.md', 'notes\n');
    const docsSha = await source.commitAll('docs only');

    await source.checkout('main');
    await source.repo.git(['update-ref', 'refs/pull/1/head', addSha]);
    await source.repo.git(['update-ref', 'refs/pull/2/head', editSha]);
    await source.repo.git(['update-ref', 'refs/pull/3/head', renameSha]);
    await source.repo.git(['update-ref', 'refs/pull/4/head', docsSha]);

    const fake = createFakeGitHub();
    fake.state.repos['owner/repo'] = { defaultBranch: 'main', private: false };
    fake.state.pulls = [pull(1), pull(2), pull(3), pull(4)];

    const result = await scan({
      repo: 'owner/repo',
      github: fake.github,
      cacheDir: cache,
      cloneUrl: source.dir,
    });

    expect(result.ready.map((item) => item.number)).toEqual([4]);
    expect(result.notReady).toEqual([
      { number: 1, reason: 'changes .github/' },
      { number: 2, reason: 'changes .github/' },
      { number: 3, reason: 'changes .github/' },
    ]);
    expect(result.clashes).toEqual([]);
    expect(result.pairsTested).toBe(0);
    expect(result.train).toEqual([4]);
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
