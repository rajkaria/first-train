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

  it('prints help and version', async () => {
    const help = io();
    expect(await runCli(['help'], help.io)).toBe(0);
    expect(help.out.join('')).toContain('Usage');

    const version = io();
    expect(await runCli(['--version'], version.io)).toBe(0);
    expect(version.out.join('').trim()).toMatch(/^\d+\.\d+\.\d+/);
  });
});
