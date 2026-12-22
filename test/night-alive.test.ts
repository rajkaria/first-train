import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context.js';
import { openLedger } from '../src/ledger/ledger.js';
import { makeTracker, timerTick } from '../src/crew/night-clock.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

function runNode(script: string, timeout: number): Promise<{ stdout: string; elapsed: number }> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    execFile(process.execPath, [script], { timeout }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr || error.message));
      else resolve({ stdout, elapsed: Date.now() - start });
    });
  });
}

describe('night process and clock', () => {
  it('keeps the process alive while it waits, then writes a line', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'first-train-sleep-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const root = join(process.cwd());
    const tsc = join(root, 'node_modules', 'typescript', 'lib', 'tsc.js');
    await new Promise<void>((resolve, reject) => {
      execFile(
        process.execPath,
        [
          tsc,
          'src/crew/sleep.ts',
          '--outDir',
          dir,
          '--target',
          'ES2023',
          '--module',
          'NodeNext',
          '--moduleResolution',
          'NodeNext',
          '--skipLibCheck',
        ],
        { cwd: root },
        (error, _stdout, stderr) => {
          if (error) reject(new Error(stderr || error.message));
          else resolve();
        },
      );
    });
    await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module' }));
    const script = join(dir, 'child.mjs');
    await writeFile(
      script,
      [
        "import { defaultSleep } from './sleep.js';",
        'const start = Date.now();',
        'await defaultSleep(2000);',
        "process.stdout.write(`waited after ${Date.now() - start}ms\\n`);",
      ].join('\n'),
    );

    const result = await runNode(script, 10_000);

    expect(result.stdout).toContain('waited after');
    expect(result.elapsed).toBeGreaterThanOrEqual(1800);
  }, 20_000);

  it('writes a night.gap line when the alive timer runs over three minutes late', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'first-train-gap-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const ledger = openLedger(join(dir, 'ledger.jsonl'), 'run-1');
    cleanups.push(async () => ledger.close());
    const ctx = { ledger } as unknown as Context;
    const start = Date.parse('2026-01-01T22:00:00.000Z');
    const tracker = makeTracker(start);

    timerTick(ctx, tracker, () => new Date(start + 100_000));
    expect(ledger.entries().some((entry) => entry.kind === 'night.gap')).toBe(false);

    timerTick(ctx, tracker, () => new Date(start + 100_000 + 250_000));
    const gap = ledger.entries().find((entry) => entry.kind === 'night.gap');
    expect(gap).toMatchObject({
      from: new Date(start + 160_000).toISOString(),
      to: new Date(start + 350_000).toISOString(),
      seconds: 190,
    });
  });
});
