import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../src/ledger/ledger.js';
import { readFacts } from '../src/report/facts.js';
import { capWords, defaultWords } from '../src/report/format.js';
import { fallbackIds, offeredSentences, trueSentences } from '../src/report/sentences.js';
import { renderHtml } from '../src/report/html.js';
import { renderMarkdown } from '../src/report/markdown.js';
import { hasRuleSentence } from '../src/report/rules.js';
import { ringOrder } from '../src/report/svg.js';
import { decisionCards, hiddenPairSentence } from '../src/report/view.js';
import { runReportCommand } from '../src/commands/report.js';

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((fn) => fn()));
});

function entry(seq: number, at: string, kind: string, facts: Record<string, unknown> = {}): Entry {
  return { seq, at, run: 'run-1', kind, ...facts };
}

function fullLedger(): Entry[] {
  const hostile = 'Add <script>alert(9)</script> and ](javascript:alert(9))';
  return [
    entry(1, '2024-01-01T22:00:00.000Z', 'night.start', {
      until: '2024-01-02T06:00:00.000Z',
      restart: false,
      config: { queue: 'owner/repo', repo: 'owner/repo' },
    }),
    entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
      repo: 'owner/repo',
      baseSha: 'base1234567890',
      open: 6,
      read: 5,
      ready: [
        { number: 12, title: hostile },
        { number: 13, title: 'Fix the parser' },
        { number: 14, title: 'Update docs' },
      ],
      notReady: [{ number: 15, reason: 'It is a draft.' }],
      clashes: [{ a: 12, b: 13, files: ['src/a.ts'] }],
    }),
    entry(3, '2024-01-01T22:10:00.000Z', 'repair.done', {
      id: '12+13',
      outcome: 'repaired',
      retryable: false,
      reason: '',
      how: 'lists',
      files: ['src/a.ts'],
      car: { id: '12+13', numbers: [12, 13], title: 'Repair the clash between 12 and 13' },
      proof: {
        sha: 'repairsha',
        branch: 'first-train/pair-abc123def456',
        pull: 20,
        pullUrl: 'https://github.com/owner/repo/pull/20',
        ok: true,
      },
      attempts: [{ attempt: 1, how: 'tirion', outcome: 'accepted', reason: '', usd: 0.25, findings: [] }],
      usd: 0.5,
    }),
    entry(4, '2024-01-01T22:20:00.000Z', 'round.done', {
      outcome: 'ready',
      branch: 'first-train/abc123def456',
      sha: 'trainsha',
      pull: 21,
      pullUrl: 'https://github.com/owner/repo/pull/21',
      ids: ['12+13', '14'],
      dropped: [{ id: '16', why: { kind: 'gate', issues: ['coverage below target'] } }],
      repaired: ['12+13'],
      needsPerson: [{ id: '30+31', reason: 'The detective found the same fix.' }],
      left: 0,
      usd: 1.2,
    }),
    entry(5, '2024-01-01T22:21:00.000Z', 'train.built', {
      try: 1,
      branch: 'first-train/abc123def456',
      sha: 'trainsha',
      ids: ['12+13', '14'],
    }),
    entry(6, '2024-01-01T22:30:00.000Z', 'train.done', {
      outcome: 'ready',
      reason: 'The train is ready to merge.',
      baseSha: 'base1234567890',
      branch: 'first-train/abc123def456',
      sha: 'trainsha',
      pull: 21,
      pullUrl: 'https://github.com/owner/repo/pull/21',
      ids: ['12+13', '14'],
      tries: 1,
    }),
    entry(7, '2024-01-01T22:31:00.000Z', 'checks.done', {
      sha: 'trainsha',
      role: 'pair',
      branch: 'first-train/abc123def456',
      pull: 21,
      pullUrl: 'https://github.com/owner/repo/pull/21',
      finished: true,
      runUrl: 'https://github.com/owner/repo/actions/runs/7',
      checks: {
        sha: 'trainsha',
        finished: true,
        runUrl: 'https://github.com/owner/repo/actions/runs/7',
        results: [
          { name: 'test', state: 'passed', failures: null, url: 'https://github.com/owner/repo/actions/runs/7/job/1' },
          { name: 'lint', state: 'passed', failures: null, url: 'https://github.com/owner/repo/actions/runs/7/job/2' },
        ],
      },
    }),
    entry(8, '2024-01-01T22:32:00.000Z', 'gate.done', {
      sha: 'trainsha',
      pull: 21,
      pullUrl: 'https://github.com/owner/repo/pull/21',
      gate: {
        state: 'passed',
        passed: true,
        reason: 'The quality gate passed.',
        sha: 'trainsha',
        analysedAt: '2024-01-01T22:32:00.000Z',
        url: 'https://sonarcloud.io/dashboard?id=proj&pullRequest=21',
      },
    }),
    entry(9, '2024-01-01T22:33:00.000Z', 'rival', {
      id: '30+31',
      verdict: 'same-fix',
      a: 30,
      b: 31,
      aTitle: 'Fix the date ](javascript:alert(2))',
      bTitle: 'Fix the date <script>alert(2)</script>',
      why: 'Both pull requests make the same fix.',
      sentence: '30 passes the tests of 31.',
    }),
    entry(10, '2024-01-01T22:34:00.000Z', 'repair.refused', {
      id: '40+41',
      attempt: 1,
      rule: 'weakened-test',
      file: 'test/a.test.ts',
      detail: 'A test was skipped.',
    }),
    entry(11, '2024-01-01T22:35:00.000Z', 'agent.asked', {
      role: 'dispatcher',
      model: 'deepseek:deepseek-flash',
      tokensIn: 100,
      tokensOut: 20,
      usd: 0.03,
      priced: true,
      seconds: 1,
      problem: '',
    }),
    entry(12, '2024-01-01T22:36:00.000Z', 'agent.asked', {
      role: 'detective',
      model: 'deepseek:deepseek-flash',
      tokensIn: 50,
      tokensOut: 10,
      usd: 0.02,
      priced: true,
      seconds: 1,
      problem: '',
    }),
    entry(13, '2024-01-01T22:37:00.000Z', 'effect.done', {
      key: 'owner/repo:pull:first-train/abc123def456',
      what: 'open a pull request from first-train/abc123def456 into main',
      found: false,
      result: { number: 21 },
    }),
    entry(14, '2024-01-01T22:38:00.000Z', 'effect.done', {
      key: 'owner/repo:close:first-train/old',
      what: 'close pull request 19 for first-train/old',
      found: false,
      result: { number: 19 },
    }),
    entry(15, '2024-01-01T22:39:00.000Z', 'round.failed', {
      message: 'The checks did not finish.',
      stack: 'Error: The checks did not finish.',
    }),
    entry(16, '2024-01-02T05:59:00.000Z', 'round.same', { reason: 'Same queue.' }),
    entry(17, '2024-01-02T06:00:00.000Z', 'night.done', { rounds: 2, usd: 1.25 }),
  ];
}

function collectNumbers(value: unknown, out: Set<string>): void {
  if (typeof value === 'number' && Number.isFinite(value)) out.add(String(value));
  else if (typeof value === 'string') {
    for (const match of value.match(/\d+(?:\.\d+)?/g) ?? []) out.add(String(Number(match)));
  } else if (Array.isArray(value)) for (const item of value) collectNumbers(item, out);
  else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) collectNumbers(item, out);
  }
}

function visibleHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ');
}

function outputNumbers(text: string): string[] {
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).map((token) => String(Number(token)));
}

describe('morning report', () => {
  it('renders a full ledger in markdown and html with every fact', () => {
    const entries = fullLedger();
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.started?.seq).toBe(1);
    expect(facts.ended?.seq).toBe(17);
    expect(facts.restarts).toBe(0);
    expect(facts.rounds.total).toBe(2);
    expect(facts.rounds.nothingNew).toBe(1);
    expect(facts.queue).toMatchObject({ open: 6, read: 5, ready: 3, clashPairs: 1, clashingCars: 2 });
    expect(facts.train?.pull).toBe(21);
    expect(facts.train?.cars.map((car) => car.id)).toEqual(['12+13', '14']);
    expect(facts.repairs[0]?.howText).toBe('Code kept both lists');
    expect(facts.repairs[0]?.proofUrls.length).toBeGreaterThan(0);
    expect(facts.rivals[0]?.sentence).toBe('30 passes the tests of 31.');
    expect(facts.leftOut.length).toBeGreaterThan(0);
    expect(facts.refused[0]?.rule).toBe('weakened-test');
    expect(facts.checksRun).toBe(1);
    expect(facts.pullsOpened).toBe(1);
    expect(facts.pullsClosed).toBe(1);
    expect(facts.spend.byRole.map((role) => role.role)).toEqual(['tirion', 'dispatcher', 'detective']);
    expect(facts.errors[0]?.message).toBe('The checks did not finish.');
    expect(facts.empty).toBe(false);

    const words = { headline: 'The morning report', text: 'One train is ready to merge.' };
    const md = renderMarkdown(facts, words);
    const html = renderHtml(facts, words);
    expect(md).toContain('# 3 pull requests can land now.');
    expect(md).toContain('## On the train');
    expect(md).toContain('## You decide');
    expect(md).toContain('## What was repaired');
    expect(md).toContain('## Clash map');
    expect(md).toContain('## Left out');
    expect(md).toContain('## What went wrong');
    expect(md).toContain('## The numbers');
    expect(md).toContain('left out');
    expect(html).toContain('Review the train');
    expect(html).toContain('first-train/abc123def456');
    expect(html).toContain('<svg');
    expect(html).toContain('edge repaired');
    const svgAt = html.indexOf('<svg');
    expect(html.indexOf('<line', svgAt)).toBeGreaterThan(svgAt);
    expect(html.indexOf('<line', svgAt)).toBeLessThan(html.indexOf('<circle', svgAt));
    expect(html).toContain('The numbers');
    expect(md).not.toMatch(/https?:\/\/github\.com/);
    expect(md).not.toMatch(/#\d/);

    const known = new Set<string>();
    collectNumbers(facts, known);
    for (const number of outputNumbers(md)) expect(known.has(number), `md number ${number}`).toBe(true);
    for (const number of outputNumbers(visibleHtml(html))) {
      expect(known.has(number), `html number ${number}`).toBe(true);
    }
  });

  it('labels pull requests that change the workflows under Left out', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        repo: 'owner/repo',
        baseSha: 'base',
        open: 2,
        read: 2,
        ready: [{ number: 1, title: 'Source change' }],
        notReady: [{ number: 2, reason: 'changes .github/', title: 'Workflow change' }],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'ready',
        branch: '',
        sha: '',
        pull: 0,
        pullUrl: '',
        ids: ['1'],
        dropped: [],
        repaired: [],
        needsPerson: [],
        left: 0,
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const words = { headline: 'The morning report', text: 'Work went on.' };
    const md = renderMarkdown(facts, words);
    const html = renderHtml(facts, words);
    expect(md).toContain('Changes the workflows, a person must merge it');
    expect(html).toContain('Changes the workflows, a person must merge it');
  });

  it('states clock gaps, soft clashes and the gate reason for a left out car', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        repo: 'owner/repo',
        baseSha: 'base',
        open: 3,
        read: 3,
        ready: [
          { number: 1, title: 'List one' },
          { number: 2, title: 'List two' },
          { number: 3, title: 'Gate car' },
        ],
        notReady: [],
        clashes: [{ a: 1, b: 2, files: ['CHANGELOG.md'], soft: true }],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'night.gap', {
        from: '2024-01-01T22:01:00.000Z',
        to: '2024-01-01T22:11:00.000Z',
        seconds: 600,
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'round.done', {
        outcome: 'not-ready',
        branch: '',
        sha: '',
        pull: 0,
        ids: [],
        dropped: [
          {
            id: '3',
            why: {
              kind: 'gate',
              issues: ['file.ts DUPLICATION: 49.5 new duplicated lines'],
              reason: 'The quality gate failed: 49.5% of the new lines are copies, the limit is 3%.',
            },
          },
        ],
        repaired: [],
        needsPerson: [],
        left: 0,
      }),
      entry(5, '2024-01-02T06:00:00.000Z', 'night.done', { rounds: 1 }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.hoursRunning).toBe(7.83);
    expect(facts.gaps).toHaveLength(1);
    expect(facts.gapSeconds).toBe(600);
    expect(facts.clashes[0]?.soft).toBe(true);
    expect(facts.leftOut[0]?.reason).toContain('49.5% of the new lines are copies, the limit is 3%');
    const words = { headline: 'The morning report', text: 'Work went on.' };
    const md = renderMarkdown(facts, words);
    const html = renderHtml(facts, words);
    expect(md).toContain('can join the lists');
    expect(md).toContain('1 gap, 600 seconds');
    expect(md).toContain('computer slept');
    expect(md).toContain('49.5% of the new lines are copies, the limit is 3%');
    expect(html).toContain('can join the lists');
    expect(html).toContain('computer slept');
    expect(html).toContain('edge soft');
    expect(html).toContain('<details class="group" open><summary>Quality gate: 1</summary>');
    expect(md).toContain('<details open><summary>Quality gate: 1</summary>');
  });

  it('keeps hostile titles harmless in both outputs', () => {
    const facts = readFacts(fullLedger(), { queue: 'owner/repo', repo: 'owner/repo' });
    const words = { headline: 'Report', text: 'Text.' };
    const md = renderMarkdown(facts, words);
    const html = renderHtml(facts, words);
    expect(md).not.toContain('<script>');
    expect(md).not.toContain('](javascript:');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('&lt;script&gt;');
  });

  it('reports an empty night honestly', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', { outcome: 'empty', branch: '', sha: '', pull: 0, ids: [], dropped: [], repaired: [], needsPerson: [], left: 0 }),
      entry(4, '2024-01-02T06:00:00.000Z', 'night.done', { rounds: 1 }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.empty).toBe(true);
    const words = { headline: 'Nothing was ready to leave', text: 'Nothing was ready to leave. The queue had no pull request that could board.' };
    expect(renderMarkdown(facts, words)).toContain('Nothing was ready to leave');
    expect(renderHtml(facts, words)).toContain('Nothing was ready to leave');
  });

  it('says plainly when a round was cut off', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 1, read: 1, ready: [{ number: 1, title: 'One' }], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'night.done', { stopped: 'time', unfinished: true }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.cutOff).toBe(true);
    const words = { headline: 'Report', text: 'Text.' };
    expect(renderMarkdown(facts, words)).toContain('A round was cut off before it finished.');
    expect(renderHtml(facts, words)).toContain('A round was cut off before it finished.');
  });

  it('says an unfinished run is still running', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 1, read: 1, ready: [{ number: 1, title: 'One' }], clashes: [] }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.running).toBe(true);
    const words = { headline: 'Still here', text: 'Work goes on.' };
    expect(renderMarkdown(facts, words)).toContain('This run is still running.');
    expect(renderHtml(facts, words)).toContain('This run is still running.');
  });

  it('turns refused repairs into plain sentences', () => {
    const facts = readFacts(fullLedger(), { queue: 'owner/repo', repo: 'owner/repo' });
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('Repair of 40 and 41, attempt 1, was refused');
    expect(md).not.toContain('one-side-dropped in');
  });

  it('has a sentence for every rule in the Inspector', async () => {
    const source = await readFile(new URL('../src/repair/inspect.ts', import.meta.url), 'utf8');
    const rules = [...source.matchAll(/add\('([a-z-]+)'/g)].map((match) => match[1]!);
    expect(rules.length).toBeGreaterThan(0);
    for (const rule of new Set(rules)) expect(hasRuleSentence(rule), rule).toBe(true);
    expect(hasRuleSentence('checks-or-gate')).toBe(true);
  });

  it('renders the one-round fixture in the new order and compares every number', async () => {
    const text = await readFile(new URL('./fixtures/ride-1.jsonl', import.meta.url), 'utf8');
    const entries = text.trim().split('\n').map((line) => JSON.parse(line) as Entry);
    const facts = readFacts(entries, { queue: 'open-circle/valibot', repo: 'rajkaria/valibot' });
    expect(facts.run).toBe('ride-1');
    expect(facts.train).toBeNull();
    expect(facts.trainReason?.reason).toContain('17.6% of the new lines are copies');
    expect(facts.decisions).toHaveLength(4);
    expect(facts.leftOut).toHaveLength(41);
    const words = defaultWords(facts);
    const md = renderMarkdown(facts, words);
    const html = renderHtml(facts, words);
    expect(md.split('\n').length).toBeLessThan(200);
    const next = 'No train is ready. The quality gate failed: 17.6% of the new lines are copies, the limit is 3%.';
    expect(md).toContain(next);
    expect(html).toContain(next);
    expect(md).toMatch(/Clashes with main: 26/);
    expect(md).toMatch(/Draft: 9/);
    expect(md).toMatch(/Checks failed: 6/);
    expect(md).toContain('<details><summary>Clashes with main: 26</summary>');
    expect(md).not.toContain('<details open><summary>Clashes with main: 26</summary>');
    expect(md).not.toContain('<details open><summary>Draft: 9</summary>');
    expect(md).not.toContain('## On the train');
    expect(html).not.toContain('On the train</h2>');
    expect(md).not.toContain('1111: 1111');
    expect(html).not.toContain('1111: 1111');
    expect(md).toContain('| code of 1527 | passes | fails 2 |');
    for (const card of decisionCards(facts)) {
      expect(card.reason.length).toBeLessThanOrEqual(240);
      expect(card.reason).not.toContain('\n');
    }
    expect(md).toContain('Repair of 1648 and 1741, attempt 1, was refused: the lines of 1648 were missing in packages/to-json-schema/README.md.');
    expect(md).toContain('54 pairs clash. 40 of 59 ready pull requests are in at least one.');
    expect(md).toContain('and 2 more');
    expect(html.match(/<svg /g)).toHaveLength(5);
    expect(html.match(/<title>[^<]+<\/title>/g)?.length ?? 0).toBeGreaterThanOrEqual(40);
    const mdNumbers = outputNumbers(md);
    const htmlNumbers = outputNumbers(visibleHtml(html));
    expect([...new Set(htmlNumbers)].sort()).toEqual([...new Set(mdNumbers)].sort());
  });

  it('uses and for non-rivals and gives each decision a next step', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], notReady: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'not-ready',
        dropped: [],
        repaired: [],
        left: 0,
        needsPerson: [
          { id: '10+11', kind: 'same-fix', reason: 'Both make the same fix: PR A and PR B agree.' },
          { id: '12+13', kind: 'opposite', reason: 'They make opposite changes.' },
          { id: '14+15', kind: 'neighbours', reason: 'A person must decide this pair.' },
          {
            id: '20+21',
            kind: 'neighbours',
            gateBlame: 21,
            reason: '21 does not pass the quality gate by itself: The quality gate failed: 49.5% of the new lines are copies, the limit is 3%.',
          },
          { id: '30+31', kind: 'lists', reason: 'both repair attempts were refused' },
          { id: '32+33', kind: 'lists', reason: 'both repair attempts were refused' },
        ],
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'repair.done', {
        id: '30+31',
        outcome: 'needs-person',
        reason: 'both repair attempts were refused',
        proof: { branch: 'first-train/pair-abc123def456' },
        attempts: [],
        files: [],
      }),
      entry(5, '2024-01-01T22:04:00.000Z', 'repair.refused', {
        id: '30+31',
        attempt: 2,
        rule: 'weakened-test',
        file: 'test/a.test.ts',
        detail: 'A test was skipped.',
      }),
      entry(6, '2024-01-01T22:05:00.000Z', 'repair.refused', {
        id: '32+33',
        attempt: 2,
        rule: 'weakened-test',
        file: 'test/b.test.ts',
        detail: 'A test was skipped.',
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    const html = renderHtml(facts, { headline: 'Report', text: 'Text.' });

    expect(md).toContain('### 10 or 11');
    expect(md).toContain('### 12 or 13');
    expect(md).toContain('### 14 and 15');
    expect(md).toContain('### 20 and 21');
    expect(html).toContain('<span class="or">or</span>');
    expect(html).toContain('<span class="and">and</span>');
    expect(md).toContain('Pick one and close the other.');
    expect(md).toContain('Ask the author of 21 to remove the copied lines, or accept them yourself.');
    expect(md.toLowerCase()).toContain('it weakened a test in test/a.test.ts');
    expect(md).not.toContain('Both repair attempts were refused.');
    const withBranch = facts.decisions.find((item) => item.id === '30+31');
    expect(withBranch?.action).toBe('Combine them by hand. Tirion\'s attempt is in branch first-train/pair-abc123def456.');
    const withoutBranch = facts.decisions.find((item) => item.id === '32+33');
    expect(withoutBranch?.action).toBe('Combine them by hand.');
  });

  it('keeps only First Train reasons open and leaves the rest closed without reasons', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 5,
        read: 5,
        ready: [],
        notReady: [
          { number: 1, reason: 'GitHub says it conflicts with main', title: 'Conflict title' },
          { number: 2, reason: 'draft', title: 'Draft title' },
        ],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'not-ready',
        needsPerson: [],
        repaired: [],
        left: 0,
        dropped: [
          { id: '3', why: { kind: 'gate', reason: 'The quality gate failed: 10% copies.' } },
          { id: '4', why: { kind: 'crowd', with: ['5'] } },
          { id: '6', why: { kind: 'hidden-pair', with: '7' } },
          { id: '8', why: 'both add nearly the same entry: - a / - b' },
        ],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    const html = renderHtml(facts, { headline: 'Report', text: 'Text.' });

    expect(md).toContain('<details><summary>Clashes with main: 1</summary>');
    expect(md).not.toContain('<details open><summary>Clashes with main');
    expect(md).toContain('- 1: Conflict title');
    expect(md).not.toContain('GitHub says it conflicts with main');
    expect(html).toContain('<details class="group"><summary>Clashes with main: 1</summary>');
    expect(html).not.toContain('GitHub says it conflicts with main');
    expect(md).toContain('<details open><summary>Quality gate: 1</summary>');
    expect(md).toContain('<details open><summary>Crowd: 1</summary>');
    expect(md).toContain('<details open><summary>Checks failed together: 1</summary>');
    expect(md).toContain('<details open><summary>Nearly the same entry: 1</summary>');
  });

  it('orders each ring with neighbours near each other', () => {
    const clashes = [
      { a: '1', b: '4', files: [], repaired: false, seq: 1 },
      { a: '4', b: '3', files: [], repaired: false, seq: 2 },
      { a: '3', b: '2', files: [], repaired: false, seq: 3 },
    ];
    expect(ringOrder(['1', '2', '3', '4'], clashes)).toEqual(['1', '4', '3', '2']);
  });

  it('leaves 12px beside coloured bars', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.failed', { message: 'The checks did not finish.' }),
    ];
    const html = renderHtml(readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' }), {
      headline: 'Report',
      text: 'Text.',
    });
    expect(html).toContain('.next.none{border-left:3px solid var(--accent);padding:10px 0 10px 12px');
    expect(html).toContain('.mistake{border-left:3px solid var(--accent);padding-left:12px');
  });

  it('takes titles from the newest round.looked for every number', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 2, read: 2, ready: [{ number: 5, title: 'Old title' }],
        notReady: [{ number: 6, reason: 'draft', title: 'Old draft' }], clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.looked', {
        open: 2, read: 2, ready: [{ number: 5, title: 'New title' }],
        notReady: [{ number: 6, reason: 'draft', title: 'New draft' }], clashes: [],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.titles['5']).toBe('New title');
    expect(facts.leftOut.find((item) => item.id === '6')?.title).toBe('New draft');
    expect(renderMarkdown(facts, { headline: 'Report', text: 'Text.' })).not.toContain('Old draft');
  });

  it('handles long report text quickly', () => {
    const longDigits = '9'.repeat(100_000);
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], notReady: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'not-ready',
        dropped: [],
        repaired: [],
        left: 0,
        needsPerson: [{ id: '10+11', kind: 'neighbours', reason: 'A person must decide this pair.', crossSentence: longDigits }],
      }),
    ];
    const started = Date.now();
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.decisions).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(100);
    const dashes = `${'-'.repeat(100_000)}x${'z'.repeat(10)}`;
    const capStarted = Date.now();
    expect(capWords(dashes, 100_004)).toBe(`${'-'.repeat(100_000)}x...`);
    expect(Date.now() - capStarted).toBeLessThan(100);
  });

  it('writes report files and remembers the opening words', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'first-train-report-'));
    cleanups.push(() => rm(dir, { recursive: true, force: true }));
    const runDir = join(dir, 'runs', 'run-1');
    await mkdir(runDir, { recursive: true });
    const lines = fullLedger().map((item) => JSON.stringify(item)).join('\n');
    await writeFile(join(runDir, 'ledger.jsonl'), `${lines}\n`, 'utf8');
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      isTTY: false,
      env: {},
      cwd: dir,
    };
    expect(await runReportCommand(['run-1', '--runs', join(dir, 'runs')], io)).toBe(0);
    expect(err.join('')).toBe('');
    expect(out.join('')).toContain('3 pull requests can land now.');
    const md = await readFile(join(runDir, 'report.md'), 'utf8');
    const html = await readFile(join(runDir, 'report.html'), 'utf8');
    expect(md).toContain('## The numbers');
    expect(html).toContain('<!doctype html>');
    const ledger = await readFile(join(runDir, 'ledger.jsonl'), 'utf8');
    expect(ledger).toContain('"kind":"report.words"');
    const before = ledger.split('report.words').length - 1;
    expect(await runReportCommand(['--runs', join(dir, 'runs')], io)).toBe(0);
    const afterLedger = await readFile(join(runDir, 'ledger.jsonl'), 'utf8');
    expect(afterLedger.split('report.words').length - 1).toBe(before);
  });

  it('writes one passed gate line, one proof and sub-items for repaired and joined cars', () => {
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 3,
        read: 3,
        ready: [
          { number: 1740, title: 'Fix tuple end', author: 'alice' },
          { number: 1837, title: 'Add recursion', author: 'bob' },
          { number: 101, title: 'Join the lists', author: 'carol' },
        ],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'repair.done', {
        id: '1740+1837',
        outcome: 'repaired',
        how: 'tirion',
        files: ['src/a.ts'],
        car: { id: '1740+1837', numbers: [1740, 1837], title: 'Repair the clash' },
        proof: {
          sha: 'pairsha',
          branch: 'first-train/pair-abc123def456',
          pull: 11,
          pullUrl: 'https://github.com/owner/repo/pull/11',
        },
        attempts: [{ attempt: 1, outcome: 'accepted' }],
        usd: 0.1,
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'checks.done', {
        sha: 'pairsha',
        branch: 'first-train/pair-abc123def456',
        pull: 11,
        pullUrl: 'https://github.com/owner/repo/pull/11',
        runUrl: 'https://github.com/owner/repo/actions/runs/9',
        finished: true,
        checks: { results: [] },
      }),
      entry(5, '2024-01-01T22:04:00.000Z', 'train.joined', { car: '101', files: ['CHANGELOG.md'] }),
      entry(6, '2024-01-01T22:05:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 12,
        pullUrl: 'https://github.com/owner/repo/pull/12',
        ids: ['1740+1837', '101'],
        cars: [
          { id: '1740+1837', numbers: [1740, 1837], title: 'Repair the clash' },
          { id: '101', numbers: [101], title: 'Join the lists' },
        ],
        tries: 1,
      }),
      entry(7, '2024-01-01T22:06:00.000Z', 'gate.done', {
        sha: 'trainsha',
        pull: 12,
        gate: { state: 'passed', passed: true, reason: 'The quality gate passed.' },
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    expect(md.match(/Quality gate: passed\./g)).toHaveLength(1);
    expect(md).not.toContain('The quality gate passed.');
    expect(md.match(/Proof: pull request 11\./g)).toHaveLength(1);
    expect(md).not.toContain('Proof: proof');
    expect(md).toContain('- 1740 and 1837, repaired by Tirion:');
    expect(md).toContain('  - Fix tuple end, alice');
    expect(md).toContain('  - Add recursion, bob');
    expect(md).toContain('- 101, lists joined by code:');
    expect(md).toContain('  - Join the lists, carol');
  });

  it('labels a lists-only repair as lists joined by code in markdown', () => {
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 2,
        read: 2,
        ready: [
          { number: 12, title: 'First title', author: 'alice' },
          { number: 13, title: 'Second title', author: 'bob' },
        ],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'repair.done', {
        id: '12+13',
        outcome: 'repaired',
        how: 'lists',
        files: ['CHANGELOG.md'],
        car: { id: '12+13', numbers: [12, 13], title: 'Repair the clash' },
        attempts: [{ attempt: 1, outcome: 'accepted' }],
        usd: 0,
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 12,
        ids: ['12+13'],
        cars: [{ id: '12+13', numbers: [12, 13], title: 'Repair the clash' }],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('- 12 and 13, lists joined by code:');
    expect(md).toContain('  - First title, alice');
    expect(md).toContain('  - Second title, bob');
  });

  it('prints one crew line when the dispatcher plan was corrected', () => {
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'agent.corrected', {
        role: 'dispatcher',
        leftOut: [{ kind: 'car', id: '1520', why: 'clash', with: '1829' }],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    const html = renderHtml(facts, { headline: 'Report', text: 'Text.' });
    const line = 'The Dispatcher seated 1829 and 1520 together. They clash, so code left 1520 out.';
    expect(md).toContain('## The crew');
    expect(md).toContain(line);
    expect(html).toContain(line);
  });

  it('counts every cost once, including repairs, across a restart', () => {
    const asked = {
      role: 'dispatcher',
      model: 'm',
      question: 'q1',
      answer: 'a1',
      tokensIn: 10,
      tokensOut: 5,
      usd: 0.03,
      priced: true,
    };
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'agent.asked', asked),
      entry(4, '2024-01-01T22:03:00.000Z', 'agent.asked', { ...asked, role: 'detective', question: 'q2', usd: 0.02 }),
      entry(5, '2024-01-01T22:04:00.000Z', 'repair.attempt', { id: '1648+1741', attempt: 1, usd: 0.1, key: 'a' }),
      entry(6, '2024-01-01T22:05:00.000Z', 'repair.done', {
        id: '1648+1741',
        outcome: 'repaired',
        how: 'tirion',
        usd: 0.1,
        attempts: [{ attempt: 1, usd: 0.1, outcome: 'accepted' }],
      }),
      entry(7, '2024-01-01T22:06:00.000Z', 'agent.asked', { ...asked }),
      entry(8, '2024-01-01T22:07:00.000Z', 'repair.attempt', { id: '1648+1741', attempt: 1, usd: 0.1, key: 'a' }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const plainSum = 0.03 + 0.02 + 0.1;
    expect(facts.spend.total).toBeCloseTo(plainSum, 4);
    expect(facts.spend.byRole.find((role) => role.role === 'tirion')?.usd).toBeCloseTo(0.1, 4);
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    const html = renderHtml(facts, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('Total $0.15.');
    expect(md).toContain('tirion');
    expect(html).toContain('Total $0.15.');
    expect(html).toContain('tirion');
  });

  it('shows a hidden pair apart from the clash count with its tests and runs', () => {
    const failures = [
      'packages/to-json-schema/src/a.test.ts > suite first test',
      'packages/to-json-schema/src/a.test.ts > suite second test',
      'packages/to-json-schema/src/a.test.ts > suite third test',
      'packages/to-json-schema/src/a.test.ts > suite fourth test',
      'packages/to-json-schema/src/a.test.ts > suite fifth test',
      'packages/to-json-schema/src/a.test.ts > suite sixth test',
    ];
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', {
        config: { queue: 'open-circle/valibot', repo: 'rajkaria/valibot' },
      }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 4,
        read: 4,
        ready: [
          { number: 1648, title: 'Picklist keys', author: 'a' },
          { number: 1784, title: 'Empty picklist', author: 'b' },
          { number: 10, title: 'Ten', author: 'c' },
          { number: 11, title: 'Eleven', author: 'd' },
        ],
        notReady: [],
        clashes: [{ a: 10, b: 11, files: ['x.ts'] }],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'train.dropped', {
        id: '1784',
        why: {
          kind: 'hidden-pair',
          with: '1648',
          failures,
          runs: [
            { cars: ['1648'], light: 'green', url: 'https://github.com/rajkaria/valibot/actions/runs/1', failures: [] },
            { cars: ['1784'], light: 'green', url: 'https://github.com/rajkaria/valibot/actions/runs/2', failures: [] },
            {
              cars: ['1648', '1784'],
              light: 'red',
              url: 'https://github.com/rajkaria/valibot/actions/runs/3',
              failures,
            },
          ],
        },
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 12,
        pullUrl: 'https://github.com/rajkaria/valibot/pull/12',
        ids: ['1648'],
        cars: [{ id: '1648', numbers: [1648], title: 'Picklist keys' }],
      }),
    ];
    const facts = readFacts(entries, { queue: 'open-circle/valibot', repo: 'rajkaria/valibot' });
    expect(facts.hiddenPairs).toHaveLength(1);
    expect(facts.hiddenPairs[0]?.proven).toBe(true);
    expect(facts.leftOut.find((item) => item.id === '1784')?.reason).toBe(
      'fails 6 tests together with 1648',
    );
    const sentence = trueSentences(facts).find((item) => item.id === 'hidden');
    expect(sentence?.text).toBe('1648 and 1784 merge cleanly but fail 6 tests together.');
    expect(fallbackIds(offeredSentences(facts))[0]).toBe('hidden');
    expect(defaultWords(facts).text).toContain('1648 and 1784 merge cleanly but fail 6 tests together.');
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    const html = renderHtml(facts, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('## Clean in git, broken together');
    expect(html).toContain('<h2>Clean in git, broken together</h2>');
    const line = '1648 and 1784 merge without a conflict. Together they fail 6 tests that pass for each one alone.';
    expect(md).toContain(line);
    expect(html).toContain(line);
    expect(md).toContain('first test');
    expect(md).not.toContain('packages/to-json-schema/src/a.test.ts');
    expect(md).toContain('and 1 more');
    expect(md).toContain('https://github.com/rajkaria/valibot/actions/runs/1');
    expect(md).toContain('1784 was left out. 1648 is on the train.');
    expect(html).toContain('1784 was left out. 1648 is on the train.');
    expect(md).toContain('Fails 6 tests together with 1648.');
    expect(md).toContain('1 pair clashes.');
    expect(md).toContain('1 pair fails only when tested together.');
    expect(html).toContain('edge hidden');
    expect(html).toContain('Fails only when tested together');
    expect(html).toContain('href="https://github.com/rajkaria/valibot/actions/runs/1"');
    expect(html).not.toContain('https://github.com/open-circle/valibot/pull/1648');
  });

  it('says when a hidden pair was repaired later or refused', () => {
    const base = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 2,
        read: 2,
        ready: [
          { number: 1648, title: 'Picklist keys', author: 'a' },
          { number: 1784, title: 'Empty picklist', author: 'b' },
        ],
        notReady: [],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'train.dropped', {
        id: '1784',
        why: { kind: 'hidden-pair', with: '1648', failures: ['suite one'] },
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 12,
        pullUrl: 'https://github.com/owner/repo/pull/12',
        ids: ['1648', '1784'],
        cars: [{ id: '1648+1784', numbers: [1648, 1784], title: 'Picklist / Empty picklist' }],
      }),
    ];
    const repaired = [
      ...base,
      entry(5, '2024-01-01T22:04:00.000Z', 'repair.done', {
        id: '1648+1784',
        outcome: 'repaired',
        how: 'tirion',
        files: ['packages/to-json-schema/src/convertSchema.ts'],
        proof: { pull: 31, pullUrl: 'https://github.com/owner/repo/pull/31' },
        attempts: [],
      }),
    ];
    const md = renderMarkdown(readFacts(repaired, { queue: 'owner/repo', repo: 'owner/repo' }), {
      headline: 'Report',
      text: 'Text.',
    });
    expect(md).toContain(
      'Tirion repaired it in packages/to-json-schema/src/convertSchema.ts, and all checks and the quality gate pass: pull request 31. Both are on the train.',
    );
    const refused = [
      ...base,
      entry(5, '2024-01-01T22:04:00.000Z', 'repair.done', {
        id: '1648+1784',
        outcome: 'needs-person',
        how: 'tirion',
        reason: 'both repair attempts were refused',
        files: [],
        attempts: [],
      }),
    ];
    const refusedMd = renderMarkdown(readFacts(refused, { queue: 'owner/repo', repo: 'owner/repo' }), {
      headline: 'Report',
      text: 'Text.',
    });
    expect(refusedMd).toContain('The repair was refused.');
  });

  it('groups refused findings into one line for each attempt and keeps the last real reason', () => {
    const refusals = [
      { rule: 'markers', file: 'packages/to-json-schema/README.md', detail: 'a' },
      { rule: 'markers', file: 'packages/to-json-schema/README.md', detail: 'b' },
      { rule: 'nothing-changed', file: 'packages/to-json-schema/README.md', detail: 'c' },
    ];
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'repair.refused', {
        id: '1648+1741', attempt: 1, rule: 'checks-or-gate', file: '', detail: 'The quality gate failed.',
      }),
      ...refusals.map((item, index) =>
        entry(4 + index, '2024-01-01T22:03:00.000Z', 'repair.refused', {
          id: '1648+1741', attempt: 2, ...item,
        }),
      ),
      entry(8, '2024-01-01T22:04:00.000Z', 'repair.done', {
        id: '1648+1741',
        outcome: 'needs-person',
        reason: 'both repair attempts were refused',
        proof: { branch: 'first-train/pair-abc123def456' },
        attempts: [],
        files: [],
      }),
      entry(9, '2024-01-01T22:05:00.000Z', 'round.done', {
        outcome: 'not-ready',
        dropped: [],
        repaired: [],
        left: 0,
        needsPerson: [{ id: '1648+1741', kind: 'lists', reason: 'both repair attempts were refused' }],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.refused).toHaveLength(2);
    expect(facts.refused[1]?.rule).toBe('markers');
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    const wrong = 'Repair of 1648 and 1741, attempt 2, was refused: it left conflict markers in packages/to-json-schema/README.md.';
    expect(md.split(wrong).length - 1).toBe(1);
    expect(md).not.toContain('it changed nothing');
    expect(facts.decisions[0]?.reason).toBe(
      'Both repairs were refused. It left conflict markers in packages/to-json-schema/README.md.',
    );
    expect(md).toContain('Both repairs were refused. It left conflict markers in packages/to-json-schema/README.md.');
  });

  it('does not link to queue pull requests on a fork but keeps fork links', () => {
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', {
        config: { queue: 'open-circle/valibot', repo: 'rajkaria/valibot' },
      }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 1,
        read: 1,
        ready: [{ number: 1648, title: 'Picklist keys', author: 'a' }],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'repair.done', {
        id: '1648+1741',
        outcome: 'repaired',
        how: 'tirion',
        files: ['a.ts'],
        car: { id: '1648+1741', numbers: [1648, 1741], title: 'Repair' },
        proof: { pull: 30, pullUrl: 'https://github.com/rajkaria/valibot/pull/30', branch: 'first-train/pair-abc123def456' },
        attempts: [{ attempt: 1, outcome: 'accepted' }],
        usd: 0.1,
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 12,
        pullUrl: 'https://github.com/rajkaria/valibot/pull/12',
        ids: ['1648'],
        cars: [{ id: '1648', numbers: [1648], title: 'Picklist keys' }],
      }),
    ];
    const forkFacts = readFacts(entries, { queue: 'open-circle/valibot', repo: 'rajkaria/valibot' });
    const forkHtml = renderHtml(forkFacts, { headline: 'Report', text: 'Text.' });
    const forkMd = renderMarkdown(forkFacts, { headline: 'Report', text: 'Text.' });
    expect(forkHtml).not.toContain('https://github.com/open-circle/valibot/pull/1648');
    expect(forkHtml).not.toContain('https://github.com/open-circle/valibot/pull/1741');
    expect(forkHtml).toContain('https://github.com/rajkaria/valibot/pull/30');
    expect(forkHtml).toContain('https://github.com/rajkaria/valibot/pull/12');
    expect(forkMd).not.toContain('https://github.com/open-circle/valibot/pull/');
    const sameFacts = readFacts(entries, { queue: 'rajkaria/valibot', repo: 'rajkaria/valibot' });
    const sameHtml = renderHtml(sameFacts, { headline: 'Report', text: 'Text.' });
    expect(sameHtml).toContain('href="https://github.com/rajkaria/valibot/pull/1648"');
    expect(sameHtml).toContain('href="https://github.com/rajkaria/valibot/pull/1741"');
  });

  it('counts a restart pause as a gap and reports stops and silent agents', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:10:00.000Z', 'night.stopped', { reason: 'signal' }),
      entry(4, '2024-01-01T22:20:00.000Z', 'night.start', { restart: true, config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(5, '2024-01-01T22:20:05.000Z', 'agent.refused', { role: 'dispatcher', reason: 'The agent did not answer in 90 seconds.' }),
      entry(6, '2024-01-01T23:00:00.000Z', 'night.stopped', { reason: 'signal' }),
      entry(7, '2024-01-01T23:00:03.000Z', 'night.start', { restart: true, config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(8, '2024-01-02T00:20:00.000Z', 'night.done', { rounds: 1 }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.gaps).toHaveLength(1);
    expect(facts.gaps[0]?.seconds).toBe(600);
    expect(facts.gapSeconds).toBe(600);
    expect(facts.stops).toHaveLength(1);
    expect(facts.hoursRunning).toBe(2.17);
    expect(facts.noAnswer).toEqual([{ role: 'dispatcher', count: 1 }]);
    const words = { headline: 'Report', text: 'Text.' };
    const md = renderMarkdown(facts, words);
    expect(md).toContain('The run was stopped for 10 minutes, then it was started again.');
    expect(md).toContain('The Dispatcher did not answer once. Code decided instead.');
    expect(md).toContain('1 gap, 600 seconds');
  });

  it('does not count a pause twice when a clock gap covers it', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'night.gap', {
        from: '2024-01-01T22:01:00.000Z',
        to: '2024-01-01T22:20:00.000Z',
        seconds: 1140,
      }),
      entry(3, '2024-01-01T22:10:00.000Z', 'night.stopped', { reason: 'signal' }),
      entry(4, '2024-01-01T22:20:00.000Z', 'night.start', { restart: true, config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(5, '2024-01-02T06:00:00.000Z', 'night.done', { rounds: 1 }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.gapSeconds).toBe(1140);
  });

  it('treats a proven hidden pair with failed tests on both sides as both-needed', () => {
    const failures = ['test/a.test.ts > fails alone'];
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 2,
        read: 2,
        ready: [{ number: 1, title: 'One' }, { number: 2, title: 'Two' }],
        notReady: [],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'train.dropped', {
        id: '2',
        why: {
          kind: 'hidden-pair',
          with: '1',
          failures,
          runs: [
            { cars: ['1'], light: 'green', url: 'u1', failures: [] },
            { cars: ['2'], light: 'green', url: 'u2', failures: [] },
            { cars: ['1', '2'], light: 'red', url: 'u3', failures },
          ],
        },
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'round.done', {
        outcome: 'not-ready',
        dropped: [],
        repaired: [],
        left: 0,
        needsPerson: [
          {
            id: '1+2',
            kind: 'same-fix',
            reason: 'Both make the same fix.',
            crossSentence: '1 fails 5 tests of 2. 2 fails 5 tests of 1.',
          },
        ],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const decision = facts.decisions[0];
    expect(decision?.kind).toBe('both-needed');
    expect(decision?.reason).toBe(
      'They merge without a conflict, each passes alone, and each fails tests of the other. They are not the same change.',
    );
    expect(decision?.action).toBe('Keep both and fix the tests that fail together, or pick one.');
    expect(decision?.cross?.codeATestsB).toBe('fails 5');
    expect(decision?.cross?.codeBTestsA).toBe('fails 5');
    const sentences = trueSentences(facts);
    expect(sentences.find((item) => item.id === 'same-fix')).toBeUndefined();
    expect(sentences.find((item) => item.id === 'decide')?.text).toBe('1 pair needs your decision.');
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('They are not the same change.');
    expect(md).toContain('Keep both and fix the tests that fail together, or pick one.');
    expect(md).toContain('| code of 1 | passes | fails 5 |');
  });

  it('names the hidden pair that keeps a repaired pair off the train', () => {
    const failures = ['test/a.test.ts > one', 'test/a.test.ts > two'];
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 3,
        read: 3,
        pulls: [{ number: 1 }, { number: 2 }, { number: 3 }],
        heads: { 1: 'a', 2: 'b', 3: 'c' },
        baseSha: 'base',
        ready: [{ number: 1, title: 'One' }, { number: 2, title: 'Two' }, { number: 3, title: 'Three' }],
        notReady: [],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'repair.done', {
        id: '2+3',
        outcome: 'repaired',
        how: 'tirion',
        files: [],
        attempts: [],
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'train.dropped', {
        id: '2',
        why: { kind: 'hidden-pair', with: '1', failures },
      }),
      entry(5, '2024-01-01T22:04:00.000Z', 'train.dropped', {
        id: '2+3',
        why: { kind: 'hidden-pair', with: '1', failures },
      }),
      entry(6, '2024-01-01T22:05:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 7,
        ids: ['1'],
        cars: [{ id: '1', numbers: [1], title: 'One' }],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.leftOut.find((item) => item.id === '3')?.reason).toBe(
      'Repaired with 2, but the repaired pair fails 2 tests together with 1, which is on the train',
    );
    expect(facts.leftOut.find((item) => item.id === '2')?.reason).toBe('fails 2 tests together with 1');
  });

  it('says a ready pull request fails a test by itself when its drop is current', () => {
    const build = (head: string): Entry[] => [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 2,
        read: 2,
        pulls: [{ number: 5 }, { number: 6 }],
        baseSha: 'base',
        heads: { 5: 'old-head', 6: 'six' },
        ready: [{ number: 5, title: 'Five' }, { number: 6, title: 'Six' }],
        notReady: [],
        clashes: [{ a: 5, b: 6, files: ['x.ts'] }],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'train.dropped', {
        id: '5',
        why: { kind: 'stale', failures: ['test/a.test.ts > fails alone'] },
      }),
      entry(4, '2024-01-01T22:03:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 7,
        ids: ['6'],
        cars: [{ id: '6', numbers: [6], title: 'Six' }],
      }),
      entry(5, '2024-01-01T22:04:00.000Z', 'round.looked', {
        open: 2,
        read: 2,
        pulls: [{ number: 5 }, { number: 6 }],
        baseSha: 'base',
        heads: { 5: head, 6: 'six' },
        ready: [{ number: 5, title: 'Five' }, { number: 6, title: 'Six' }],
        notReady: [],
        clashes: [{ a: 5, b: 6, files: ['x.ts'] }],
      }),
    ];
    const current = readFacts(build('old-head'), { queue: 'owner/repo', repo: 'owner/repo' });
    expect(current.leftOut.find((item) => item.id === '5')?.reason).toBe('It fails 1 test by itself');
    const md = renderMarkdown(current, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('<details open><summary>Fails on its own: 1</summary>');
    const moved = readFacts(build('new-head'), { queue: 'owner/repo', repo: 'owner/repo' });
    expect(moved.leftOut.find((item) => item.id === '5')?.reason).toBe('It clashes with 6 on the train');
  });

  it('names at most two corrections and counts the rest', () => {
    const leftOut = ['1520', '1521', '1522', '1523', '1524', '1525', '1526'].map((id) => ({
      kind: 'car',
      id,
      why: 'unknown-car',
    }));
    const entries: Entry[] = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', { open: 0, read: 0, ready: [], clashes: [] }),
      entry(3, '2024-01-01T22:02:00.000Z', 'agent.corrected', { role: 'dispatcher', leftOut }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    const md = renderMarkdown(facts, { headline: 'Report', text: 'Text.' });
    expect(md).toContain('The Dispatcher named 1520, which is not a car in this round, so code left it out.');
    expect(md).toContain('The Dispatcher named 1521, which is not a car in this round, so code left it out.');
    expect(md).toContain('Code made 5 more corrections.');
    expect(md).not.toContain('named 1522');
  });
});

describe('true morning on the real ledger', () => {
  function gateIds(facts: ReturnType<typeof readFacts>): string[] {
    return facts.leftOut
      .filter((item) => /quality gate|It was left out/i.test(item.reason))
      .map((item) => item.id)
      .sort((a, b) => Number(a) - Number(b));
  }

  it('blames only the pull request the gate dropped', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 3,
        read: 3,
        ready: [{ number: 1, title: 'One' }, { number: 2, title: 'Two' }, { number: 3, title: 'Three' }],
        pulls: [{ number: 1 }, { number: 2 }, { number: 3 }],
        heads: { 1: 'a', 2: 'b', 3: 'c' },
        notReady: [],
        clashes: [],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'not-ready',
        dropped: [
          { id: '1+2', why: { kind: 'gate', reason: 'The quality gate failed: 10% copies.' } },
          { id: '3', why: { kind: 'gate', reason: 'The quality gate failed: 5% copies.' } },
        ],
        repaired: [],
        needsPerson: [],
        left: 0,
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(gateIds(facts)).toEqual(['3']);
    expect(trueSentences(facts).find((sentence) => sentence.id === 'gate')?.text).toBe(
      'SonarQube kept 3 out: 5% copies.',
    );
    expect(renderMarkdown(facts, { headline: 'Report', text: 'Text.' })).toContain(
      '<details open><summary>Quality gate: 1</summary>',
    );
  });

  it('leaves out each ready pull request once and never one on the train', () => {
    const entries = [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 3,
        read: 3,
        ready: [{ number: 1 }, { number: 2 }, { number: 3 }],
        pulls: [{ number: 1 }, { number: 2 }, { number: 3 }],
        heads: { 1: 'a', 2: 'b', 3: 'c' },
        notReady: [{ number: 2, reason: 'draft' }],
        clashes: [{ a: 2, b: 1, files: ['x.ts'] }],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 7,
        ids: ['1'],
        cars: [{ id: '1', numbers: [1], title: 'One' }],
      }),
    ];
    const facts = readFacts(entries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(facts.leftOut.map((item) => item.id)).toEqual(['2', '3']);
    expect(facts.leftOut.find((item) => item.id === '2')?.reason).toBe('It clashes with 1 on the train');
    expect(facts.leftOut.find((item) => item.id === '3')?.reason).toBe('It did not fit on this train');
  });

  it('keeps a decision when the ledger does not know who is ready at the end', () => {
    const look = (known: boolean): Record<string, unknown> => ({
      open: 2,
      read: 2,
      ready: [{ number: 1 }],
      ...(known ? { pulls: [{ number: 1 }], heads: { 1: 'a' } } : {}),
      notReady: [],
      clashes: [],
    });
    const done = (seq: number) =>
      entry(seq, '2024-01-01T22:02:00.000Z', 'round.done', {
        outcome: 'not-ready',
        needsPerson: [{ id: '1+2', kind: 'same-fix', reason: 'Both make the same fix.' }],
        dropped: [],
        repaired: [],
        left: 0,
      });
    const older = readFacts(
      [
        entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
        entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', look(false)),
        done(3),
      ],
      { queue: 'owner/repo', repo: 'owner/repo' },
    );
    expect(older.decisions).toHaveLength(1);
    expect(older.noLongerNeeded).toHaveLength(0);
    const current = readFacts(
      [
        entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
        entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', look(true)),
        done(3),
      ],
      { queue: 'owner/repo', repo: 'owner/repo' },
    );
    expect(current.decisions).toHaveLength(0);
    expect(current.noLongerNeeded).toHaveLength(1);
  });

  it('tells the true story for the fastify ledger', async () => {
    const text = await readFile(new URL('../runs/2026-12-23-fastify-2/ledger.jsonl', import.meta.url), 'utf8');
    const entries = text.trim().split('\n').map((line) => JSON.parse(line) as Entry);
    const facts = readFacts(entries, { queue: 'fastify/fastify', repo: 'rajkaria/fastify' });
    expect(facts.gaps).toHaveLength(1);
    expect(facts.gapSeconds).toBe(3176);
    expect(facts.hoursRunning).toBe(1.83);
    expect(facts.stops).toHaveLength(1);
    expect(facts.noAnswer).toEqual([{ role: 'dispatcher', count: 2 }]);
    const md = renderMarkdown(facts, defaultWords(facts));
    expect(md).toContain('The run was stopped for 53 minutes, then it was started again.');
    expect(md).toContain(
      '1 gap, 3176 seconds in all. The run was not running then, and the hours running leave it out.',
    );
    expect(md).toContain('The Dispatcher did not answer 2 times. Code decided instead.');
    expect(md).not.toContain('Nothing went wrong this run.');
    const both = facts.decisions.find((item) => item.id === '7275+7389');
    expect(both?.kind).toBe('both-needed');
    expect(both?.reason).toBe(
      'They merge without a conflict, each passes alone, and each fails tests of the other. They are not the same change.',
    );
    expect(both?.action).toBe('Keep both and fix the tests that fail together, or pick one.');
    expect(both?.cross?.codeATestsB).toBe('fails 5');
    expect(both?.cross?.codeBTestsA).toBe('fails 5');
    const same = trueSentences(facts).find((item) => item.id === 'same-fix')?.text ?? '';
    expect(same).not.toContain('7275');
    expect(same).not.toContain('7389');
    expect(facts.leftOut.find((item) => item.id === '7450')?.reason).toBe(
      'Repaired with 7389, but the repaired pair fails 8 tests together with 7275, which is on the train',
    );
    expect(facts.leftOut.find((item) => item.id === '7389')?.reason).toBe('fails 8 tests together with 7275');
    expect(facts.leftOut.find((item) => item.id === '7219')?.reason).toBe('It fails 1 test by itself');
    const lastLook = entries.filter((item) => item.kind === 'round.looked').at(-1)!;
    const ready = new Set((lastLook.pulls as { number: number }[]).map((item) => item.number));
    const trainDone = [...entries].reverse().find((item) => item.kind === 'train.done')!;
    const onTrain = new Set<number>();
    for (const id of trainDone.ids as string[]) for (const part of id.split('+')) onTrain.add(Number(part));
    const leftOutReady = facts.leftOut.filter((item) => ready.has(Number(item.id)));
    const onTrainReady = [...ready].filter((number) => onTrain.has(number));
    expect([...ready].filter((n) => onTrain.has(n)).length).toBe(41);
    expect(leftOutReady).toHaveLength(41);
    expect(onTrainReady.length + leftOutReady.length).toBe(ready.size);
    expect(new Set(facts.leftOut.map((item) => item.id)).size).toBe(facts.leftOut.length);
  });

  it('tells the true story for the valibot ledger', async () => {
    const text = await readFile(new URL('../runs/2026-12-23-valibot/ledger.jsonl', import.meta.url), 'utf8');
    const entries = text.trim().split('\n').map((line) => JSON.parse(line) as Entry);
    const facts = readFacts(entries, { queue: 'open-circle/valibot', repo: 'rajkaria/valibot' });
    expect(gateIds(facts)).toEqual(['1520', '1714', '1799', '1819', '1829', '1864']);
    expect(trueSentences(facts).find((sentence) => sentence.id === 'gate')?.text).toBe(
      'SonarQube kept 6 pull requests out: 1520, 1714, 1799, 1819, 1829 and 1864.',
    );
    const md = renderMarkdown(facts, defaultWords(facts));
    expect(md).toContain('<details open><summary>Quality gate: 6</summary>');

    const lastLook = entries.filter((item) => item.kind === 'round.looked').at(-1)!;
    const ready = new Set((lastLook.pulls as { number: number }[]).map((item) => item.number));
    const trainDone = [...entries].reverse().find((item) => item.kind === 'train.done')!;
    const onTrain = new Set<number>();
    for (const id of trainDone.ids as string[]) {
      for (const part of id.split('+')) onTrain.add(Number(part));
    }
    const leftOutIds = facts.leftOut.map((item) => item.id);
    expect(leftOutIds).toHaveLength(57);
    expect(new Set(leftOutIds).size).toBe(leftOutIds.length);
    expect(facts.leftOut.filter((item) => onTrain.has(Number(item.id)))).toHaveLength(0);
    const leftOutReady = facts.leftOut.filter((item) => ready.has(Number(item.id)));
    const onTrainReady = [...ready].filter((number) => onTrain.has(number)).length;
    expect(leftOutReady).toHaveLength(18);
    expect(onTrainReady).toBe(43);
    expect(onTrainReady + leftOutReady.length).toBe(ready.size);
    expect(facts.leftOut.find((item) => item.id === '1648')?.reason).toBe(
      'Repaired with 1784, but the repaired pair clashes with 1800 and 1848, which are on the train',
    );

    expect(decisionCards(facts).some((card) => card.a === '1651' || card.b === '1651')).toBe(false);
    expect(facts.noLongerNeeded).toHaveLength(1);
    const notes = md.split('\n').filter((line) => line.includes('No longer needed'));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('No longer needed: 1651 and 1849, because 1651 is not ready any more:');

    expect(trueSentences(facts).find((sentence) => sentence.id === 'hidden')?.text).toBe(
      '3 pairs merge cleanly but fail tests together: 1648 with 1784, 1648+1784 with 1860, and 1846 with 1872.',
    );
    const oneTest = facts.hiddenPairs.find((pair) => pair.b === '1860')!;
    expect(hiddenPairSentence(oneTest)).toBe(
      '1648+1784 and 1860 merge without a conflict. Together they fail 1 test that passes for each one alone.',
    );
    expect(md).toContain('Together they fail 1 test that passes for each one alone.');
    expect(facts.pullsClosed).toBe(19);
    expect(md).toContain('30 opened, 19 closed');
    expect(facts.noAnswer).toEqual([{ role: 'dispatcher', count: 3 }]);
    expect(md).toContain('The Dispatcher did not answer 3 times. Code decided instead.');
    expect(facts.leftOut.find((item) => item.id === '1741')?.reason).toBe('It fails the types check by itself');
    expect(md).toContain('It fails the types check by itself');
  });

  it('says a clock gap was sleep and a stop gap was not running', () => {
    const base = (seq: number, at: string): Entry =>
      entry(seq, at, 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } });
    const sleepEntries = [
      base(1, '2024-01-01T22:00:00.000Z'),
      entry(2, '2024-01-01T22:01:00.000Z', 'night.gap', {
        from: '2024-01-01T22:01:00.000Z',
        to: '2024-01-01T22:11:00.000Z',
        seconds: 600,
      }),
      entry(3, '2024-01-02T06:00:00.000Z', 'night.done', { rounds: 1 }),
    ];
    const sleepFacts = readFacts(sleepEntries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(sleepFacts.gaps[0]?.cause).toBe('sleep');
    const sleepMd = renderMarkdown(sleepFacts, { headline: 'Report', text: 'Text.' });
    expect(sleepMd).toContain(
      '1 gap, 600 seconds in all. The computer slept through them, and the hours running leave them out.',
    );

    const stopEntries = [
      base(1, '2024-01-01T22:00:00.000Z'),
      entry(2, '2024-01-01T22:10:00.000Z', 'night.stopped', { reason: 'signal' }),
      entry(3, '2024-01-01T22:20:00.000Z', 'night.start', {
        restart: true,
        config: { queue: 'owner/repo', repo: 'owner/repo' },
      }),
      entry(4, '2024-01-01T23:00:00.000Z', 'night.done', { rounds: 1 }),
    ];
    const stopFacts = readFacts(stopEntries, { queue: 'owner/repo', repo: 'owner/repo' });
    expect(stopFacts.gaps[0]?.cause).toBe('stopped');
    const stopMd = renderMarkdown(stopFacts, { headline: 'Report', text: 'Text.' });
    expect(stopMd).toContain(
      '1 gap, 600 seconds in all. The run was not running then, and the hours running leave it out.',
    );

    const bothEntries = [
      base(1, '2024-01-01T22:00:00.000Z'),
      entry(2, '2024-01-01T22:01:00.000Z', 'night.gap', {
        from: '2024-01-01T22:01:00.000Z',
        to: '2024-01-01T22:11:00.000Z',
        seconds: 600,
      }),
      entry(3, '2024-01-01T22:20:00.000Z', 'night.stopped', { reason: 'signal' }),
      entry(4, '2024-01-01T22:30:00.000Z', 'night.start', {
        restart: true,
        config: { queue: 'owner/repo', repo: 'owner/repo' },
      }),
      entry(5, '2024-01-01T23:00:00.000Z', 'night.done', { rounds: 1 }),
    ];
    const bothFacts = readFacts(bothEntries, { queue: 'owner/repo', repo: 'owner/repo' });
    const bothMd = renderMarkdown(bothFacts, { headline: 'Report', text: 'Text.' });
    expect(bothMd).toContain(
      'Some are times the computer slept, some are times the run was not running. The hours running leave them out.',
    );
  });

  it('names check failures by check and test failures by count', () => {
    const build = (failures: string[]): Entry[] => [
      entry(1, '2024-01-01T22:00:00.000Z', 'night.start', { config: { queue: 'owner/repo', repo: 'owner/repo' } }),
      entry(2, '2024-01-01T22:01:00.000Z', 'round.looked', {
        open: 2,
        read: 2,
        pulls: [{ number: 5 }, { number: 6 }],
        baseSha: 'base',
        heads: { 5: 'five', 6: 'six' },
        ready: [{ number: 5, title: 'Five' }, { number: 6, title: 'Six' }],
        notReady: [],
        clashes: [{ a: 5, b: 6, files: ['x.ts'] }],
      }),
      entry(3, '2024-01-01T22:02:00.000Z', 'train.dropped', { id: '5', why: { kind: 'stale', failures } }),
      entry(4, '2024-01-01T22:03:00.000Z', 'train.done', {
        outcome: 'ready',
        branch: 'first-train/abc123def456',
        sha: 'trainsha',
        pull: 7,
        ids: ['6'],
        cars: [{ id: '6', numbers: [6], title: 'Six' }],
      }),
    ];
    const reason = (failures: string[]): string | undefined =>
      readFacts(build(failures), { queue: 'owner/repo', repo: 'owner/repo' }).leftOut.find((item) => item.id === '5')
        ?.reason;
    expect(reason(['test/a.test.ts > fails alone'])).toBe('It fails 1 test by itself');
    expect(reason(['types'])).toBe('It fails the types check by itself');
    expect(reason(['lint', 'types'])).toBe('It fails the lint and types checks by itself');
    expect(reason(['test/a.test.ts > fails alone', 'types'])).toBe('It fails 1 test and the types check by itself');
  });
});
