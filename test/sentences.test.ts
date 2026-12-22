import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import type { Entry } from '../src/ledger/ledger.js';
import { openLedger } from '../src/ledger/ledger.js';
import { readFacts } from '../src/report/facts.js';
import { defaultWords } from '../src/report/format.js';
import { headlineSentence, offeredSentences, sentencesHash, trueSentences } from '../src/report/sentences.js';
import { ensureWords } from '../src/report/write.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

function entry(seq: number, at: string, kind: string, facts: Record<string, unknown> = {}): Entry {
  return { seq, at, run: 'run-1', kind, ...facts };
}

function readyLedger(): Entry[] {
  const ready = Array.from({ length: 12 }, (_, index) => ({ number: 101 + index, title: `Car ${index + 1}` }));
  const ids = ready.map((car) => String(car.number));
  return [
    entry(1, '2024-01-01T22:00:00.000Z', 'night.start', {
      restarts: 2,
      config: { queue: 'owner/repo', repo: 'owner/repo' },
    }),
    entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
      open: 40,
      read: 40,
      ready,
      notReady: [],
      clashes: [],
    }),
    entry(3, '2024-01-01T22:02:00.000Z', 'night.gap', {
      from: '2024-01-01T22:01:00.000Z',
      to: '2024-01-01T22:42:00.000Z',
      seconds: 2460,
    }),
    entry(4, '2024-01-01T22:03:00.000Z', 'repair.done', {
      id: '1740+1837',
      outcome: 'repaired',
      how: 'tirion',
      reason: '',
      files: ['src/a.ts'],
      car: { id: '1740+1837', numbers: [1740, 1837], title: 'Repair the clash' },
      proof: { branch: 'first-train/pair-1234567890ab', pull: 50, pullUrl: 'https://github.com/owner/repo/pull/50' },
      attempts: [{ attempt: 1, outcome: 'accepted' }],
      usd: 0.1,
    }),
    entry(5, '2024-01-01T22:04:00.000Z', 'train.joined', { car: '101', files: ['CHANGELOG.md'] }),
    entry(6, '2024-01-01T22:04:00.000Z', 'train.joined', { car: '102', files: ['CHANGELOG.md'] }),
    entry(7, '2024-01-01T22:04:00.000Z', 'train.joined', { car: '103', files: ['CHANGELOG.md'] }),
    entry(8, '2024-01-01T22:05:00.000Z', 'train.done', {
      outcome: 'ready',
      reason: 'The train is ready to merge.',
      baseSha: 'base1234567890',
      branch: 'first-train/abc123def456',
      sha: 'trainsha',
      pull: 51,
      pullUrl: 'https://github.com/owner/repo/pull/51',
      ids,
    }),
    entry(9, '2024-01-01T22:06:00.000Z', 'round.done', {
      outcome: 'ready',
      branch: 'first-train/abc123def456',
      sha: 'trainsha',
      pull: 51,
      pullUrl: 'https://github.com/owner/repo/pull/51',
      ids,
      dropped: [
        {
          id: '1829',
          why: {
            kind: 'gate',
            issues: ['425 of its 732 new lines are copies'],
            reason: 'The quality gate failed: 425 of its 732 new lines are copies, the limit is 3%.',
          },
        },
      ],
      repaired: [],
      needsPerson: [
        { id: '1651+1849', kind: 'same-fix', reason: 'Both make the same fix.' },
        { id: '20+21', kind: 'opposite', reason: 'They make opposite changes.' },
        { id: '30+31', kind: 'neighbours', reason: 'A person must decide this pair.' },
        { id: '40+41', kind: 'lists', reason: 'both repair attempts were refused' },
      ],
      left: 0,
    }),
    entry(10, '2024-01-01T22:07:00.000Z', 'round.failed', { message: 'The checks did not finish.' }),
    entry(11, '2024-01-02T03:00:00.000Z', 'night.done', { rounds: 1 }),
  ];
}

function quietLedger(): Entry[] {
  return [
    entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
    entry(2, '2024-01-01T22:01:00.000Z', 'round.same', { reason: 'Same queue.' }),
    entry(3, '2024-01-02T03:01:00.000Z', 'night.done', { rounds: 1 }),
  ];
}

describe('true sentences', () => {
  it('states only true sentences for a 12 car train and counts each once', () => {
    const entries = readyLedger();
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const sentences = trueSentences(facts);
    const byId = new Map(sentences.map((sentence) => [sentence.id, sentence.text]));

    const readyCars = entries
      .filter((item) => item.kind === 'train.done' && item.outcome === 'ready')
      .flatMap((item) => (item.ids as string[]));
    expect(readyCars).toHaveLength(12);
    expect(byId.get('ready-train')).toBe('12 pull requests can land now.');

    const repaired = entries.filter((item) => item.kind === 'repair.done' && item.outcome === 'repaired');
    expect(repaired).toHaveLength(1);
    expect(byId.get('repaired')).toBe('Tirion repaired 1 clash: 1740 and 1837.');

    const joined = entries.filter((item) => item.kind === 'train.joined');
    expect(joined).toHaveLength(3);
    expect(byId.get('lists')).toBe('Code joined the lists of 3 pull requests.');

    const decisions = entries
      .filter((item) => item.kind === 'round.done')
      .flatMap((item) => item.needsPerson as unknown[]);
    expect(decisions).toHaveLength(4);
    expect(byId.get('decide')).toBe('4 pairs need your decision.');
    expect(byId.get('same-fix')).toBe('1651 and 1849 make the same fix.');
    expect(byId.get('gate')).toBe('SonarQube kept 1829 out: 425 of its 732 new lines are copies, the limit is 3%.');
    expect(byId.get('restart')).toBe('The crew was stopped 2 times and carried on.');
    expect(byId.get('gap')).toBe('The computer slept for 41 minutes.');
    expect(facts.errors).toHaveLength(1);
    expect(byId.get('errors')).toBe('The night reported 1 error.');
    expect(byId.has('quiet')).toBe(false);
    expect(headlineSentence(facts)).toBe('12 pull requests can land now.');
    expect(sentencesHash(sentences)).toBe(sentencesHash(trueSentences(facts)));
  });

  it('says a quiet night in hours', () => {
    const facts = readFacts(quietLedger(), { queue: 'owner/repo', repo: 'owner/repo' });
    const sentences = trueSentences(facts);
    const quiet = sentences.find((sentence) => sentence.id === 'quiet');
    expect(quiet?.text).toBe('Nothing in the queue changed for 5 hours.');
    expect(sentences.find((sentence) => sentence.id === 'no-train')?.text).toContain('No train can land now.');
  });

  it('is true for the real round fixture and uses singular words where needed', async () => {
    const text = await readFile(new URL('./fixtures/ride-1.jsonl', import.meta.url), 'utf8');
    const entries = text.trim().split('\n').map((line) => JSON.parse(line) as Entry);
    const facts = readFacts(entries, { queue: 'open-circle/valibot', repo: 'rajkaria/valibot' });
    const sentences = trueSentences(facts);
    const roundDone = entries.filter((item) => item.kind === 'round.done').at(-1)!;
    const needsPerson = roundDone.needsPerson as { id: string; kind: string }[];
    const byId = new Map(sentences.map((sentence) => [sentence.id, sentence.text]));

    expect(byId.has('ready-train')).toBe(false);
    expect(byId.get('no-train')).toContain('17.6% of the new lines are copies');
    expect(byId.get('decide')).toBe(`${needsPerson.length} pairs need your decision.`);
    expect(byId.get('same-fix')).toBe('1527 and 1640 make the same fix.');
    expect(byId.has('repaired')).toBe(false);
    expect(byId.has('gate')).toBe(false);
    expect(byId.has('restart')).toBe(false);
    expect(byId.has('gap')).toBe(false);
    expect(byId.has('quiet')).toBe(false);
    expect(byId.has('errors')).toBe(false);
  });

  it('keeps the gate sentence short and lists three ids with commas and and', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 3, read: 3, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'not-ready',
        dropped: [
          {
            id: '1829',
            why: {
              kind: 'gate',
              issues: ['x'.repeat(140)],
              reason: 'The quality gate failed: 16.9% of the new lines are copies, the limit is 3%.',
            },
          },
        ],
        repaired: [],
        needsPerson: [],
        left: 0,
      }),
    ];
    const one = trueSentences(readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' }));
    expect(one.find((sentence) => sentence.id === 'gate')?.text).toBe(
      'SonarQube kept 1829 out: 16.9% of its new lines are copies, the limit is 3%.',
    );

    entries[2] = entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
      outcome: 'not-ready',
      dropped: [
        { id: '1829', why: { kind: 'gate', reason: 'The quality gate failed: 10% copies.' } },
        { id: '1520', why: { kind: 'gate', reason: 'The quality gate failed: 8% copies.' } },
        { id: '1778', why: { kind: 'gate', reason: 'The quality gate failed: 5% copies.' } },
      ],
      repaired: [],
      needsPerson: [],
      left: 0,
    });
    const many = trueSentences(readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' }));
    expect(many.find((sentence) => sentence.id === 'gate')?.text).toBe(
      'SonarQube kept 3 pull requests out: 1829, 1520 and 1778.',
    );
  });

  it('uses the first issue in at most 100 characters and no file list', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 1, read: 1, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'not-ready',
        dropped: [
          {
            id: '1830',
            why: {
              kind: 'gate',
              issues: [`src/a.ts:1 MAJOR: ${'x'.repeat(140)}`, 'second issue'],
              reason: 'The quality gate failed: 0 bugs, 0 vulnerabilities, 0 code smells.',
            },
          },
        ],
        repaired: [],
        needsPerson: [],
        left: 0,
      }),
    ];
    const sentences = trueSentences(readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' }));
    const gate = sentences.find((sentence) => sentence.id === 'gate')?.text ?? '';
    const detail = gate.slice('SonarQube kept 1830 out: '.length).replace(/\.$/, '');
    expect(detail.length).toBeLessThanOrEqual(100);
    expect(gate).not.toContain('second issue');
    expect(gate).not.toContain('....');
  });

  it('does not offer the headline sentences to the conductor', () => {
    const ready = readFacts(readyLedger(), { queue: 'owner/repo', repo: 'owner/repo' });
    expect(offeredSentences(ready).map((sentence) => sentence.id)).not.toContain('ready-train');
    const quiet = readFacts(quietLedger(), { queue: 'owner/repo', repo: 'owner/repo' });
    expect(offeredSentences(quiet).map((sentence) => sentence.id)).not.toContain('no-train');
    expect(defaultWords(ready).text).not.toContain(headlineSentence(ready));
    expect(defaultWords(quiet).text).not.toContain(headlineSentence(quiet));
  });

  it('reuses stored words only when the sentences hash is the same', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'first-train-words-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, 'ledger.jsonl');
    const config: Config = {
      repo: 'owner/repo',
      queue: 'owner/repo',
      base: 'main',
      syncBase: false,
      node: '24',
      setup: [],
      checks: [],
      checkMinutes: 20,
      maxCars: 12,
      limit: 100,
      models: { crew: '', repair: '' },
      budgetUsd: { night: 20, repair: 1 },
    };
    const ledger = openLedger(file, 'run-1');
    const entries = readyLedger();
    for (const item of entries) ledger.write(item.kind, item);
    const firstFacts = readFacts(ledger.entries(), { queue: 'owner/repo', repo: 'owner/repo' });
    const first = await ensureWords({ facts: firstFacts, ledger, config, modelKeys: {}, allowModel: false });
    expect(first.hash).toBe(sentencesHash(trueSentences(firstFacts)));
    expect(first.ids).toEqual(['decide', 'repaired', 'gate']);
    const count = (): number => ledger.entries().filter((item) => item.kind === 'report.words').length;
    expect(count()).toBe(1);

    const sameFacts = readFacts(ledger.entries(), { queue: 'owner/repo', repo: 'owner/repo' });
    await ensureWords({ facts: sameFacts, ledger, config, modelKeys: {}, allowModel: false });
    expect(count()).toBe(1);

    ledger.write('round.failed', { message: 'The checks did not finish.' });
    const changedFacts = readFacts(ledger.entries(), { queue: 'owner/repo', repo: 'owner/repo' });
    await ensureWords({ facts: changedFacts, ledger, config, modelKeys: {}, allowModel: false });
    expect(count()).toBe(2);
    const stored = ledger.entries().filter((item) => item.kind === 'report.words').at(-1)!;
    expect(String(stored.hash)).toBe(sentencesHash(trueSentences(changedFacts)));
    ledger.close();
  });
});
