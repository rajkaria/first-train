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

  it('repairs a half-written tail in bytes when an entry has an emoji', () => {
    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    first.write('note', { text: 'héllo 😀' });
    first.close();

    const tail = '{"seq":2,"at":"cut","run":"run-one","kind":"half';
    writeFileSync(file, Buffer.concat([readFileSync(file), Buffer.from(tail)]));

    const second = openLedger(file, 'run-one');
    const entries = second.entries();
    second.close();

    expect(entries.map((e) => e.kind)).toEqual(['note', 'ledger.repaired']);
    expect(entries[0]!.text).toBe('héllo 😀');
    expect(entries[1]!.bytes).toBe(Buffer.byteLength(tail));
    expect(readFileSync(file, 'utf8')).not.toContain('"half');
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

  it('closes for writing and releases the lock', () => {
    const file = ledgerFile();
    const ledger = openLedger(file, 'run-one');
    ledger.write('first', {});
    ledger.close();
    expect(existsSync(`${file}.lock`)).toBe(false);
    expect(() => ledger.write('second', {})).toThrow(/closed for writing/);
    expect(ledger.entries().map((entry) => entry.kind)).toEqual(['first']);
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

  it('replaces keys inside a longer string and keeps the rest', () => {
    const file = ledgerFile();
    const key = `ghp_${'a'.repeat(30)}`;
    const sk = `sk-${'b'.repeat(25)}`;
    const task = `task-${'c'.repeat(25)}`;
    const first = openLedger(file, 'run-one');
    first.write('mixed', { msg: `token ${key} here`, sk: `key=${sk} end`, task });
    first.close();

    const entry = readLedger(file)[0]!;
    expect(entry.msg).toBe('token [hidden] here');
    expect(entry.sk).toBe('key=[hidden] end');
    expect(entry.task).toBe(task);
  });

  it('keeps entries in memory after opening', () => {
    const file = ledgerFile();
    const first = openLedger(file, 'run-one');
    first.write('first', {});
    rmSync(file, { force: true });
    expect(first.entries().map((e) => e.kind)).toEqual(['first']);
    first.write('second', {});
    expect(first.entries().map((e) => e.kind)).toEqual(['first', 'second']);
    first.close();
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
