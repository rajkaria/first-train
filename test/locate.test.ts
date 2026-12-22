import { describe, expect, it } from 'vitest';
import type { Repo } from '../src/git/repo.js';
import { couple, type Car } from '../src/train/couple.js';
import { locate, type Probe } from '../src/train/locate.js';
import { commitOnBranch, tempSetup } from './helpers/repo.js';

const { repo } = tempSetup();

function car(id: number): Car {
  return {
    id: String(id),
    numbers: [id],
    title: `Change ${id}`,
    sha: id.toString(16).padStart(40, '0'),
  };
}

function train(count: number): Car[] {
  return Array.from({ length: count }, (_, index) => car(index));
}

function simulated(red: (ids: readonly string[]) => boolean): {
  probe: Probe;
  calls(): number;
} {
  let calls = 0;
  const seen = new Set<string>();
  const probe: Probe = async (cars, again) => {
    calls += 1;
    const ids = cars.map((item) => item.id);
    if (again === undefined) {
      const key = ids.join('|');
      if (seen.has(key)) {
        throw new Error(`probed the same set twice: ${key}`);
      }
      seen.add(key);
    }
    const isRed = red(ids);
    return {
      light: isRed ? 'red' : 'green',
      url: `https://example.test/run/${calls}`,
      newFailures: isRed ? ['a failure'] : [],
    };
  };
  return { probe, calls: () => calls };
}

describe('locate', () => {
  it('finds a pair at every pair of positions in a 12 car train', async () => {
    const cars = train(12);
    for (let i = 0; i < cars.length; i += 1) {
      for (let j = i + 1; j < cars.length; j += 1) {
        const first = cars[i]!.id;
        const second = cars[j]!.id;
        const { probe, calls } = simulated((ids) => ids.includes(first) && ids.includes(second));
        const located = await locate(cars, probe);
        expect(located.kind).toBe('pair');
        if (located.kind !== 'pair') throw new Error('expected a pair');
        expect([located.a.id, located.b.id]).toEqual([first, second]);
        expect(located.runs.map((run) => run.light)).toEqual(['green', 'green', 'red']);
        expect(calls()).toBeLessThan(14);
      }
    }
  });

  it('reports a car that is red on its own as stale', async () => {
    const cars = train(12);
    const { probe, calls } = simulated((ids) => ids.includes('3'));
    const located = await locate(cars, probe);
    expect(located.kind).toBe('stale');
    if (located.kind !== 'stale') throw new Error('expected stale');
    expect(located.car.id).toBe('3');
    expect(located.runs.map((run) => run.light)).toEqual(['red', 'red']);
    expect(calls()).toBeLessThan(14);
  });

  it('reports a crowd of three', async () => {
    const cars = train(12);
    const { probe } = simulated((ids) => ['0', '1', '2'].every((id) => ids.includes(id)));
    const located = await locate(cars, probe);
    expect(located.kind).toBe('crowd');
    if (located.kind !== 'crowd') throw new Error('expected a crowd');
    expect(located.cars.map((item) => item.id)).toEqual(['0', '1', '2']);
  });

  it('reports flaky when the full train is green on the second try', async () => {
    const cars = train(4);
    let calls = 0;
    const probe: Probe = async (items, again) => {
      calls += 1;
      if (again === 2) {
        return { light: 'green', url: 'https://example.test/again', newFailures: [] };
      }
      return {
        light: 'red',
        url: `https://example.test/run/${calls}`,
        newFailures: items.length > 0 ? ['failed'] : [],
      };
    };
    const located = await locate(cars, probe);
    expect(located.kind).toBe('flaky');
    if (located.kind !== 'flaky') throw new Error('expected flaky');
    expect(located.runs.map((run) => run.light)).toEqual(['red', 'green']);
  });

  it('reports unknown when a check never finished', async () => {
    const cars = train(3);
    const probe: Probe = async () => ({
      light: 'unknown',
      url: 'https://example.test/pending',
      newFailures: [],
    });
    const located = await locate(cars, probe);
    expect(located.kind).toBe('unknown');
    if (located.kind !== 'unknown') throw new Error('expected unknown');
    expect(located.reason.length).toBeGreaterThan(0);
    expect(located.runs).toHaveLength(1);
  });
});

async function readFile(repo: Repo, sha: string, path: string): Promise<string | null> {
  const result = await repo.git(['show', `${sha}:${path}`], { okCodes: [0, 128] });
  if (result.code !== 0) return null;
  return result.stdout;
}

describe('locate on a git repository', () => {
  it('finds a semantic pair with no text clash by reading the merged tree', async () => {
    const t = await repo();
    await t.write('src.ts', 'export function oldName() {\n  return 1;\n}\n');
    const baseSha = await t.commitAll('base');

    const renameSha = await commitOnBranch(
      t,
      baseSha,
      'rename',
      { 'src.ts': 'export function newName() {\n  return 1;\n}\n' },
      null,
      'rename the function',
    );
    const callerSha = await commitOnBranch(
      t,
      baseSha,
      'caller',
      { 'caller.ts': "import { oldName } from './src.js';\nexport const value = oldName();\n" },
      null,
      'call the function',
    );

    const rename = car(1);
    rename.sha = renameSha;
    const caller = car(2);
    caller.sha = callerSha;
    const cars = [rename, caller];

    const merged = await couple(t.repo, { baseSha, cars });
    expect(merged.bumped).toEqual([]);

    const probe: Probe = async (set) => {
      const built = await couple(t.repo, { baseSha, cars: set });
      if (built.bumped.length > 0) {
        return { light: 'unknown', url: '', newFailures: ['did not merge'] };
      }
      const source = (await readFile(t.repo, built.sha, 'src.ts')) ?? '';
      const call = (await readFile(t.repo, built.sha, 'caller.ts')) ?? '';
      const broken = call.includes('oldName') && !source.includes('oldName');
      return {
        light: broken ? 'red' : 'green',
        url: `git-tree://${built.sha}`,
        newFailures: broken ? ['caller.ts calls oldName, which is gone'] : [],
      };
    };

    const located = await locate(cars, probe);
    expect(located.kind).toBe('pair');
    if (located.kind !== 'pair') throw new Error('expected a pair');
    expect(located.a.id).toBe('1');
    expect(located.b.id).toBe('2');
  });
});
