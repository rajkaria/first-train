import { execFile } from 'node:child_process';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import { parseRepo } from '../src/commands/scan.js';

function io(readToken?: () => Promise<string | null>) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      isTTY: false,
      env: {},
      readToken,
    },
  };
}

describe('parseRepo', () => {
  it('accepts owner/repo and GitHub URLs', () => {
    expect(parseRepo('owner/repo')).toBe('owner/repo');
    expect(parseRepo('https://github.com/owner/repo')).toBe('owner/repo');
    expect(parseRepo('https://github.com/owner/repo/')).toBe('owner/repo');
    expect(parseRepo('https://github.com/owner/repo.git')).toBe('owner/repo');
  });

  it('rejects bad names', () => {
    expect(() => parseRepo('nope')).toThrow();
    expect(() => parseRepo('a/b/c')).toThrow();
    expect(() => parseRepo('a b/c')).toThrow();
  });
});

describe('runCli', () => {
  it('reports usage errors with exit code 2', async () => {
    const unknown = io();
    expect(await runCli(['bogus'], unknown.io)).toBe(2);
    expect(unknown.err.join('')).toContain('unknown command');

    const missing = io();
    expect(await runCli(['scan'], missing.io)).toBe(2);
    expect(missing.err.join('')).toContain('owner/repo');

    const badLimit = io();
    expect(await runCli(['scan', 'owner/repo', '--limit', 'zero'], badLimit.io)).toBe(2);
    expect(badLimit.err.join('')).toContain('--limit');

    const badFlag = io();
    expect(await runCli(['scan', 'owner/repo', '--wat'], badFlag.io)).toBe(2);
  });

  it('says how to get a token when there is none', async () => {
    const missing = io(async () => null);
    expect(await runCli(['scan', 'owner/repo'], missing.io)).toBe(1);
    const message = missing.err.join('');
    expect(message).toContain('gh auth login');
    expect(message).toContain('GITHUB_TOKEN');
  });

  it('runs through a symbolic link', async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const dir = await mkdtemp(join(tmpdir(), 'first-train-cli-'));
    try {
      const out = join(dir, 'dist');
      await symlink(join(root, 'node_modules'), join(dir, 'node_modules'));
      const tsc = join(root, 'node_modules', 'typescript', 'lib', 'tsc.js');
      await new Promise<void>((resolve, reject) => {
        execFile(
          process.execPath,
          [tsc, '-p', join(root, 'tsconfig.build.json'), '--outDir', out],
          { cwd: root },
          (err, _stdout, stderr) => {
            if (err) reject(new Error(stderr || String(err)));
            else resolve();
          },
        );
      });
      const link = join(dir, 'first-train');
      await symlink(join(out, 'cli.js'), link);
      const result = await new Promise<{ code: number; stdout: string }>((resolve) => {
        execFile(process.execPath, [link, '--help'], (err, stdout) => {
          const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
          resolve({ code, stdout });
        });
      });
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('Usage');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('prints help and version', async () => {
    for (const argv of [['help'], ['--help'], ['-h'], ['scan', '--help'], ['scan', '-h'], ['repair', '1', '--help'], ['night', '-h']]) {
      const help = io();
      expect(await runCli(argv, help.io)).toBe(0);
      expect(help.out.join('')).toContain('Usage');
      expect(help.err.join('')).toBe('');
    }

    const version = io();
    expect(await runCli(['--version'], version.io)).toBe(0);
    expect(version.out.join('').trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('prints the error then only the command usage line for a wrong option', async () => {
    const bad = io();
    expect(await runCli(['scan', 'owner/repo', '--wat'], bad.io)).toBe(2);
    const lines = bad.err.join('').trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('--wat');
    expect(lines[1]!.startsWith('first-train scan ')).toBe(true);
    expect(bad.err.join('')).not.toContain('first-train night');

    const missing = io();
    expect(await runCli(['repair'], missing.io)).toBe(2);
    const missingLines = missing.err.join('').trim().split('\n');
    expect(missingLines).toHaveLength(2);
    expect(missingLines[0]).toContain('two pull request numbers');
    expect(missingLines[1]!.startsWith('first-train repair ')).toBe(true);
  });
});
