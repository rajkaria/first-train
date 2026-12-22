import type { ClashFact } from './facts.js';
import { escapeHtml } from './format.js';

function endpoints(clashes: readonly ClashFact[]): string[] {
  const nodes: string[] = [];
  for (const clash of clashes) {
    for (const node of [clash.a, clash.b]) {
      if (!nodes.includes(node)) nodes.push(node);
    }
  }
  return nodes;
}

function point(node: string, nodes: readonly string[], radius: number): { x: number; y: number } {
  const index = Math.max(0, nodes.indexOf(node));
  const angle = (Math.PI * 2 * index) / Math.max(1, nodes.length) - Math.PI / 2;
  return {
    x: Number((210 + radius * Math.cos(angle)).toFixed(1)),
    y: Number((210 + radius * Math.sin(angle)).toFixed(1)),
  };
}

export function clashSvg(clashes: readonly ClashFact[], after: boolean): string {
  const nodes = endpoints(clashes);
  if (nodes.length === 0) {
    return '<p class="quiet">No pull requests clash on this base.</p>';
  }
  const lines: string[] = [];
  for (const clash of clashes) {
    const from = point(clash.a, nodes, 150);
    const to = point(clash.b, nodes, 150);
    const cls = clash.soft === true ? 'edge soft' : after && clash.repaired ? 'edge repaired' : 'edge';
    lines.push(`<line class="${cls}" x1="${from.x}" y1="${from.y}" x2="${to.x}" y2="${to.y}" />`);
  }
  const dots: string[] = [];
  for (const node of nodes) {
    const at = point(node, nodes, 150);
    dots.push(
      `<g><circle class="node" cx="${at.x}" cy="${at.y}" r="22" /><text x="${at.x}" y="${at.y}" text-anchor="middle" dominant-baseline="central">${escapeHtml(node)}</text></g>`,
    );
  }
  const label = after
    ? 'Clash map after repairs. Dashed lines show pairs a repair resolved.'
    : 'Clash map before repairs.';
  return `<svg class="map" viewBox="0 0 420 420" role="img" aria-label="${escapeHtml(label)}">${lines.join('')}${dots.join('')}</svg>`;
}

export function clashList(clashes: readonly ClashFact[], after: boolean): string[] {
  if (clashes.length === 0) return ['No pull requests clash on this base.'];
  const lines: string[] = [];
  for (const clash of clashes) {
    const suffix = clash.files.length > 0 ? ` in ${clash.files.join(', ')}` : '';
    if (after) {
      const state = clash.soft === true ? 'code can join these' : clash.repaired ? 'repaired' : 'still clashes';
      lines.push(`${clash.a} and ${clash.b}: ${state}${suffix}`);
    } else {
      const note = clash.soft === true ? ', code can join these' : '';
      lines.push(`${clash.a} and ${clash.b}: clashes${suffix}${note}`);
    }
  }
  return lines;
}

export function allClashNodes(clashes: readonly ClashFact[]): string[] {
  return endpoints(clashes);
}
