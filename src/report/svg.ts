import type { ClashFact, Facts } from './facts.js';
import { escapeHtml } from './format.js';

const NODE_RADIUS = 17;
const GAP = 8;

export const NODE_LEGEND = [
  { key: 'state-train', label: 'On the train' },
  { key: 'state-decide', label: 'Needs a person' },
  { key: 'state-left', label: 'Left out' },
  { key: 'state-wait', label: 'Waiting' },
];

export const EDGE_LEGEND = [
  { key: 'edge clash', label: 'Clash' },
  { key: 'edge soft', label: 'Code can join the lists' },
  { key: 'edge repaired', label: 'Repaired' },
  { key: 'edge hidden', label: 'Fails only when tested together' },
];

function endpoints(clashes: readonly ClashFact[]): string[] {
  const nodes: string[] = [];
  for (const clash of clashes) {
    for (const node of [clash.a, clash.b]) {
      if (!nodes.includes(node)) nodes.push(node);
    }
  }
  return nodes;
}

function components(clashes: readonly ClashFact[]): string[][] {
  const adjacent = new Map<string, Set<string>>();
  for (const node of endpoints(clashes)) adjacent.set(node, new Set());
  for (const clash of clashes) {
    adjacent.get(clash.a)!.add(clash.b);
    adjacent.get(clash.b)!.add(clash.a);
  }
  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const node of adjacent.keys()) {
    if (seen.has(node)) continue;
    const stack = [node];
    seen.add(node);
    const group: string[] = [];
    while (stack.length > 0) {
      const current = stack.pop()!;
      group.push(current);
      for (const next of adjacent.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    group.sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
    groups.push(group);
  }
  groups.sort((a, b) => b.length - a.length || Number(a[0]) - Number(b[0]));
  return groups;
}

interface Point {
  x: number;
  y: number;
}

export function ringOrder(nodes: readonly string[], clashes: readonly ClashFact[]): string[] {
  if (nodes.length <= 2) return [...nodes];
  const edges = new Map<string, Map<string, number>>();
  for (const node of nodes) edges.set(node, new Map());
  for (const clash of clashes) {
    const left = edges.get(clash.a);
    const right = edges.get(clash.b);
    if (left === undefined || right === undefined) continue;
    left.set(clash.b, (left.get(clash.b) ?? 0) + 1);
    right.set(clash.a, (right.get(clash.a) ?? 0) + 1);
  }
  const order: string[] = [nodes[0]!];
  const remaining = new Set(nodes.slice(1));
  while (remaining.size > 0) {
    let best = '';
    let bestScore = -1;
    for (const node of nodes) {
      if (!remaining.has(node)) continue;
      let score = 0;
      for (const placed of order) score += edges.get(node)!.get(placed) ?? 0;
      if (score > bestScore) {
        best = node;
        bestScore = score;
      }
    }
    order.push(best);
    remaining.delete(best);
  }
  return order;
}

function ringRadius(count: number): number {
  if (count <= 1) return 0;
  const minimum = (2 * NODE_RADIUS + GAP) / (2 * Math.sin(Math.PI / count));
  return Math.max(NODE_RADIUS * 1.5, minimum);
}

function positions(nodes: readonly string[]): { points: Map<string, Point>; size: number } {
  const radius = ringRadius(nodes.length);
  const size = Math.ceil(2 * (radius + NODE_RADIUS + 4));
  const center = size / 2;
  const points = new Map<string, Point>();
  for (let index = 0; index < nodes.length; index += 1) {
    const angle = (Math.PI * 2 * index) / Math.max(1, nodes.length) - Math.PI / 2;
    points.set(nodes[index]!, {
      x: Number((center + radius * Math.cos(angle)).toFixed(1)),
      y: Number((center + radius * Math.sin(angle)).toFixed(1)),
    });
  }
  return { points, size };
}

function edgeClass(clash: ClashFact): string {
  if (clash.hidden === true) return 'edge hidden';
  if (clash.repaired) return 'edge repaired';
  if (clash.soft === true) return 'edge soft';
  return 'edge clash';
}

function nodeState(
  number: string,
  trainNumbers: ReadonlySet<string>,
  decisionNumbers: ReadonlySet<string>,
  leftNumbers: ReadonlySet<string>,
): string {
  if (trainNumbers.has(number)) return 'state-train';
  if (decisionNumbers.has(number)) return 'state-decide';
  if (leftNumbers.has(number)) return 'state-left';
  return 'state-wait';
}

function groupSvg(
  nodes: readonly string[],
  clashes: readonly ClashFact[],
  states: ReadonlyMap<string, string>,
  titles: Record<string, string>,
): string {
  const inside = clashes.filter((clash) => nodes.includes(clash.a) && nodes.includes(clash.b));
  const ordered = ringOrder(nodes, inside);
  const { points, size } = positions(ordered);
  const lines = inside.map((clash) => {
    const from = points.get(clash.a)!;
    const to = points.get(clash.b)!;
    return `<line class="${edgeClass(clash)}" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" />`;
  });
  const circles = ordered.map((node) => {
    const at = points.get(node)!;
    const state = states.get(node) ?? 'state-wait';
    const title = titles[node] ?? `Pull request ${node}`;
    return `<g class="node-group ${state}"><title>${escapeHtml(title)}</title><circle class="node" cx="${at.x}" cy="${at.y}" r="${NODE_RADIUS}" /><text class="node-text" x="${at.x}" y="${at.y}" text-anchor="middle" dominant-baseline="central">${escapeHtml(node)}</text></g>`;
  });
  const label = `Clash group of ${nodes.length} pull requests`;
  return `<svg class="map" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${escapeHtml(label)}">${lines.join('')}${circles.join('')}</svg>`;
}

function mapEdges(facts: Facts): ClashFact[] {
  const hidden: ClashFact[] = facts.hiddenPairs.map((pair) => ({
    a: pair.a,
    b: pair.b,
    files: [],
    repaired: false,
    hidden: true,
    seq: pair.seq,
  }));
  return [...facts.clashes, ...hidden];
}

export function clashMap(facts: Facts): string {
  const edges = mapEdges(facts);
  if (edges.length === 0) {
    return '<p class="quiet">No pull requests clash on this base.</p>';
  }
  const trainNumbers = new Set<string>();
  if (facts.train !== null) {
    for (const car of facts.train.cars) for (const number of car.numbers) trainNumbers.add(String(number));
  }
  const decisionNumbers = new Set<string>();
  for (const decision of facts.decisions) {
    decisionNumbers.add(decision.a);
    decisionNumbers.add(decision.b);
  }
  const leftNumbers = new Set<string>();
  for (const item of facts.leftOut) for (const number of item.numbers) leftNumbers.add(String(number));
  const states = new Map<string, string>();
  for (const node of endpoints(edges)) {
    states.set(node, nodeState(node, trainNumbers, decisionNumbers, leftNumbers));
  }
  const groups = components(edges);
  const parts = groups.map((nodes) => groupSvg(nodes, edges, states, facts.titles));
  return `<div class="map-grid">${parts.join('')}</div>`;
}

export function clashNodes(clashes: readonly ClashFact[]): string[] {
  return endpoints(clashes);
}
