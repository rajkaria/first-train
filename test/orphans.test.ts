import { spawn, type ChildProcess } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openLedger } from '../src/ledger/ledger.js';
import { isAlive, reapOrphans } from '../src/repair/orphans.js';

const cleanups: Array<() => Promise<void>> = [];
const spawned: ChildProcess[] = [];

afterEach(async () => {
  for (const child of spawned.splice(0)) {
    if (isAlive(child.pid ?? 0)) {
      try {
        process.kill(child.pid!, 'SIGKILL');
      } catch {
        // already gone
      }
    }
  }
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function tempDir(prefix = 'first-train-orphans-'): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs: number): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

function launchScript(): string {
  return join(process.cwd(), 'dist', 'repair', 'launch.js');
}

async function standinTirion(script: string): Promise<string> {
  const dir = await tempDir('first-train-tirion-');
  const file = join(dir, 'tirion');
  await writeFile(file, `#!/usr/bin/env node\n${script}\n`);
  await chmod(file, 0o755);
  return file;
}

function launchJob(program: string, args: string[] = []): string {
  return JSON.stringify({ program, args });
}

async function childRecord(childrenDir: string): Promise<{ pid: number; start: string; command: string } | null> {
  try {
    const names = await readdir(childrenDir);
    const name = names.find((item) => item.endsWith('.json'));
    if (name === undefined) return null;
    return JSON.parse(await readFile(join(childrenDir, name), 'utf8')) as {
      pid: number;
      start: string;
      command: string;
    };
  } catch {
    return null;
  }
}

describe('children files and orphans', () => {
  it('writes a children file while a repair runs and removes it at the end', async () => {
    const root = await tempDir();
    const childrenDir = join(root, 'run', 'children');
    const workDir = await tempDir('first-train-repair-');
    const program = await standinTirion('setInterval(() => {}, 1000);');
    const launched = spawn(process.execPath, [launchScript()], {
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        FIRST_TRAIN_CHILDREN_DIR: childrenDir,
        FIRST_TRAIN_CHILD_DIR: workDir,
        FIRST_TRAIN_CHILD_PAIR: '10+20',
        FIRST_TRAIN_LAUNCH_JOB: launchJob(program),
      },
    });
    spawned.push(launched);
    const record = await waitFor(async () => (await childRecord(childrenDir)) !== null, 2000);
    expect(record).toBe(true);
    const parsed = await childRecord(childrenDir);
    expect(parsed?.pid).toBe(launched.pid);
    expect(parsed?.start).not.toBe('');
    expect(parsed?.command).toContain('launch');

    const ledger = openLedger(join(root, 'run', 'ledger.jsonl'), 'run');
    cleanups.push(async () => ledger.close());
    await reapOrphans(ledger, join(root, 'run'));
    expect(isAlive(launched.pid ?? 0)).toBe(false);
    expect(await childRecord(childrenDir)).toBeNull();
    expect(ledger.entries().some((entry) => entry.kind === 'repair.orphan' && entry.pid === launched.pid && entry.pair === '10+20')).toBe(true);
  });

  it('ends a child that outlived a parent killed with SIGKILL within 3 seconds', async () => {
    const root = await tempDir();
    const childrenDir = join(root, 'run', 'children');
    const workDir = await tempDir('first-train-repair-');
    const pidFile = join(root, 'standin.pid');
    const standin = await standinTirion(
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(pidFile)}, String(process.pid));\nsetInterval(() => {}, 1000);`,
    );
    const parentScript = join(root, 'parent.mjs');
    await writeFile(
      parentScript,
      [
        "import { spawn } from 'node:child_process';",
        'const [launch, job] = process.argv.slice(2);',
        "spawn(process.execPath, [launch], { stdio: 'ignore', env: { ...process.env, FIRST_TRAIN_LAUNCH_JOB: job } });",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    );
    const parent = spawn(process.execPath, [parentScript, launchScript(), launchJob(standin)], {
      stdio: 'ignore',
      env: {
        ...process.env,
        FIRST_TRAIN_CHILDREN_DIR: childrenDir,
        FIRST_TRAIN_CHILD_DIR: workDir,
        FIRST_TRAIN_CHILD_PAIR: '1+2',
      },
    });
    spawned.push(parent);
    const ready = await waitFor(async () => {
      const record = await childRecord(childrenDir);
      try {
        await readFile(pidFile, 'utf8');
        return record !== null;
      } catch {
        return false;
      }
    }, 3000);
    expect(ready).toBe(true);
    const launcherPid = (await childRecord(childrenDir))!.pid;
    const standinPid = Number(await readFile(pidFile, 'utf8'));
    parent.kill('SIGKILL');
    const began = Date.now();
    const gone = await waitFor(() => !isAlive(launcherPid) && !isAlive(standinPid), 3000);
    expect(gone).toBe(true);
    expect(Date.now() - began).toBeLessThan(3000);
  });

  it('leaves a live process alone when the start time does not match', async () => {
    const root = await tempDir();
    const runDir = join(root, 'run');
    const childrenDir = join(runDir, 'children');
    await mkdir(childrenDir, { recursive: true });
    const workDir = await tempDir('first-train-repair-');
    const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    spawned.push(sleeper);
    await writeFile(
      join(childrenDir, `${sleeper.pid}.json`),
      JSON.stringify({
        pid: sleeper.pid,
        start: 'Thu Jan  1 00:00:00 1970',
        dir: workDir,
        pair: '3+4',
        command: '',
      }),
    );
    const ledger = openLedger(join(runDir, 'ledger.jsonl'), 'run');
    cleanups.push(async () => ledger.close());
    await reapOrphans(ledger, runDir);
    expect(isAlive(sleeper.pid ?? 0)).toBe(true);
    expect(await readdir(childrenDir)).toEqual([]);
    expect(ledger.entries().some((entry) => entry.kind === 'repair.orphan')).toBe(false);
  });
});
