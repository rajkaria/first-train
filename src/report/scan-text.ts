import type { ScanResult } from '../types.js';
import { shorten } from '../util/text.js';

export interface ScanTextOptions {
  colour?: boolean;
}

export function cleanTitle(text: string): string {
  let out = text
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '');
  out = out.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ');
  out = out.replace(/\s+/g, ' ').trim();
  return shorten(out, 60);
}

export function scanText(result: ScanResult, options?: ScanTextOptions): string {
  const colour = options?.colour === true;
  const bold = (text: string): string => (colour ? `\x1b[1m${text}\x1b[0m` : text);
  const lines: string[] = [];
  const titles = new Map<number, string>();
  for (const pull of result.ready) titles.set(pull.number, cleanTitle(pull.title));

  lines.push(bold(`${result.ready.length} pull requests in ${result.repo} look ready to merge.`));

  const clashMap = new Map<number, { count: number; with: number[] }>();
  function addClash(from: number, to: number): void {
    const entry = clashMap.get(from) ?? { count: 0, with: [] };
    entry.count += 1;
    entry.with.push(to);
    clashMap.set(from, entry);
  }
  for (const clash of result.clashes) {
    addClash(clash.a, clash.b);
    addClash(clash.b, clash.a);
  }

  if (clashMap.size === 0) {
    lines.push('None of them clash.');
  } else {
    lines.push(`${clashMap.size} of them clash with at least one other.`);
    const entries = [...clashMap.entries()].sort(
      (x, y) => y[1].count - x[1].count || x[0] - y[0],
    );
    for (const [number, entry] of entries.slice(0, 15)) {
      const others = [...entry.with].sort((a, b) => a - b).map((n) => `#${n}`).join(', ');
      const title = titles.get(number) ?? '';
      lines.push(`#${number}  ${entry.count} clashes  ${title}  clashes with ${others}`);
    }
    if (entries.length > 15) {
      lines.push(`... and ${entries.length - 15} more.`);
    }
  }

  lines.push(bold(`${result.train.length} can land together:`));
  if (result.train.length === 0) {
    lines.push('None.');
  } else {
    lines.push(result.train.map((number) => `#${number}`).join(', '));
  }

  lines.push(
    `Read ${result.read} of ${result.open} open. Tested ${result.pairsTested} pairs. Base ${result.baseSha.slice(0, 7)}. No code from the pull requests was run.`,
  );

  return `${lines.join('\n')}\n`;
}
