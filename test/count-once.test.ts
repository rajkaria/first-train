import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Entry } from '../src/ledger/ledger.js';
import { openLedger } from '../src/ledger/ledger.js';
import { checksDoneKey, gateDoneKey, trainBuiltKey, writeKeyed } from '../src/ledger/keys.js';
import { spendEntries } from '../src/crew/budget.js';
import { readFacts } from '../src/report/facts.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { scanText } from '../src/report/scan-text.js';
import type { ScanResult } from '../src/types.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function tempLedger() {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-keys-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const ledger = openLedger(join(dir, 'ledger.jsonl'), 'run-1');
  cleanups.push(async () => ledger.close());
  return ledger;
}

function entry(seq: number, kind: string, facts: Record<string, unknown>): Entry {
  return { seq, at: '2024-01-01T22:00:00.000Z', run: 'run-1', kind, ...facts };
}

describe('count once', () => {
  it('skips a keyed line when an old unkeyed line has the same identity', async () => {
    const ledger = await tempLedger();
    ledger.write('repair.attempt', { id: '1+2', attempt: 1, usd: 0.25 });
    const written = writeKeyed(ledger, 'repair.attempt', '1+2:1:abc', {
      id: '1+2',
      attempt: 1,
      usd: 0.25,
    });
    expect(written).toBeNull();
    expect(ledger.entries()).toHaveLength(1);
  });

  it('skips duplicate train, checks and gate lines', async () => {
    const ledger = await tempLedger();
    const train = { try: 1, branch: 'first-train/a', sha: 's1', ids: ['1'] };
    writeKeyed(ledger, 'train.built', trainBuiltKey(train), train);
    expect(writeKeyed(ledger, 'train.built', trainBuiltKey(train), train)).toBeNull();
    const checks = {
      sha: 's1',
      pull: 3,
      finished: true,
      checks: { results: [{ name: 'test', state: 'passed', failures: null }] },
    };
    writeKeyed(ledger, 'checks.done', checksDoneKey(checks), checks);
    expect(writeKeyed(ledger, 'checks.done', checksDoneKey(checks), checks)).toBeNull();
    const gate = { sha: 's1', pull: 3, gate: { state: 'passed', passed: true } };
    writeKeyed(ledger, 'gate.done', gateDoneKey(gate), gate);
    expect(writeKeyed(ledger, 'gate.done', gateDoneKey(gate), gate)).toBeNull();
    expect(ledger.entries()).toHaveLength(3);
  });

  it('counts old double repair.done lines once in spend and the report', () => {
    const done = {
      id: '12+13',
      outcome: 'repaired',
      retryable: false,
      reason: '',
      how: 'lists',
      files: [],
      car: null,
      proof: null,
      attempts: [{ attempt: 1, how: 'tirion', outcome: 'accepted', reason: '', usd: 0.25, findings: [] }],
      usd: 0.5,
    };
    const refused = { id: '14+15', attempt: 1, rule: 'weakened-test', file: 'a', detail: 'b' };
    const checks = {
      sha: 'trainsha',
      pull: 21,
      finished: true,
      runUrl: 'u',
      checks: { results: [{ name: 'test', state: 'passed', failures: null, url: 'j' }] },
    };
    const gate = { sha: 'trainsha', pull: 21, gate: { state: 'passed', passed: true, reason: 'ok' } };
    const entries: Entry[] = [
      entry(1, 'repair.done', done),
      entry(2, 'repair.done', done),
      entry(3, 'repair.refused', refused),
      entry(4, 'repair.refused', refused),
      entry(5, 'checks.done', checks),
      entry(6, 'checks.done', checks),
      entry(7, 'gate.done', gate),
      entry(8, 'gate.done', gate),
    ];
    expect(spendEntries(entries)).toBe(0.5);
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.repairs).toHaveLength(1);
    expect(facts.refused).toHaveLength(1);
    expect(facts.checksRun).toBe(1);
    expect(facts.checkJobs).toBe(1);
  });

  it('counts earlier check results apart from checks run in this run', () => {
    const checks = (sha: string, startedAt?: string) => ({
      sha,
      role: 'probe',
      finished: true,
      ...(startedAt === undefined ? {} : { startedAt }),
      checks: {
        sha,
        finished: true,
        startedAt: startedAt ?? null,
        results: [{ name: 'test', state: 'passed', failures: null, url: 'j' }],
      },
    });
    const entries: Entry[] = [
      entry(1, 'night.start', { config: {} }),
      entry(2, 'checks.done', checks('old', '2024-01-01T21:00:00.000Z')),
      entry(3, 'checks.done', checks('new', '2024-01-01T22:01:00.000Z')),
      entry(4, 'checks.done', checks('legacy')),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.checksRun).toBe(2);
    expect(facts.checksEarlier).toBe(1);
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('Checks run:** 2');
    expect(md).toContain('Earlier results used again:** 1');
  });

  it('prints one clash in the singular', () => {
    const result: ScanResult = {
      repo: 'owner/repo',
      base: 'main',
      baseSha: 'abcdef123456',
      scannedAt: '2024-01-01T00:00:00Z',
      open: 2,
      read: 2,
      ready: [
        { number: 1, title: 'One', author: 'a', headSha: '1', baseRef: 'main', createdAt: '', updatedAt: '', isDraft: false, mergeable: 'MERGEABLE', checks: 'passed', approved: false, additions: 0, deletions: 0, url: '' },
        { number: 2, title: 'Two', author: 'b', headSha: '2', baseRef: 'main', createdAt: '', updatedAt: '', isDraft: false, mergeable: 'MERGEABLE', checks: 'passed', approved: false, additions: 0, deletions: 0, url: '' },
      ],
      notReady: [],
      clashesWithBase: [],
      pairsTested: 1,
      clashes: [{ a: 1, b: 2, files: ['f.txt'] }],
      train: [1],
    };
    const text = scanText(result);
    expect(text).toContain('#1  1 clash ');
    expect(text).not.toContain('1 clashes');
  });
});
