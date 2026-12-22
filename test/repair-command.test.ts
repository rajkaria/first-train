import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Context } from '../src/context.js';
import type { Repo } from '../src/git/repo.js';
import { openMirror, resolveSha } from '../src/git/repo.js';
import { createFakeGitHub } from '../src/github/fake.js';
import { openLedger } from '../src/ledger/ledger.js';
import { runRepairCommand } from '../src/commands/repair.js';
import { pull } from './helpers/pulls.js';
import { commitOnBranch, tempSetup } from './helpers/repo.js';

const { repo, tempDir, track } = tempSetup();

describe('runRepairCommand', () => {
  it('uses the base branch of config.repo, syncs first, and looks pulls up by number', async () => {
    const source = await repo();
    await source.write('main.txt', 'main\n');
    await source.commitAll('main base');
    await source.repo.git(['checkout', '--quiet', '-b', 'develop']);
    await source.write('AGENTS.md', 'base\n');
    const baseSha = await source.commitAll('develop base');
    const aSha = await commitOnBranch(source, baseSha, 'a', { 'AGENTS.md': 'from a\n' }, null, 'a');
    const bSha = await commitOnBranch(source, baseSha, 'b', { 'AGENTS.md': 'from b\n' }, null, 'b');
    await source.repo.git(['update-ref', 'refs/pull/150/head', aSha]);
    await source.repo.git(['update-ref', 'refs/pull/205/head', bSha]);

    const cache = await tempDir('first-train-repair-command-cache-');
    const mirror = await openMirror(source.dir, join(cache, 'mirror.git'));
    const originalFetches: string[][] = [];
    const git: Repo = {
      dir: mirror.dir,
      git(args, options) {
        if (args[0] === 'fetch') {
          originalFetches.push([...args]);
          return mirror.git(
            args.map((arg) => (arg === 'https://github.com/acme/base.git' ? source.dir : arg)),
            options,
          );
        }
        return mirror.git(args, options);
      },
    };

    const runDir = await tempDir('first-train-repair-command-run-');
    await mkdir(runDir, { recursive: true });
    const ledger = openLedger(join(runDir, 'ledger.jsonl'), 'run-one');
    track(async () => ledger.close());
    ledger.write('checks.done', {
      sha: baseSha,
      finished: true,
      checks: {
        sha: baseSha,
        finished: true,
        results: [{ name: 'unit', state: 'passed', failures: null, url: '' }],
        runUrl: null,
      },
    });

    const fake = createFakeGitHub({ writable: ['acme/base'] });
    fake.state.pulls = [pull(150, { title: 'Add A' }), pull(205, { title: 'Add B' })];
    const config: Config = {
      repo: 'acme/base',
      queue: 'acme/queue',
      base: 'develop',
      syncBase: true,
      node: '24',
      setup: [],
      checks: [{ name: 'unit', run: 'npm test' }],
      checkMinutes: 1,
      maxCars: 12,
      limit: 100,
      models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek:deepseek-v4-pro' },
      budgetUsd: { night: 20, repair: 1 },
    };
    const ctx: Context = {
      config,
      github: fake.github,
      git,
      ledger,
      token: 'tok',
      runDir,
      gate: null,
      modelKeys: {},
      mend: async () => ({
        outcome: 'needs-person',
        retryable: false,
        answer: 'NEEDS A PERSON: different fixes',
        usd: 0,
        seconds: 0,
        model: 'deepseek',
        exit: 0,
        tools: { calls: 0, successes: 0, errors: 0, denials: 0 },
      }),
      close: async () => ledger.close(),
    };

    const out: string[] = [];
    const err: string[] = [];
    const code = await runRepairCommand(['150', '205'], {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
      isTTY: false,
      open: async () => ctx,
    });

    expect(code).toBe(3);
    expect(await resolveSha(mirror, 'refs/first-train/base')).toBe(baseSha);
    expect(originalFetches.some((args) => args.includes('refs/heads/develop:refs/first-train/base'))).toBe(true);
    expect(originalFetches.some((args) => args.includes('https://github.com/acme/base.git'))).toBe(true);
    expect(fake.calls.map((call) => call.method)).not.toContain('openPullRequests');
    expect(fake.calls.filter((call) => call.method === 'pullRequest').map((call) => call.args[1])).toEqual([150, 205]);
    expect(fake.calls.some((call) => call.method === 'syncFork' && call.args[0] === 'acme/base' && call.args[1] === 'develop')).toBe(true);
    expect(err.join('')).toContain('Fetching');
  });
});
