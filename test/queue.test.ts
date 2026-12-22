import { describe, expect, it } from 'vitest';
import type { Clash, PullRequest } from '../src/types.js';
import { needsPerson, sortQueue } from '../src/queue/scout.js';
import { isClashFree, selectTrain } from '../src/queue/select.js';

function pull(number: number, overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    number,
    title: `Pull ${number}`,
    author: 'alice',
    headSha: `sha${number}`,
    baseRef: 'main',
    createdAt: `2024-01-0${Math.min(9, number)}T00:00:00Z`,
    updatedAt: '2024-01-10T00:00:00Z',
    isDraft: false,
    mergeable: 'MERGEABLE',
    checks: 'passed',
    approved: false,
    additions: number,
    deletions: 0,
    url: `https://github.com/a/b/pull/${number}`,
    ...overrides,
  };
}

describe('sortQueue', () => {
  it('splits ready pull requests from the rest in number order', () => {
    const pulls = [
      pull(5),
      pull(3, { isDraft: true }),
      pull(1, { baseRef: 'dev' }),
      pull(9),
      pull(2, { checks: 'failed', isDraft: true }),
      pull(4, { checks: 'pending' }),
      pull(6, { checks: 'none', mergeable: 'CONFLICTING' }),
      pull(7, { mergeable: 'CONFLICTING' }),
      pull(8, { mergeable: 'UNKNOWN' }),
    ];
    const split = sortQueue(pulls, 'main');
    expect(split.ready.map((p) => p.number)).toEqual([5, 9]);
    expect(split.notReady).toEqual([
      { number: 1, reason: 'targets another branch' },
      { number: 2, reason: 'draft' },
      { number: 3, reason: 'draft' },
      { number: 4, reason: 'checks still running' },
      { number: 6, reason: 'no checks' },
      { number: 7, reason: 'GitHub says it conflicts with main' },
      { number: 8, reason: 'GitHub has not worked out if it merges' },
    ]);
  });

  it('uses no checks before mergeable problems', () => {
    const split = sortQueue([pull(1, { checks: 'none', mergeable: 'CONFLICTING' })], 'main');
    expect(split.notReady[0]?.reason).toBe('no checks');
  });
});

describe('needsPerson', () => {
  it('flags workflows, lockfiles, git config and agent files at any depth', () => {
    expect(needsPerson(['.github/workflows/ci.yml'])).toMatch(/github/);
    expect(needsPerson(['sub/.github/actions/x.yml'])).toMatch(/github/);
    expect(needsPerson(['package-lock.json'])).toMatch(/lockfile/);
    expect(needsPerson(['apps/web/pnpm-lock.yaml'])).toMatch(/lockfile/);
    expect(needsPerson(['bun.lockb'])).toMatch(/lockfile/);
    expect(needsPerson(['.npmrc'])).toBeTruthy();
    expect(needsPerson(['config/.npmrc'])).toBeTruthy();
    expect(needsPerson(['.gitattributes'])).toBeTruthy();
    expect(needsPerson(['.gitmodules'])).toBeTruthy();
    expect(needsPerson(['AGENTS.md'])).toBeTruthy();
    expect(needsPerson(['docs/CLAUDE.md'])).toBeTruthy();
    expect(needsPerson(['.claude/settings.json'])).toBeTruthy();
    expect(needsPerson(['sub/.cursor/rules.md'])).toBeTruthy();
    expect(needsPerson(['tirion-settings.toml'])).toBeTruthy();
  });

  it('lets ordinary source changes through', () => {
    expect(needsPerson(['src/index.ts', 'README.md', 'test/a.test.ts'])).toBeNull();
    expect(needsPerson([])).toBeNull();
  });
});

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rankCars(cars: readonly PullRequest[]): Map<number, number> {
  const sorted = [...cars].sort((a, b) => {
    if (a.approved !== b.approved) return a.approved ? -1 : 1;
    const at = Date.parse(a.createdAt);
    const bt = Date.parse(b.createdAt);
    if (at !== bt) return at - bt;
    const asize = a.additions + a.deletions;
    const bsize = b.additions + b.deletions;
    if (asize !== bsize) return asize - bsize;
    return a.number - b.number;
  });
  const map = new Map<number, number>();
  sorted.forEach((car, index) => map.set(car.number, index));
  return map;
}

function bruteForce(cars: readonly PullRequest[], clashes: readonly Clash[]): number[] {
  const rank = rankCars(cars);
  const ordered = [...cars].sort((a, b) => rank.get(a.number)! - rank.get(b.number)!);
  let best: number[] = [];
  for (let mask = 0; mask < 1 << ordered.length; mask += 1) {
    const chosen: number[] = [];
    for (let i = 0; i < ordered.length; i += 1) {
      if ((mask & (1 << i)) !== 0) chosen.push(ordered[i]!.number);
    }
    if (!isClashFree(chosen, clashes)) continue;
    if (chosen.length > best.length) {
      best = chosen;
    } else if (chosen.length === best.length) {
      for (let i = 0; i < chosen.length; i += 1) {
        if (chosen[i] !== best[i]) {
          if (rank.get(chosen[i]!)! < rank.get(best[i]!)!) best = chosen;
          break;
        }
      }
    }
  }
  return best;
}

function randomCars(rand: () => number, count: number): PullRequest[] {
  const cars: PullRequest[] = [];
  for (let i = 0; i < count; i += 1) {
    const day = Math.floor(rand() * 5) + 1;
    cars.push(
      pull(i + 1, {
        approved: rand() < 0.5,
        createdAt: `2024-01-0${day}T00:00:00Z`,
        additions: Math.floor(rand() * 10),
        deletions: Math.floor(rand() * 10),
      }),
    );
  }
  return cars;
}

function randomClashes(rand: () => number, cars: readonly PullRequest[]): Clash[] {
  const clashes: Clash[] = [];
  for (let i = 0; i < cars.length; i += 1) {
    for (let j = i + 1; j < cars.length; j += 1) {
      if (rand() < 0.3) {
        clashes.push({ a: cars[i]!.number, b: cars[j]!.number, files: ['f.txt'] });
      }
    }
  }
  return clashes;
}

describe('selectTrain', () => {
  it('matches a brute force search on 200 small random graphs', () => {
    const rand = mulberry32(20240601);
    for (let round = 0; round < 200; round += 1) {
      const count = 1 + Math.floor(rand() * 8);
      const cars = randomCars(rand, count);
      const clashes = randomClashes(rand, cars);
      const actual = selectTrain(cars, clashes);
      const expected = bruteForce(cars, clashes);
      expect(actual).toEqual(expected);
      expect(isClashFree(actual, clashes)).toBe(true);
    }
  });

  it('gives the same answer in another order', () => {
    const rand = mulberry32(7);
    for (let round = 0; round < 50; round += 1) {
      const count = 2 + Math.floor(rand() * 7);
      const cars = randomCars(rand, count);
      const clashes = randomClashes(rand, cars);
      const first = selectTrain(cars, clashes);
      const shuffledCars = [...cars].sort(() => rand() - 0.5);
      const shuffledClashes = [...clashes].reverse();
      expect(selectTrain(shuffledCars, shuffledClashes)).toEqual(first);
      expect(selectTrain(cars, clashes, 2)).toEqual(first.slice(0, 2));
    }
  });

  it('prefers approved, older, smaller and lower numbered cars', () => {
    const cars = [
      pull(1, { approved: false, createdAt: '2024-01-01T00:00:00Z', additions: 1, deletions: 0 }),
      pull(2, { approved: true, createdAt: '2024-01-05T00:00:00Z', additions: 50, deletions: 0 }),
      pull(3, { approved: true, createdAt: '2024-01-02T00:00:00Z', additions: 50, deletions: 0 }),
    ];
    expect(selectTrain(cars, [])).toEqual([3, 2, 1]);
  });

  it('never picks a clashing pair and keeps maxCars', () => {
    const cars = [pull(1), pull(2), pull(3)];
    const clashes: Clash[] = [
      { a: 1, b: 2, files: ['a'] },
      { a: 2, b: 3, files: ['b'] },
    ];
    const picked = selectTrain(cars, clashes);
    expect(picked).toHaveLength(2);
    expect(isClashFree(picked, clashes)).toBe(true);
    expect(selectTrain(cars, clashes, 1)).toEqual(picked.slice(0, 1));
  });
});
