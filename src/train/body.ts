import { escapeMarkdown, quietForGitHub, shorten } from '../util/text.js';
import type { Car, Coupled } from './couple.js';

export interface RepairSummary {
  id: string;
  files: string[];
  summary: string;
}

export interface DroppedSummary {
  id: string;
  title: string;
  reason: string;
}

export interface PairBodyInput {
  baseSha: string;
  ids: readonly string[];
  files: readonly string[];
  summary: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cleanText(text: string, max: number): string {
  const safe = escapeMarkdown(escapeHtml(quietForGitHub(text)));
  return shorten(safe, max);
}

function cleanId(id: string): string {
  return /^[0-9]+(?:\+[0-9]+)?$/.test(id) ? id : cleanText(id, 40);
}

function code(text: string): string {
  const safe = text.replace(/[`\n\r]/g, ' ').trim();
  return `\`${safe}\``;
}

function fileList(files: readonly string[]): string {
  if (files.length === 0) return 'no files named';
  return files.map(code).join(', ');
}

const FOOTER = 'First Train never merges. A person does.';

export function trainBody(input: {
  cars: Car[];
  bumped: Coupled['bumped'];
  joined?: Coupled['joined'];
  dropped?: readonly DroppedSummary[];
  baseSha: string;
  repairs: RepairSummary[];
  needsPerson: { id: string; reason: string }[];
}): string {
  const lines: string[] = [];
  lines.push('## First Train');
  lines.push('');
  lines.push(
    `This branch puts pull requests together on top of base ${code(input.baseSha.slice(0, 12))}.`,
  );
  lines.push('');

  lines.push('### On the train');
  lines.push('');
  if (input.cars.length === 0) {
    lines.push('No pull requests boarded.');
  } else {
    for (const car of input.cars) {
      lines.push(`- ${cleanId(car.id)}: ${cleanText(car.title, 90)}`);
    }
  }
  lines.push('');

  if (input.repairs.length > 0) {
    lines.push('### Repaired pairs');
    lines.push('');
    for (const repair of input.repairs) {
      lines.push(`- ${cleanId(repair.id)}: ${cleanText(repair.summary, 200)}`);
      if (repair.files.length > 0) lines.push(`  Files: ${fileList(repair.files)}`);
    }
    lines.push('');
  }

  const joined = input.joined ?? [];
  if (joined.length > 0) {
    lines.push('### Lists joined by code');
    lines.push('');
    for (const item of joined) {
      lines.push(`- ${cleanId(item.car)}: ${fileList(item.files)}`);
    }
    lines.push('');
  }

  const dropped = input.dropped ?? [];
  lines.push('### Left out');
  lines.push('');
  if (input.bumped.length === 0 && input.needsPerson.length === 0 && dropped.length === 0) {
    lines.push('Nothing was left out.');
  }
  const listed = new Set<string>();
  for (const item of input.bumped) {
    listed.add(item.car.id);
    const files = fileList(item.files);
    lines.push(
      `- ${cleanId(item.car.id)}: ${cleanText(item.car.title, 90)}. Clashes in ${files}.`,
    );
  }
  for (const item of input.needsPerson) {
    listed.add(item.id);
    lines.push(`- ${cleanId(item.id)}: ${cleanText(item.reason, 200)}`);
  }
  for (const item of dropped) {
    if (listed.has(item.id)) continue;
    listed.add(item.id);
    const title = item.title === '' ? '' : `${cleanText(item.title, 90)}. `;
    lines.push(`- ${cleanId(item.id)}: ${title}${cleanText(item.reason, 200)}`);
  }
  lines.push('');
  lines.push(FOOTER);
  lines.push('');
  return lines.join('\n');
}

export function pairBody(input: PairBodyInput): string {
  const ids = input.ids.map(cleanId).join(' and ');
  const lines: string[] = [];
  lines.push('## First Train pair');
  lines.push('');
  lines.push(
    `This branch puts ${ids} together on top of base ${code(input.baseSha.slice(0, 12))} and adds a repair for their clash.`,
  );
  lines.push('');
  lines.push(`Repair: ${cleanText(input.summary, 300)}`);
  if (input.files.length > 0) lines.push(`Files: ${fileList(input.files)}`);
  lines.push('');
  lines.push(FOOTER);
  lines.push('');
  return lines.join('\n');
}
