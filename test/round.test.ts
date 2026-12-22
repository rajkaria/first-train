import { describe, expect, it } from 'vitest';
import { gateKey, openMemory } from '../src/crew/memory.js';
import { runRound } from '../src/crew/round.js';
import type { Ledger } from '../src/ledger/ledger.js';
import { makeNightHarness } from './night-support.js';
import { tempSetup } from './helpers/repo.js';

const { repo, tempDir, track } = tempSetup();

class Killed extends Error {
  constructor() {
    super('killed by the test');
    this.name = 'Killed';
  }
}

function killAtIntent(ledger: Ledger, cut: number): { ledger: Ledger; fired: () => boolean; restore: () => void } {
  let count = 0;
  let fired = false;
  const wrapped: Ledger = {
    run: ledger.run,
    file: ledger.file,
    write(kind, facts) {
      const entry = ledger.write(kind, facts);
      if (kind === 'effect.intent') {
        count += 1;
        if (count === cut) {
          fired = true;
          throw new Killed();
        }
      }
      return entry;
    },
    entries: () => ledger.entries(),
    close: () => ledger.close(),
  };
  return { ledger: wrapped, fired: () => fired, restore: () => undefined };
}

async function freshHarness(root: string, scenario: 'full' | 'code' = 'full'): Promise<Awaited<ReturnType<typeof makeNightHarness>>> {
  const t = await repo();
  return makeNightHarness(t, root, { scenario });
}

async function freshRootHarness(): Promise<Awaited<ReturnType<typeof makeNightHarness>>> {
  const dir = await tempDir('first-train-round-');
  const t = await repo();
  return makeNightHarness(t, dir, { scenario: 'code' });
}

function unique(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

describe('round workflow', () => {
  it('boards two single cars and the two repaired pairs on one train', async () => {
    const root = await tempDir('first-train-round-');
    const h = await freshHarness(root);
    track(async () => h.close());

    const result = await runRound(h.ctx, {});

    expect(result.outcome).toBe('ready');
    expect(result.ids).toEqual(expect.arrayContaining(['1', '2', '3', '4', '5+6']));
    expect(result.ids).toHaveLength(5);
    expect(result.repaired).toEqual(['5+6']);
    expect(result.left).toBe(0);
    expect(result.branch).toMatch(/^first-train\/[0-9a-f]{12}$/);
    expect(result.pull).toBeGreaterThan(0);
    expect(h.fake.state.owned).toHaveLength(2);
    expect(h.ctx.ledger.entries().filter((entry) => entry.kind === 'train.joined')).toHaveLength(1);
    expect(h.ctx.ledger.entries().find((entry) => entry.kind === 'train.joined')).toMatchObject({
      car: '4',
      files: ['CHANGELOG.md'],
    });
    const looked = h.ctx.ledger.entries().find((entry) => entry.kind === 'round.looked');
    expect(looked?.numbers).toMatchObject({ open: 6, read: 6, ready: 6, clashes: 2 });
    const done = h.ctx.ledger.entries().find((entry) => entry.kind === 'round.done');
    expect(done).toMatchObject({ outcome: 'ready', left: 0 });
    expect(Array.isArray(done?.repaired)).toBe(true);
  });

  it('leaves out a car with a gate verdict and does not repair its pairs', async () => {
    const root = await tempDir('first-train-round-');
    const h = await freshHarness(root, 'code');
    track(async () => h.close());
    const pullOne = h.fake.state.pulls.find((pull) => pull.number === 1)!;
    const memory = openMemory(h.memoryFile);
    memory.put({
      key: gateKey(pullOne.headSha),
      run: 'run-1',
      kind: 'gate',
      outcome: 'dropped',
      facts: {
        carSha: pullOne.headSha,
        issues: ['src/one.ts MAJOR: duplicated'],
        reason: 'The quality gate failed: 49.5% of the new lines are copies, the limit is 3%.',
      },
    });

    const result = await runRound(h.ctx, {});

    expect(result.outcome).toBe('ready');
    expect(result.ids).toEqual(['2']);
    expect(result.repaired).toEqual([]);
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'repair.done' && entry.id === '1+2')).toBe(false);
    const dropped = result.dropped.find((item) => {
      const record = item as { car?: { id?: string } };
      return record.car?.id === '1';
    }) as { why?: { kind?: string; reason?: string } } | undefined;
    expect(dropped?.why?.kind).toBe('gate');
    expect(dropped?.why?.reason).toContain('49.5% of the new lines are copies, the limit is 3%');
  });

  it('does nothing twice when the same round runs again', async () => {
    const root = await tempDir('first-train-round-');
    const h = await freshHarness(root, 'code');
    track(async () => h.close());

    const first = await runRound(h.ctx, {});
    const calls = h.runCalls.length;
    const pushes = h.pushes.length;
    const pulls = h.pullCount();
    const second = await runRound(h.ctx, {});

    expect(first.outcome).toBe('ready');
    expect(second.same).toBe(true);
    expect(second.outcome).toBe('same');
    expect(second.left).toBe(0);
    expect(h.runCalls).toHaveLength(calls);
    expect(h.pushes).toHaveLength(pushes);
    expect(h.pullCount()).toBe(pulls);
    expect(h.ctx.ledger.entries().some((entry) => entry.kind === 'round.same')).toBe(true);
  });

  it('resumes after a kill at every ledger intent without duplicate branches or pull requests', async () => {
    let cut = 1;
    for (;;) {
      const h = await freshRootHarness();
      const original = h.ctx.ledger;
      const killer = killAtIntent(original, cut);
      h.ctx.ledger = killer.ledger;
      let killed = false;
      try {
        await runRound(h.ctx, {});
      } catch {
        killed = true;
      }
      h.ctx.ledger = original;
      if (!killed) {
        expect(unique(h.pushes.map((push) => push.branch))).toBe(true);
        expect(unique(h.fake.state.owned.map((owned) => owned.pull.headRef))).toBe(true);
        h.close();
        break;
      }
      const resumed = await runRound(h.ctx, {});
      expect(resumed.outcome).toBe('ready');
      expect(unique(h.pushes.map((push) => push.branch))).toBe(true);
      expect(unique(h.fake.state.owned.map((owned) => owned.pull.headRef))).toBe(true);
      h.close();
      cut += 1;
    }
    expect(cut).toBeGreaterThan(1);
  }, 180_000);

  it('resumes after a kill at every checkpoint without duplicate branches or pull requests', async () => {
    let cut = 1;
    for (;;) {
      const h = await freshRootHarness();
      let seen = 0;
      let killed = false;
      try {
        await runRound(h.ctx, {
          onCheckpoint: () => {
            seen += 1;
            if (seen === cut) throw new Killed();
          },
        });
      } catch {
        killed = true;
      }
      if (!killed) {
        h.close();
        break;
      }
      const resumed = await runRound(h.ctx, {});
      expect(['ready', 'same']).toContain(resumed.outcome);
      expect(unique(h.pushes.map((push) => push.branch))).toBe(true);
      expect(unique(h.fake.state.owned.map((owned) => owned.pull.headRef))).toBe(true);
      h.close();
      cut += 1;
    }
    expect(cut).toBeGreaterThan(1);
  }, 180_000);
});
