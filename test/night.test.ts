import { describe, expect, it } from 'vitest';
import { night } from '../src/crew/night.js';
import { commitOnBranch, tempSetup } from './helpers/repo.js';
import { pull } from './helpers/pulls.js';
import { makeNightHarness } from './night-support.js';

const { repo, tempDir, track } = tempSetup();

interface Clock {
  now(): Date;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
  advance(ms: number): void;
}

function fakeClock(start: Date): Clock {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    sleep: async (ms) => {
      current += ms;
    },
    advance: (ms) => {
      current += ms;
    },
  };
}

async function freshHarness(options: Parameters<typeof makeNightHarness>[2] = {}) {
  const t = await repo();
  const root = await tempDir('first-train-night-');
  return makeNightHarness(t, root, { scenario: 'code', ...options });
}

function kinds(h: Awaited<ReturnType<typeof freshHarness>>): string[] {
  return h.ctx.ledger.entries().map((entry) => entry.kind);
}

describe('night', () => {
  it('stops on time and waits for the rescan time when nothing is left', async () => {
    const h = await freshHarness();
    track(async () => h.close());
    const start = new Date('2026-01-01T22:00:00Z');
    const clock = fakeClock(start);

    const result = await night(h.ctx, {
      until: new Date(start.getTime() + 30 * 60_000),
      rescanMinutes: 10,
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(result.stopped).toBe('time');
    expect(result.rounds).toBeGreaterThanOrEqual(1);
    const entries = h.ctx.ledger.entries();
    expect(entries.some((entry) => entry.kind === 'night.start')).toBe(true);
    expect(entries.some((entry) => entry.kind === 'night.waiting')).toBe(true);
    expect(entries[entries.length - 1]?.kind).toBe('night.done');
    expect(entries.some((entry) => entry.kind === 'round.same')).toBe(true);
  }, 60_000);

  it('stops agents and repairs on the budget while trains and rescans go on', async () => {
    const h = await freshHarness({ config: { budgetUsd: { night: 0.5, repair: 1 } } });
    track(async () => h.close());
    h.ctx.ledger.write('agent.asked', { role: 'earlier', model: 'm', usd: 0.6, tokensIn: 0, tokensOut: 0 });
    const start = new Date('2026-01-01T22:00:00Z');
    const clock = fakeClock(start);

    const result = await night(h.ctx, {
      until: new Date(start.getTime() + 30 * 60_000),
      rescanMinutes: 10,
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(result.stopped).toBe('time');
    expect(h.runCalls).toHaveLength(0);
    expect(h.mendCalls).toHaveLength(0);
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'night.budget')).toBe(true);
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'train.done')).toBe(true);
  }, 60_000);

  it('stops on a signal and writes night.stopped', async () => {
    const h = await freshHarness();
    track(async () => h.close());
    const start = new Date('2026-01-01T22:00:00Z');
    const controller = new AbortController();
    let sleepStarted = (): void => {};
    const started = new Promise<void>((resolve) => {
      sleepStarted = resolve;
    });
    const pending = night(h.ctx, {
      until: new Date(start.getTime() + 2 * 3_600_000),
      rescanMinutes: 20,
      signal: controller.signal,
      now: () => start,
      sleep: () => {
        sleepStarted();
        return new Promise<void>(() => {});
      },
    });
    await started;
    const began = Date.now();
    controller.abort();
    const result = await pending;
    expect(Date.now() - began).toBeLessThan(10_000);
    expect(result.stopped).toBe('signal');
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'night.stopped')).toBe(true);
  }, 60_000);

  it('keeps going after a crashing round and records the failure', async () => {
    const h = await freshHarness();
    track(async () => h.close());
    h.fake.failNext('openPullRequests', new Error('GitHub broke'), 'before');
    const start = new Date('2026-01-01T22:00:00Z');
    const clock = fakeClock(start);

    const result = await night(h.ctx, {
      until: new Date(start.getTime() + 2 * 3_600_000),
      rescanMinutes: 20,
      stopWhenDone: true,
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(result.stopped).toBe('done');
    expect(result.rounds).toBe(2);
    const failed = h.ctx.ledger.entries().find((entry) => entry.kind === 'round.failed');
    expect(String(failed?.message)).toContain('GitHub broke');
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'train.done' && entry.outcome === 'ready')).toBe(true);
  }, 60_000);

  it('makes no model call when the same queue comes back', async () => {
    const h = await freshHarness();
    track(async () => h.close());
    const start = new Date('2026-01-01T22:00:00Z');
    const clock = fakeClock(start);

    const result = await night(h.ctx, {
      until: new Date(start.getTime() + 30 * 60_000),
      rescanMinutes: 10,
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(result.stopped).toBe('time');
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'round.same')).toBe(true);
    expect(h.runCalls).toHaveLength(2);
    expect(kinds(h).filter((kind) => kind === 'round.looked').length).toBeGreaterThanOrEqual(2);
  }, 60_000);

  it('waits when a round changes nothing and gives up after three interruptions', async () => {
    const h = await freshHarness({
      mend: async () => ({
        outcome: 'failed',
        retryable: true,
        answer: 'the network was down',
        usd: 0,
        seconds: 0,
        model: 'stub',
        exit: 1,
        tools: { calls: 0, successes: 0, errors: 0, denials: 0 },
      }),
    });
    track(async () => h.close());
    const start = new Date('2026-01-01T22:00:00Z');
    const clock = fakeClock(start);

    const result = await night(h.ctx, {
      until: new Date(start.getTime() + 45 * 60_000),
      rescanMinutes: 10,
      now: clock.now,
      sleep: clock.sleep,
    });

    expect(result.stopped).toBe('time');
    expect(result.rounds).toBeLessThanOrEqual(5);
    const entries = h.ctx.ledger.entries();
    expect(
      entries.some((entry) => entry.kind === 'night.waiting' && entry.reason === 'The last round changed nothing'),
    ).toBe(true);
    expect(entries.filter((entry) => entry.kind === 'repair.interrupted')).toHaveLength(3);
    expect(entries.find((entry) => entry.kind === 'repair.gave-up')).toMatchObject({ id: '1+2', attempts: 3 });
    const done = entries.filter((entry) => entry.kind === 'night.done').at(-1);
    expect(done?.left).toBe(0);
  }, 60_000);

  it('adds up spend across a restart', async () => {
    const h = await freshHarness();
    track(async () => h.close());
    const start = new Date('2026-01-01T22:00:00Z');
    const clock = fakeClock(start);

    const first = await night(h.ctx, {
      until: new Date(start.getTime() + 2 * 3_600_000),
      rescanMinutes: 20,
      stopWhenDone: true,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(first.stopped).toBe('done');
    const callsAfterFirst = h.runCalls.length;
    expect(callsAfterFirst).toBeGreaterThan(0);
    const spent = h.ctx.ledger.entries()
      .filter((entry) => entry.kind === 'agent.asked' || entry.kind === 'repair.done')
      .reduce((sum, entry) => sum + (typeof entry.usd === 'number' ? entry.usd : 0), 0);
    expect(spent).toBeGreaterThan(0);

    const base = await h.source.sha('main');
    const seven = await commitOnBranch(h.source, base, 'seven', { 'src/c.ts': 'export const c = 1;\n' }, null, 'seven');
    await h.source.repo.git(['update-ref', 'refs/pull/7/head', seven]);
    h.fake.state.pulls.push(pull(7, { title: 'Change C', headSha: seven, createdAt: '2024-01-07T00:00:00Z' }));
    h.restart();
    h.ctx.config.budgetUsd.night = 0.000001;

    const second = await night(h.ctx, {
      until: new Date(start.getTime() + 4 * 3_600_000),
      rescanMinutes: 20,
      stopWhenDone: true,
      now: clock.now,
      sleep: clock.sleep,
    });
    expect(second.stopped).toBe('done');
    expect(h.runCalls).toHaveLength(callsAfterFirst);
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'night.budget')).toBe(true);
    const starts = h.ctx.ledger.entries().filter((entry) => entry.kind === 'night.start');
    expect(starts[starts.length - 1]?.restarts).toBe(1);
    const done = h.ctx.ledger.entries().filter((entry) => entry.kind === 'night.done').at(-1);
    expect(Number(done?.usd)).toBeGreaterThanOrEqual(spent);
  }, 60_000);
});
