import type { Repo } from '../git/repo.js';
import type { GateIssue } from '../sonar/gate.js';
import type { Car } from './couple.js';

const SHA_PATTERN = /^[0-9a-f]{40}$/;
const DEFAULT_DUPLICATION_LIMIT = 3;

export async function changedLineCounts(repo: Repo, baseSha: string, sha: string): Promise<Map<string, number>> {
  const mergeBaseResult = await repo.git(['merge-base', baseSha, sha]);
  const mergeBase = mergeBaseResult.stdout.trim();
  if (!SHA_PATTERN.test(mergeBase)) {
    throw new Error(`cannot find the merge base of ${sha} and the base branch`);
  }
  const diff = await repo.git(['diff', '--numstat', '-z', '--no-renames', mergeBase, sha]);
  return parseNumstat(diff.stdout);
}

function parseNumstat(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const part of text.split('\0')) {
    const first = part.indexOf('\t');
    if (first === -1) continue;
    const second = part.indexOf('\t', first + 1);
    if (second === -1) continue;
    const added = Number(part.slice(0, first));
    const deleted = Number(part.slice(first + 1, second));
    const file = part.slice(second + 1);
    if (file === '') continue;
    counts.set(file, (Number.isFinite(added) ? added : 0) + (Number.isFinite(deleted) ? deleted : 0));
  }
  return counts;
}

export async function changedFiles(repo: Repo, baseSha: string, sha: string): Promise<string[]> {
  return [...(await changedLineCounts(repo, baseSha, sha)).keys()];
}

export function formatIssue(issue: GateIssue): string {
  const where = issue.line === null ? issue.file : `${issue.file}:${issue.line}`;
  return `${where} ${issue.severity}: ${issue.message}`;
}

export interface BlamedCar {
  car: Car;
  issues: string[];
  issueCount: number;
  duplicatedLines: number;
  newLines: number;
  duplicateDensity: number;
  hasIssue: boolean;
  failsAlone: boolean;
}

export interface Blamed {
  cars: BlamedCar[];
  counts: Record<string, number>;
}

interface CarTally {
  nonDuplicate: string[];
  duplication: string[];
  duplicatedLines: number;
  newLines: number;
  issueCount: number;
}

function emptyTally(): CarTally {
  return { nonDuplicate: [], duplication: [], duplicatedLines: 0, newLines: 0, issueCount: 0 };
}

function ownersOf(cars: readonly Car[], filesPerCar: readonly Map<string, number>[]): Map<string, number> {
  const owners = new Map<string, number>();
  for (let index = 0; index < cars.length; index += 1) {
    for (const [file, lines] of filesPerCar[index]!) {
      const current = owners.get(file);
      if (current === undefined || lines > (filesPerCar[current]!.get(file) ?? 0)) {
        owners.set(file, index);
      }
    }
  }
  return owners;
}

function isDuplication(issue: GateIssue): boolean {
  return issue.rule === 'duplication' || issue.duplicatedLines !== undefined;
}

function addIssue(tally: CarTally, issue: GateIssue): void {
  if (isDuplication(issue)) {
    const duplicated = issue.duplicatedLines ?? 0;
    tally.duplicatedLines += duplicated;
    tally.newLines += issue.newLines ?? 0;
    if (duplicated > 0) {
      tally.issueCount += 1;
      tally.duplication.push(formatIssue(issue));
    }
    return;
  }
  tally.issueCount += 1;
  tally.nonDuplicate.push(formatIssue(issue));
}

function tallyByCar(owners: Map<string, number>, cars: readonly Car[], issues: readonly GateIssue[]): CarTally[] {
  const tallies = cars.map(() => emptyTally());
  for (const issue of issues) {
    const owner = owners.get(issue.file);
    if (owner === undefined) continue;
    addIssue(tallies[owner]!, issue);
  }
  return tallies;
}

function pickDuplicationDrops(
  tallies: readonly CarTally[],
  issueOwners: ReadonlySet<number>,
  limit: number,
): Set<number> {
  const remaining = new Set<number>();
  let duplicated = 0;
  let totalNew = 0;
  for (let index = 0; index < tallies.length; index += 1) {
    if (issueOwners.has(index)) continue;
    remaining.add(index);
    duplicated += tallies[index]!.duplicatedLines;
    totalNew += tallies[index]!.newLines;
  }
  const dropped = new Set<number>();
  while (remaining.size > 0 && totalNew > 0 && (duplicated / totalNew) * 100 > limit) {
    const pick = mostCopied(tallies, remaining);
    if (pick === -1 || tallies[pick]!.duplicatedLines <= 0) break;
    remaining.delete(pick);
    dropped.add(pick);
    duplicated -= tallies[pick]!.duplicatedLines;
    totalNew -= tallies[pick]!.newLines;
  }
  return dropped;
}

function mostCopied(tallies: readonly CarTally[], remaining: ReadonlySet<number>): number {
  let best = -1;
  let bestCopied = 0;
  for (const index of remaining) {
    const copied = tallies[index]!.duplicatedLines;
    if (best === -1 || copied > bestCopied) {
      best = index;
      bestCopied = copied;
    }
  }
  return best;
}

function carResult(car: Car, tally: CarTally, droppedForCopies: boolean, limit: number): BlamedCar {
  const density = tally.newLines > 0 ? (tally.duplicatedLines / tally.newLines) * 100 : 0;
  const issues = [...tally.nonDuplicate];
  if (droppedForCopies) {
    issues.push(...tally.duplication);
    issues.push(`${tally.duplicatedLines} of its ${tally.newLines} new lines are copies`);
  }
  const hasIssue = tally.nonDuplicate.length > 0;
  return {
    car,
    issues,
    issueCount: tally.issueCount,
    duplicatedLines: tally.duplicatedLines,
    newLines: tally.newLines,
    duplicateDensity: density,
    hasIssue,
    failsAlone: hasIssue || density > limit,
  };
}

export function pickBlamed(
  cars: readonly Car[],
  filesPerCar: readonly Map<string, number>[],
  issues: readonly GateIssue[],
  limit = DEFAULT_DUPLICATION_LIMIT,
): Blamed {
  const owners = ownersOf(cars, filesPerCar);
  const tallies = tallyByCar(owners, cars, issues);
  const issueOwners = new Set<number>();
  for (let index = 0; index < cars.length; index += 1) {
    if (tallies[index]!.nonDuplicate.length > 0) issueOwners.add(index);
  }
  const copyDrops = pickDuplicationDrops(tallies, issueOwners, limit);
  const blamed: BlamedCar[] = [];
  const counts: Record<string, number> = {};
  for (let index = 0; index < cars.length; index += 1) {
    const tally = tallies[index]!;
    counts[cars[index]!.id] = tally.issueCount;
    if (!issueOwners.has(index) && !copyDrops.has(index)) continue;
    blamed.push(carResult(cars[index]!, tally, copyDrops.has(index), limit));
  }
  return { cars: blamed, counts };
}

export async function blameCars(
  repo: Repo,
  input: { baseSha: string; cars: readonly Car[]; issues: readonly GateIssue[]; limit?: number },
): Promise<Blamed> {
  const filesPerCar: Map<string, number>[] = [];
  for (const car of input.cars) {
    filesPerCar.push(await changedLineCounts(repo, input.baseSha, car.sha));
  }
  return pickBlamed(input.cars, filesPerCar, input.issues, input.limit ?? DEFAULT_DUPLICATION_LIMIT);
}
