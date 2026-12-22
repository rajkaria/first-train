import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { crowdKey, gateKey, openMemory, pairKey } from '../src/crew/memory.js';
import { chooseTrain } from '../src/crew/round-board.js';
import { crowdGroups, memoryClashes } from '../src/crew/decisions.js';
import { selectedRepairs } from '../src/crew/plan-rank.js';
import type { PairCandidate, RoundCar } from '../src/crew/round-model.js';
import { tempSetup } from './helpers/repo.js';

const { tempDir } = tempSetup();

function memoryCar(id: number, sha: string): RoundCar {
  return {
    id: String(id),
    numbers: [id],
    title: `Pull request ${id}`,
    sha,
    approved: false,
    createdAt: '2024-01-01T00:00:00Z',
    lines: 1,
    files: [],
    how: null,
  };
}

function candidate(a: number, b: number): PairCandidate {
  return {
    id: `${a}+${b}`,
    a,
    b,
    aTitle: `A ${a}`,
    bTitle: `B ${b}`,
    aSha: `a${a}`.repeat(20).slice(0, 40),
    bSha: `b${b}`.repeat(20).slice(0, 40),
    files: ['src/a.ts'],
    failures: [],
    onlyLists: false,
    hidden: false,
  };
}

describe('crew decisions', () => {
  it('keeps a hidden pair or a hidden pair sent to a person from boarding together', async () => {
    const dir = await tempDir('first-train-memory-');
    const memory = openMemory(join(dir, 'memory.jsonl'));
    const a = memoryCar(1, 'a'.repeat(40));
    const b = memoryCar(2, 'b'.repeat(40));
    memory.put({
      key: pairKey(a.sha, b.sha),
      run: 'run-1',
      kind: 'pair',
      outcome: 'hidden-pair',
      facts: {},
    });

    const clashes = memoryClashes(memory, [a, b]);
    expect(clashes).toEqual([{ a: '1', b: '2', files: [] }]);
    const chosen = chooseTrain([a, b], clashes, {}, 12);
    expect(chosen).toHaveLength(1);

    memory.put({
      key: pairKey(a.sha, b.sha),
      run: 'run-1',
      kind: 'pair',
      outcome: 'needs-person',
      facts: { hidden: true, reason: 'A person must decide.' },
    });
    expect(memoryClashes(memory, [a, b])).toHaveLength(1);
  });

  it('never picks every car of a remembered crowd together', async () => {
    const dir = await tempDir('first-train-memory-');
    const memory = openMemory(join(dir, 'memory.jsonl'));
    const cars = [memoryCar(1, 'a'.repeat(40)), memoryCar(2, 'b'.repeat(40)), memoryCar(3, 'c'.repeat(40))];
    memory.put({
      key: crowdKey(cars.map((car) => car.sha)),
      run: 'run-1',
      kind: 'crowd',
      outcome: 'dropped',
      facts: { shas: cars.map((car) => car.sha) },
    });

    const groups = crowdGroups(memory, cars);
    expect(groups).toEqual([['1', '2', '3']]);
    const chosen = chooseTrain(cars, [], {}, 12, groups);
    expect(chosen.length).toBeLessThan(3);
  });

  it('takes the next best repair when chosen pairs share a pull request', () => {
    const candidates = [candidate(1, 2), candidate(1, 3), candidate(4, 5)];
    const picked = selectedRepairs(['1+2', '1+3'], candidates, 4);
    expect(picked.map((pair) => pair.id)).toEqual(['1+2', '4+5']);
    expect(picked).toHaveLength(2);
  });

  it('names gate and crowd verdicts from their pull request sha', () => {
    expect(gateKey('abc')).toBe('gate:abc');
    expect(crowdKey(['b', 'a'])).toBe(crowdKey(['a', 'b']));
    expect(crowdKey(['a', 'b'])).toMatch(/^crowd:[0-9a-f]{12}$/);
  });
});
