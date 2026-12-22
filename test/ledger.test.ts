import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { openLedger, readLedger } from '../src/ledger/ledger.js';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'first-train-ledger-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function ledgerFile(): string {
  return join(dir, 'ledger.jsonl');
}

describe('ledger', () => {
  it('carries on after reopen', () => {
    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    first.write('first', { n: 1 });
    first.close();

    const second = openLedger(file, 'run-one');
    const entry = second.write('second', { n: 2 });
    second.close();

    expect(entry.seq).toBe(2);
    expect(readLedger(file).map((e) => e.seq)).toEqual([1, 2]);
  });

  it('repairs a half-written last line', () => {
    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    first.write('first', { n: 1 });
    first.close();

    const tail = '{"seq":2,"at":"cut","run":"run-one","kind":"half';
    writeFileSync(file, readFileSync(file, 'utf8') + tail);

    const second = openLedger(file, 'run-one');
    const entries = second.entries();
    second.close();

    expect(entries.map((e) => e.kind)).toEqual(['first', 'ledger.repaired']);
    expect(entries[1]!.bytes).toBe(tail.length);
  });

  it('throws on damage in the middle', () => {
    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    first.write('one', {});
    first.write('two', {});
    first.write('three', {});
    first.close();

    const lines = readFileSync(file, 'utf8').split('\n');
    lines[1] = 'this is not json';
    writeFileSync(file, lines.join('\n'));

    expect(() => readLedger(file)).toThrow(/line 2/);
  });

  it('takes over a dead lock and refuses a live one', async () => {
    const file = ledgerFile();
    const lockFile = `${file}.lock`;

    const dead = spawn(process.execPath, ['-e', '']);
    const deadPid = dead.pid!;
    await new Promise<void>((resolve) => dead.once('exit', () => resolve()));
    writeFileSync(lockFile, String(deadPid));

    const first = openLedger(file, 'run-one');
    first.write('first', {});
    expect(() => openLedger(file, 'run-one')).toThrow(/locked/);
    first.close();
    expect(existsSync(lockFile)).toBe(false);
  });

  it('hides keys at depth', () => {
    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    first.write('secrets', {
      level: {
        gh: 'ghp_abcdefghijklmnopqrstuvwxyz012345',
        sk: `sk-${'a'.repeat(25)}`,
        deep: [{ pat: 'github_pat_ABCDEFGHIJKLMNOPQRSTUVWXYZ012345' }],
      },
      clean: 'keep me',
    });
    first.close();

    const entry = readLedger(file)[0]!;
    const level = entry.level as Record<string, unknown>;
    expect(level.gh).toBe('[hidden]');
    expect(level.sk).toBe('[hidden]');
    const deep = level.deep as Array<Record<string, unknown>>;
    expect(deep[0]!.pat).toBe('[hidden]');
    expect(entry.clean).toBe('keep me');
  });

  it('hides values of secret environment variables', () => {
    const secret = 'plain-value-for-redaction-test-123456789';
    process.env.FIRST_TRAIN_TEST_TOKEN = secret;

    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    first.write('env', { token: secret, other: 'normal' });
    first.close();
    delete process.env.FIRST_TRAIN_TEST_TOKEN;

    const entry = readLedger(file)[0]!;
    expect(entry.token).toBe('[hidden]');
    expect(entry.other).toBe('normal');
  });

  it('facts cannot overwrite fixed fields', () => {
    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    const entry = first.write('real-kind', { seq: 99, at: 'bad', run: 'bad', kind: 'bad', n: 1 });
    first.close();

    expect(entry.seq).toBe(1);
    expect(entry.run).toBe('run-one');
    expect(entry.kind).toBe('real-kind');
    expect(entry.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(entry.n).toBe(1);

    const stored = readLedger(file)[0]!;
    expect(stored.seq).toBe(1);
    expect(stored.kind).toBe('real-kind');
    expect(stored.n).toBe(1);
  });
});
