import type { Clash, PullRequest } from '../types.js';

function timeOf(pull: PullRequest): number {
  const value = Date.parse(pull.createdAt);
  return Number.isNaN(value) ? 0 : value;
}

function compareCars(a: PullRequest, b: PullRequest): number {
  if (a.approved !== b.approved) return a.approved ? -1 : 1;
  const at = timeOf(a);
  const bt = timeOf(b);
  if (at !== bt) return at - bt;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  const asize = a.additions + a.deletions;
  const bsize = b.additions + b.deletions;
  if (asize !== bsize) return asize - bsize;
  return a.number - b.number;
}

export function isClashFree(numbers: readonly number[], clashes: readonly Clash[]): boolean {
  const set = new Set(numbers);
  for (const clash of clashes) {
    if (clash.soft === true) continue;
    if (set.has(clash.a) && set.has(clash.b)) return false;
  }
  return true;
}

function bitIndex(bit: number): number {
  return 31 - Math.clz32(bit);
}

function betterMask(candidate: number, best: number): boolean {
  const diff = candidate ^ best;
  if (diff === 0) return false;
  const low = diff & -diff;
  return (candidate & low) !== 0;
}

function exactGroup(
  nodes: number[],
  adjacency: Map<number, Set<number>>,
  rank: Map<number, number>,
): number[] {
  const sorted = [...nodes].sort((a, b) => rank.get(a)! - rank.get(b)!);
  const n = sorted.length;
  const indexByNumber = new Map<number, number>();
  sorted.forEach((number, index) => indexByNumber.set(number, index));

  const compat = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i += 1) {
    let mask = 0;
    for (let j = 0; j < n; j += 1) {
      if (i === j) continue;
      const neighbours = adjacency.get(sorted[i]!)!;
      if (!neighbours.has(sorted[j]!)) mask |= 1 << j;
    }
    compat[i] = mask;
  }

  let bestMask = 0;
  let bestSize = 0;

  function consider(mask: number, size: number): void {
    if (size > bestSize || (size === bestSize && betterMask(mask, bestMask))) {
      bestSize = size;
      bestMask = mask;
    }
  }

  function expand(candidates: number, chosen: number, size: number): void {
    if (candidates === 0) {
      consider(chosen, size);
      return;
    }
    const order: number[] = [];
    const colours: number[] = [];
    let uncoloured = candidates;
    let colour = 0;
    while (uncoloured !== 0) {
      colour += 1;
      let available = uncoloured;
      while (available !== 0) {
        const bit = available & -available;
        const vertex = bitIndex(bit);
        order.push(vertex);
        colours.push(colour);
        uncoloured &= ~bit;
        available &= ~bit;
        available &= ~compat[vertex]!;
      }
    }

    let remaining = candidates;
    for (let i = order.length - 1; i >= 0; i -= 1) {
      if (size + colours[i]! < bestSize) return;
      const vertex = order[i]!;
      const bit = 1 << vertex;
      if ((remaining & bit) === 0) continue;
      expand(remaining & compat[vertex]!, chosen | bit, size + 1);
      remaining &= ~bit;
    }
  }

  expand((1 << n) - 1, 0, 0);

  const result: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if ((bestMask & (1 << i)) !== 0) result.push(sorted[i]!);
  }
  return result;
}

function greedyGroup(
  nodes: number[],
  adjacency: Map<number, Set<number>>,
  rank: Map<number, number>,
): number[] {
  const sorted = [...nodes].sort((a, b) => {
    const ad = adjacency.get(a)!.size;
    const bd = adjacency.get(b)!.size;
    if (ad !== bd) return ad - bd;
    return rank.get(a)! - rank.get(b)!;
  });
  const chosen: number[] = [];
  const chosenSet = new Set<number>();
  for (const node of sorted) {
    let ok = true;
    for (const neighbour of adjacency.get(node)!) {
      if (chosenSet.has(neighbour)) {
        ok = false;
        break;
      }
    }
    if (ok) {
      chosen.push(node);
      chosenSet.add(node);
    }
  }
  return chosen;
}

export function selectTrain(
  cars: readonly PullRequest[],
  clashes: readonly Clash[],
  maxCars?: number,
): number[] {
  const ordered = [...cars].sort(compareCars);
  const rank = new Map<number, number>();
  ordered.forEach((car, index) => rank.set(car.number, index));

  const adjacency = new Map<number, Set<number>>();
  for (const car of ordered) adjacency.set(car.number, new Set());
  for (const clash of clashes) {
    if (clash.soft === true) continue;
    const a = adjacency.get(clash.a);
    const b = adjacency.get(clash.b);
    if (!a || !b || clash.a === clash.b) continue;
    a.add(clash.b);
    b.add(clash.a);
  }

  const seen = new Set<number>();
  const selected: number[] = [];
  for (const car of ordered) {
    if (seen.has(car.number)) continue;
    const component: number[] = [];
    const stack = [car.number];
    seen.add(car.number);
    while (stack.length > 0) {
      const current = stack.pop()!;
      component.push(current);
      for (const neighbour of adjacency.get(current)!) {
        if (!seen.has(neighbour)) {
          seen.add(neighbour);
          stack.push(neighbour);
        }
      }
    }
    const picked = component.length <= 30
      ? exactGroup(component, adjacency, rank)
      : greedyGroup(component, adjacency, rank);
    selected.push(...picked);
  }

  selected.sort((a, b) => rank.get(a)! - rank.get(b)!);
  return maxCars === undefined ? selected : selected.slice(0, Math.max(0, maxCars));
}
