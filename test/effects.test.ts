import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFile, spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { effect } from '../src/ledger/effects.js';
import { openLedger } from '../src/ledger/ledger.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'first-train-effects-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function ledgerFile(): string {
  return join(dir, 'ledger.jsonl');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await sleep(20);
  }
}

async function compileChild(buildDir: string): Promise<void> {
  const tsc = join(root, 'node_modules', 'typescript', 'lib', 'tsc.js');
  const args = [
    'src/ledger/ledger.ts',
    'src/ledger/effects.ts',
    'test/helpers/effect-child.ts',
    '--outDir',
    buildDir,
    '--target',
    'ES2023',
    '--module',
    'NodeNext',
    '--moduleResolution',
    'NodeNext',
    '--esModuleInterop',
    '--skipLibCheck',
  ];
  await new Promise<void>((resolve, reject) => {
    execFile(process.execPath, [tsc, ...args], { cwd: root }, (err, _stdout, stderr) => {
      if (err) reject(new Error(stderr || String(err)));
      else resolve();
    });
  });
  writeFileSync(join(buildDir, 'package.json'), JSON.stringify({ type: 'module' }));
}

describe('effect', () => {
  it('does not repeat a done action', async () => {
    const ledger = openLedger(ledgerFile(), 'run-one');
    let actCalls = 0;
    const e = {
      key: 'k',
      what: 'do the thing',
      find: async () => null,
      act: async () => {
        actCalls += 1;
        return { value: 42 };
      },
    };

    const first = await effect(ledger, e);
    const second = await effect(ledger, e);

    expect(first).toEqual({ value: 42 });
    expect(second).toEqual({ value: 42 });
    expect(actCalls).toBe(1);
    ledger.close();
  });

  it('does not find or act when the ledger is closed', async () => {
    const ledger = openLedger(ledgerFile(), 'run-one');
    ledger.close();
    let found = false;
    let acted = false;
    await expect(
      effect(ledger, {
        key: 'k',
        what: 'do the thing',
        find: async () => {
          found = true;
          return null;
        },
        act: async () => {
          acted = true;
          return { ok: true };
        },
      }),
    ).rejects.toThrow(/closed for writing/);
    expect(found).toBe(false);
    expect(acted).toBe(false);
  });

  it('crash between intent and act: act runs once', async () => {
    const ledger = openLedger(ledgerFile(), 'run-one');
    ledger.write('effect.intent', { key: 'k', what: 'do the thing' });

    let actCalls = 0;
    const e = {
      key: 'k',
      what: 'do the thing',
      find: async () => null,
      act: async () => {
        actCalls += 1;
        return { ok: true };
      },
    };

    const result = await effect(ledger, e);
    expect(result).toEqual({ ok: true });
    expect(actCalls).toBe(1);
    ledger.close();
  });

  it('crash between act and done: find sees it, act does not run again', async () => {
    const ledger = openLedger(ledgerFile(), 'run-one');
    ledger.write('effect.intent', { key: 'k', what: 'do the thing' });

    let actCalls = 0;
    const e = {
      key: 'k',
      what: 'do the thing',
      find: async () => ({ ok: true }),
      act: async () => {
        actCalls += 1;
        return { ok: true };
      },
    };

    const result = await effect(ledger, e);
    expect(result).toEqual({ ok: true });
    expect(actCalls).toBe(0);
    ledger.close();
  });

  it('retryable error where the action did work', async () => {
    const ledger = openLedger(ledgerFile(), 'run-one');
    let worked = false;
    const e = {
      key: 'k',
      what: 'do the thing',
      find: async () => (worked ? { ok: true } : null),
      act: async () => {
        worked = true;
        const err = new Error('answer lost') as Error & { retryable: boolean };
        err.retryable = true;
        throw err;
      },
    };

    const result = await effect(ledger, e);
    expect(result).toEqual({ ok: true });

    const done = ledger.entries().find((entry) => entry.kind === 'effect.done')!;
    expect(done.found).toBe(true);
    ledger.close();
  });

  it('failed then tried again', async () => {
    const ledger = openLedger(ledgerFile(), 'run-one');
    let attempts = 0;

    const failing = {
      key: 'k',
      what: 'do the thing',
      find: async () => null,
      act: async () => {
        attempts += 1;
        throw new Error('boom');
      },
    };
    await expect(effect(ledger, failing)).rejects.toThrow('boom');
    expect(ledger.entries().some((entry) => entry.kind === 'effect.failed')).toBe(true);

    const working = {
      key: 'k',
      what: 'do the thing',
      find: async () => null,
      act: async () => ({ ok: true }),
    };
    const result = await effect(ledger, working);
    expect(result).toEqual({ ok: true });
    expect(attempts).toBe(1);
    ledger.close();
  });

  it('two calls at once share one promise', async () => {
    const ledger = openLedger(ledgerFile(), 'run-one');
    let actCalls = 0;
    const e = {
      key: 'k',
      what: 'do the thing',
      find: async () => null,
      act: async () => {
        actCalls += 1;
        await sleep(30);
        return { ok: true };
      },
    };

    const [first, second] = await Promise.all([effect(ledger, e), effect(ledger, e)]);
    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(actCalls).toBe(1);
    ledger.close();
  });

  it('a killed child between act and done leaves exactly one line', async () => {
    const buildDir = join(dir, 'build');
    await compileChild(buildDir);

    const file = ledgerFile();
    const actionFile = join(dir, 'action.txt');
    writeFileSync(actionFile, '');

    const childPath = join(buildDir, 'test', 'helpers', 'effect-child.js');
    const child = spawn(process.execPath, [childPath, file, actionFile], { stdio: 'ignore' });

    await waitFor(() => existsSync(actionFile) && readFileSync(actionFile, 'utf8').trim() !== '');
    child.kill('SIGKILL');
    await new Promise<void>((resolve) => child.once('exit', () => resolve()));

    const ledger = openLedger(file, 'parent-run');
    let acted = false;
    const result = await effect(ledger, {
      key: 'append',
      what: 'append a line',
      find: async () => {
        const content = readFileSync(actionFile, 'utf8').trim();
        return content === '' ? null : { lines: content.split('\n').length };
      },
      act: async () => {
        acted = true;
        appendFileSync(actionFile, 'extra\n');
        return { lines: 2 };
      },
    });

    expect(acted).toBe(false);
    expect(result).toEqual({ lines: 1 });
    ledger.close();

    expect(readFileSync(actionFile, 'utf8').trim().split('\n')).toEqual(['done']);
  });
});
