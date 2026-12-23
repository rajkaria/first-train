import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pool } from '../src/util/pool.js';
import { removeTempDir } from '../src/util/temp.js';
import { RunError, run } from '../src/util/run.js';
import { quietForGitHub, repoFromAddress, shortHash, shorten } from '../src/util/text.js';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('run', () => {
  it('does not go through a shell', async () => {
    const result = await run(process.execPath, ['-e', 'process.stdout.write(process.argv[1])', '$(echo hi)']);
    expect(result.stdout).toBe('$(echo hi)');
    expect(result.stderr).toBe('');
  });

  it('collects stdout and stderr separately and reports the code', async () => {
    const result = await run(process.execPath, ['-e', 'process.stdout.write("out"); process.stderr.write("err")']);
    expect(result.stdout).toBe('out');
    expect(result.stderr).toBe('err');
    expect(result.code).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it('accepts an exit code listed in okCodes', async () => {
    const result = await run(process.execPath, ['-e', 'process.exit(7)'], { okCodes: [7] });
    expect(result.code).toBe(7);
  });

  it('throws RunError with the stderr tail on a bad exit code', async () => {
    const error = await run(process.execPath, ['-e', 'process.stderr.write("bad thing happened"); process.exit(3)']).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RunError);
    const runError = error as RunError;
    expect(runError.result.code).toBe(3);
    expect(runError.message).toContain('bad thing happened');
  });

  it('never puts the environment in the error message', async () => {
    const secret = 'DO_NOT_LEAK_ME';
    const error = await run(process.execPath, ['-e', 'process.exit(9)'], { env: { SECRET: secret } }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RunError);
    expect((error as RunError).message).not.toContain(secret);
  });

  it('passes env on top of process.env', async () => {
    const result = await run(process.execPath, ['-e', 'process.stdout.write(process.env.TEST_VAR ?? "")'], {
      env: { TEST_VAR: 'hello' },
    });
    expect(result.stdout).toBe('hello');
  });

  it('feeds input on stdin', async () => {
    const script = 'let d=""; process.stdin.on("data", (c) => (d += c)); process.stdin.on("end", () => process.stdout.write(d))';
    const result = await run(process.execPath, ['-e', script], { input: 'hello stdin' });
    expect(result.stdout).toBe('hello stdin');
  });

  it('kills a slow program and reports timedOut', async () => {
    const error = await run(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { timeoutMs: 100 }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(RunError);
    expect((error as RunError).result.timedOut).toBe(true);
  });
});

describe('pool', () => {
  it('keeps order', async () => {
    const result = await pool([1, 2, 3, 4, 5], 2, async (item) => {
      await sleep((6 - item) * 5);
      return item * 10;
    });
    expect(result).toEqual([10, 20, 30, 40, 50]);
  });

  it('limits concurrency', async () => {
    let active = 0;
    let max = 0;
    await pool([1, 2, 3, 4, 5, 6], 2, async (item) => {
      active += 1;
      max = Math.max(max, active);
      await sleep(10);
      active -= 1;
      return item;
    });
    expect(max).toBeLessThanOrEqual(2);
  });

  it('stops starting new work after the first error', async () => {
    const started: number[] = [];
    const error = new Error('boom');
    await expect(
      pool([0, 1, 2, 3], 2, async (item) => {
        started.push(item);
        if (item === 1) throw error;
        await sleep(50);
        return item;
      }),
    ).rejects.toBe(error);
    expect(started).toEqual([0, 1]);
  });
});

describe('removeTempDir', () => {
  it('removes a temp folder with nested files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'first-train-temp-helper-'));
    await mkdir(join(dir, 'nested'));
    await writeFile(join(dir, 'nested', 'file.txt'), 'x');
    await removeTempDir(dir);
    expect(existsSync(dir)).toBe(false);
  });

  it('never throws when a temp folder cannot be removed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'first-train-temp-helper-'));
    const locked = join(root, 'locked');
    await mkdir(locked);
    await writeFile(join(locked, 'file.txt'), 'x');
    await chmod(root, 0o500);
    try {
      await expect(removeTempDir(locked)).resolves.toBeUndefined();
      await expect(removeTempDir(join(root, 'missing'))).resolves.toBeUndefined();
    } finally {
      await chmod(root, 0o700);
      await removeTempDir(root);
    }
  });
});

describe('text', () => {
  it('shortHash is 12 hex characters and stable', () => {
    const hash = shortHash('a', 'b');
    expect(hash).toMatch(/^[0-9a-f]{12}$/);
    expect(shortHash('a', 'b')).toBe(hash);
    expect(shortHash('a', 'b')).not.toBe(shortHash('a', 'c'));
  });

  it('quietForGitHub strips mentions, issue links and the host', () => {
    expect(quietForGitHub('#12')).toBe('12');
    expect(quietForGitHub('owner/repo#12')).toBe('owner/repo 12');
    expect(quietForGitHub('see owner/repo#12 and #42')).toBe('see owner/repo 12 and 42');
    expect(quietForGitHub('hi @bob')).toBe('hi bob');
    expect(quietForGitHub('a@b.com')).toBe('a@b.com');
    expect(quietForGitHub('https://github.com/rajkaria/first-train')).toBe('/rajkaria/first-train');
    expect(quietForGitHub('fixes #12')).toBe('fixes 12');
    expect(quietForGitHub('[@bob]')).toBe('[bob]');
    expect(quietForGitHub('"@bob"')).toBe('"bob"');
    expect(quietForGitHub('a,@bob')).toBe('a,bob');
    expect(quietForGitHub('>@bob,*@bob')).toBe('>bob,*bob');
    expect(quietForGitHub('hi @org/team')).toBe('hi org/team');
    expect(quietForGitHub('http://www.github.com/x')).toBe('/x');
    expect(quietForGitHub('GH-12')).toBe('12');
  });

  it('shorten collapses whitespace and cuts with an ellipsis', () => {
    expect(shorten('a  b\n\tc', 10)).toBe('a b c');
    expect(shorten('abcdefghij', 6)).toBe('abc...');
    expect(shorten('abcdefghij', 6).length).toBeLessThanOrEqual(6);
  });

  it('reads a repository address from https and ssh addresses', () => {
    expect(repoFromAddress('https://github.com/owner/repo')).toBe('owner/repo');
    expect(repoFromAddress('https://github.com/owner/repo.git')).toBe('owner/repo');
    expect(repoFromAddress('https://github.com/owner/repo/')).toBe('owner/repo');
    expect(repoFromAddress('git@github.com:owner/repo.git')).toBe('owner/repo');
    expect(repoFromAddress('ssh://git@github.com/owner/repo.git')).toBe('owner/repo');
    expect(repoFromAddress('https://github.com/owner/repo///')).toBe('owner/repo');
    expect(repoFromAddress('not a repo')).toBeNull();
  });

  it('reads a repository address from a long line of slashes quickly', () => {
    const slashes = '/'.repeat(200_000);
    const started = Date.now();
    expect(repoFromAddress(`https://github.com/${slashes}owner/repo${slashes}`)).toBe('owner/repo');
    expect(Date.now() - started).toBeLessThan(100);
  });
});
