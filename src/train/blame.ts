import type { Repo } from '../git/repo.js';
import type { GateIssue } from '../sonar/gate.js';
import type { Car } from './couple.js';

const SHA_PATTERN = /^[0-9a-f]{40}$/;

export async function changedFiles(repo: Repo, baseSha: string, sha: string): Promise<string[]> {
  const mergeBaseResult = await repo.git(['merge-base', baseSha, sha]);
  const mergeBase = mergeBaseResult.stdout.trim();
  if (!SHA_PATTERN.test(mergeBase)) {
    throw new Error(`cannot find the merge base of ${sha} and the base branch`);
  }
  const diff = await repo.git(['diff', '--name-only', '-z', '--no-renames', mergeBase, sha]);
  return diff.stdout.split('\0').filter((part) => part !== '');
}

export function formatIssue(issue: GateIssue): string {
  const where = issue.line === null ? issue.file : `${issue.file}:${issue.line}`;
  return `${where} ${issue.severity}: ${issue.message}`;
}

export interface Blamed {
  car: Car | null;
  issues: string[];
  counts: Record<string, number>;
}

export function pickBlamed(cars: readonly Car[], filesPerCar: readonly string[][], issues: readonly GateIssue[]): Blamed {
  const counts = cars.map(() => 0);
  const matched: GateIssue[][] = cars.map(() => []);
  for (const issue of issues) {
    for (let index = 0; index < cars.length; index += 1) {
      if (filesPerCar[index]!.includes(issue.file)) {
        counts[index]! += 1;
        matched[index]!.push(issue);
      }
    }
  }
  let best = -1;
  for (let index = 0; index < cars.length; index += 1) {
    if (counts[index]! > 0 && (best === -1 || counts[index]! >= counts[best]!)) {
      best = index;
    }
  }
  const table: Record<string, number> = {};
  for (let index = 0; index < cars.length; index += 1) {
    table[cars[index]!.id] = counts[index]!;
  }
  if (best === -1) return { car: null, issues: [], counts: table };
  const lines = matched[best]!.map(formatIssue).slice(0, 10);
  return { car: cars[best]!, issues: lines, counts: table };
}

export async function blameCars(
  repo: Repo,
  input: { baseSha: string; cars: readonly Car[]; issues: readonly GateIssue[] },
): Promise<Blamed> {
  const filesPerCar: string[][] = [];
  for (const car of input.cars) {
    filesPerCar.push(await changedFiles(repo, input.baseSha, car.sha));
  }
  return pickBlamed(input.cars, filesPerCar, input.issues);
}
