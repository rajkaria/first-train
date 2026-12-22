import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { runInitCommand } from '../src/commands/init.js';
import { workflowFile, WORKFLOW } from '../src/train/workflow-file.js';
import { tempSetup, type TestRepo } from './helpers/repo.js';

const { repo, tempDir } = tempSetup();

function makeIo(cwd: string) {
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
      cwd,
    },
  };
}

async function checkout(files: Record<string, string> = {}): Promise<TestRepo> {
  const t = await repo();
  for (const [path, content] of Object.entries(files)) {
    await t.write(path, content);
  }
  await t.commitAll('start');
  await t.repo.git(['remote', 'add', 'origin', 'https://github.com/acme/app.git']);
  return t;
}

async function read(t: TestRepo, path: string): Promise<string> {
  return readFile(join(t.dir, path), 'utf8');
}

describe('init', () => {
  it('writes a pnpm vitest config and workflow', async () => {
    const t = await checkout({
      'package.json': JSON.stringify({
        scripts: {
          test: 'vitest run',
          typecheck: 'tsc --noEmit',
          lint: 'eslint .',
        },
      }),
      'pnpm-lock.yaml': 'lockfileVersion: 9\n',
    });
    const ctx = makeIo(t.dir);
    expect(await runInitCommand([], ctx.io)).toBe(0);
    const config = await loadConfig(join(t.dir, 'first-train.config.json'));
    expect(config.repo).toBe('acme/app');
    expect(config.queue).toBe('acme/app');
    expect(config.base).toBe('main');
    expect(config.setup).toEqual(['pnpm install --frozen-lockfile --ignore-scripts']);
    expect(config.checks).toEqual([
      {
        name: 'test',
        run: 'pnpm run test -- --reporter=default --reporter=json --outputFile=first-train.json',
        report: 'first-train.json',
      },
      { name: 'typecheck', run: 'pnpm run typecheck' },
      { name: 'lint', run: 'pnpm run lint' },
    ]);
    expect(await read(t, `.github/workflows/${WORKFLOW}`)).toBe(workflowFile(config));
    const text = ctx.out.join('');
    expect(text).toContain('Wrote first-train.config.json.');
    expect(text).toContain(`Wrote .github/workflows/${WORKFLOW}.`);
    expect(text).toContain('Read .github/workflows');
    expect(text).toContain('Commit both files to the base branch');
    expect(text).toContain('SonarQube Cloud automatic analysis');
    expect(text).toContain('GITHUB_TOKEN');
    expect(text).toContain('gh auth login');
    expect(text).toContain('model key');
    expect(text).toContain('SONAR_TOKEN');
    expect(text).toContain('Install Tirion for repairs');
    expect(text).toContain('npx first-train ride');
    expect(text).toContain('Pull request code is sent to the model provider');
  });

  it('writes an npm jest config', async () => {
    const t = await checkout({
      'package.json': JSON.stringify({ scripts: { test: 'jest', lint: 'eslint .' } }),
      'package-lock.json': '{}\n',
    });
    const ctx = makeIo(t.dir);
    expect(await runInitCommand([], ctx.io)).toBe(0);
    const config = await loadConfig(join(t.dir, 'first-train.config.json'));
    expect(config.setup).toEqual(['npm ci --ignore-scripts']);
    expect(config.checks).toEqual([
      {
        name: 'test',
        run: 'npm run test -- --json --outputFile=first-train.json',
        report: 'first-train.json',
      },
      { name: 'lint', run: 'npm run lint' },
    ]);
  });

  it('writes one check to fill in when there is no package.json', async () => {
    const t = await checkout({ 'README.md': 'hello\n' });
    const ctx = makeIo(t.dir);
    expect(await runInitCommand([], ctx.io)).toBe(0);
    const config = await loadConfig(join(t.dir, 'first-train.config.json'));
    expect(config.setup).toEqual(['npm install --ignore-scripts']);
    expect(config.checks).toHaveLength(1);
    expect(config.checks[0]?.name).toBe('test');
    const text = ctx.out.join('');
    expect(text).toContain('No package.json was found');
    expect(text).toContain('fill in');
  });

  it('keeps an existing config and only renders the workflow again', async () => {
    const existing = JSON.stringify({
      repo: 'acme/app',
      queue: 'acme/fork',
      base: 'trunk',
      syncBase: true,
      node: '22',
      setup: ['npm ci'],
      checks: [{ name: 'unit', run: 'npm test' }],
    }, null, 2);
    const t = await checkout({
      'package.json': JSON.stringify({ scripts: { test: 'vitest run', lint: 'eslint .' } }),
      'first-train.config.json': existing,
    });
    const ctx = makeIo(t.dir);
    expect(await runInitCommand([], ctx.io)).toBe(0);
    expect(await read(t, 'first-train.config.json')).toBe(existing);
    const config = await loadConfig(join(t.dir, 'first-train.config.json'));
    expect(await read(t, `.github/workflows/${WORKFLOW}`)).toBe(workflowFile(config));
    expect(ctx.out.join('')).toContain('Kept first-train.config.json as it is.');
  });

  it('leaves a different existing workflow alone without --force', async () => {
    const t = await checkout({
      'first-train.config.json': JSON.stringify({
        repo: 'acme/app',
        queue: 'acme/app',
        base: 'main',
        setup: [],
        checks: [{ name: 'unit', run: 'npm test' }],
      }),
      '.github/workflows/first-train-checks.yml': 'name: old\n',
    });
    const ctx = makeIo(t.dir);
    expect(await runInitCommand([], ctx.io)).toBe(0);
    expect(await read(t, `.github/workflows/${WORKFLOW}`)).toBe('name: old\n');
    const text = ctx.out.join('');
    expect(text).toContain('exists and differs');
    expect(text).toContain('--force');
    expect(text).toContain('Lines that differ:');
    expect(await runInitCommand(['--force'], ctx.io)).toBe(0);
    const config = await loadConfig(join(t.dir, 'first-train.config.json'));
    expect(await read(t, `.github/workflows/${WORKFLOW}`)).toBe(workflowFile(config));
  });

  it('writes nothing in a dry run', async () => {
    const t = await checkout({
      'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }),
      'pnpm-lock.yaml': 'lockfileVersion: 9\n',
    });
    const ctx = makeIo(t.dir);
    expect(await runInitCommand(['--dry-run'], ctx.io)).toBe(0);
    expect(await read(t, 'first-train.config.json').catch(() => null)).toBeNull();
    expect(await read(t, `.github/workflows/${WORKFLOW}`).catch(() => null)).toBeNull();
    const text = ctx.out.join('');
    expect(text).toContain('Dry run. Nothing was written.');
    expect(text).toContain('Would write first-train.config.json.');
  });

  it('uses the repository argument and queue flag', async () => {
    const t = await checkout({ 'package.json': JSON.stringify({ scripts: {} }) });
    const ctx = makeIo(t.dir);
    expect(await runInitCommand(['other/repo', '--queue', 'up/stream'], ctx.io)).toBe(0);
    const config = await loadConfig(join(t.dir, 'first-train.config.json'));
    expect(config.repo).toBe('other/repo');
    expect(config.queue).toBe('up/stream');
    expect(config.syncBase).toBe(true);
  });

  it('lists every command in --help and runs init from the CLI', async () => {
    const help = makeIo(await tempDir());
    expect(await runCli(['--help'], help.io)).toBe(0);
    const text = help.out.join('');
    expect(text).toContain('first-train scan');
    expect(text).toContain('first-train init');
    expect(text).toContain('first-train repair');
    expect(text).toContain('first-train help');
    expect(text).toContain('first-train --version');

    const t = await checkout({ 'package.json': JSON.stringify({ scripts: { test: 'vitest run' } }) });
    const ctx = makeIo(t.dir);
    expect(await runCli(['init', '--dry-run'], ctx.io)).toBe(0);
    expect(ctx.out.join('')).toContain('Would write first-train.config.json.');
  });
});
