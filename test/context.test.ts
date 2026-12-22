import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openContext } from '../src/context.js';

const cleanups: Array<() => Promise<void>> = [];
const envKeys = ['FIRST_TRAIN_GITHUB_TOKEN', 'FIRST_TRAIN_CACHE'] as const;
const saved = new Map<string, string | undefined>();

for (const key of envKeys) saved.set(key, process.env[key]);

afterEach(async () => {
  for (const key of envKeys) {
    const value = saved.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

describe('openContext', () => {
  it('makes a relative run folder absolute', async () => {
    const root = await mkdtemp(join(tmpdir(), 'first-train-context-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const configFile = join(root, 'first-train.config.json');
    await writeFile(configFile, JSON.stringify({ repo: 'acme/app', checks: [{ name: 'unit', run: 'npm test' }] }));
    process.env.FIRST_TRAIN_GITHUB_TOKEN = 'tok';
    process.env.FIRST_TRAIN_CACHE = join(root, 'cache');
    const runsDir = relative(process.cwd(), join(root, 'runs'));

    const ctx = await openContext({ configFile, runId: 'run-one', runsDir });
    try {
      expect(isAbsolute(ctx.runDir)).toBe(true);
      expect(ctx.runDir).toBe(resolve(runsDir, 'run-one'));
    } finally {
      await ctx.close();
    }
  });

  it('opens two runs at once without writing git config', async () => {
    const root = await mkdtemp(join(tmpdir(), 'first-train-context-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const configFile = join(root, 'first-train.config.json');
    await writeFile(configFile, JSON.stringify({ repo: 'acme/app', checks: [{ name: 'unit', run: 'npm test' }] }));
    process.env.FIRST_TRAIN_GITHUB_TOKEN = 'tok';
    process.env.FIRST_TRAIN_CACHE = join(root, 'cache');

    const first = await openContext({ configFile, runId: 'run-one', runsDir: join(root, 'runs') });
    await first.close();
    const [one, two] = await Promise.all([
      openContext({ configFile, runId: 'run-one', runsDir: join(root, 'runs') }),
      openContext({ configFile, runId: 'run-two', runsDir: join(root, 'runs') }),
    ]);
    try {
      const configText = await readFile(join(root, 'cache', 'acme__app.git', 'config'), 'utf8');
      expect(configText).not.toContain('gc.auto');
      expect(one.git.dir).toBe(two.git.dir);
    } finally {
      await one.close();
      await two.close();
    }
  });

  it('returns a client guarded to write only to config.repo', async () => {
    const root = await mkdtemp(join(tmpdir(), 'first-train-context-'));
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const configFile = join(root, 'first-train.config.json');
    await writeFile(configFile, JSON.stringify({ repo: 'acme/app', checks: [{ name: 'unit', run: 'npm test' }] }));
    process.env.FIRST_TRAIN_GITHUB_TOKEN = 'tok';
    process.env.FIRST_TRAIN_CACHE = join(root, 'cache');

    const ctx = await openContext({ configFile, runId: 'run-one', runsDir: join(root, 'runs') });
    try {
      await expect(
        ctx.github.createPull('other/repo', { head: 'feat', base: 'main', title: 't', body: 'b' }),
      ).rejects.toThrow('First Train may only write to acme/app, not other/repo.');
    } finally {
      await ctx.close();
    }
  });
});
