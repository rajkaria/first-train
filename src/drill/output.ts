import type { ComparisonLine } from './compare.js';
import { effectsText, type WorldCounts } from './world.js';

export const OFFLINE_LINE =
  'Offline: GitHub, the checks, SonarQube and the models are stand-ins. Git, the ledger, the workflow and the restarts are the real code.';

export interface KillRow {
  point: string;
  killed: boolean;
  resumedAt: string;
  effects: WorldCounts;
  effectTotal: number;
}

export function verdictText(ok: boolean): string {
  return ok
    ? 'The drill passed: every kill resumed and nothing was done twice.'
    : 'The drill failed: one or more checks said NOT OK.';
}

function tableLines(kills: readonly KillRow[]): string[] {
  const header = ['Point', 'Killed', 'Resumed at', 'Effects so far'];
  const rows = kills.map((row) => [
    row.point,
    'killed',
    `resumed at ${row.resumedAt}`,
    effectsText(row.effects),
  ]);
  const widths = header.map((title, index) =>
    Math.max(title.length, ...rows.map((row) => row[index]!.length)),
  );
  const format = (cells: readonly string[]): string =>
    cells.map((cell, index) => cell.padEnd(widths[index]!)).join('  ').trimEnd();
  return [
    format(header),
    widths.map((width) => '-'.repeat(width)).join('  '),
    ...rows.map(format),
  ];
}

export function renderLines(
  kills: readonly KillRow[],
  comparisons: readonly ComparisonLine[],
  ok: boolean,
  keptRoot: string | null,
): string[] {
  const lines = [
    'First Train drill: pull the plug at any moment, start again, and nothing is done twice.',
    OFFLINE_LINE,
    '',
    ...tableLines(kills),
    '',
    'Check against the control:',
    ...comparisons.map(
      (line) => `${line.name}: ${line.ok ? 'ok' : 'NOT OK'}${line.detail === undefined ? '' : ` (${line.detail})`}`,
    ),
    '',
    verdictText(ok),
  ];
  if (keptRoot !== null) lines.push(`Kept temp folder: ${keptRoot}`);
  return lines;
}
