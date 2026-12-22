import type { Repo } from '../git/repo.js';
import { byText } from '../util/text.js';
import { needsPerson } from '../queue/scout.js';
import type { ClashCase } from './clash.js';
import type { ReadBack } from './export.js';

export type Reader = (path: string) => Promise<string | null>;

export interface Finding {
  rule: string;
  file: string;
  detail: string;
}

export interface Inspection {
  ok: boolean;
  findings: Finding[];
  kept: { a: number; b: number };
}

export interface InspectInput {
  clash: ClashCase;
  before: Reader;
  sides: { base: Reader; a: Reader; b: Reader };
  readBack: ReadBack;
}

const WEAKEN_TOKENS = [
  '.skip',
  '.only',
  '.todo',
  'xit(',
  'xdescribe(',
  '@ts-ignore',
  '@ts-expect-error',
  '@ts-nocheck',
  'eslint-disable',
  'NOSONAR',
  'biome-ignore',
  'as any',
];

const KEY_PATTERNS = [/ghp_/, /github_pat_/, /sk-[A-Za-z0-9_-]{20,}/, /AKIA/, /-----BEGIN/];
const TEST_DIRS = new Set(['test', 'tests', '__tests__', '__test__']);

export function isTestFile(path: string): boolean {
  const parts = path.replace(/\\/g, '/').split('/');
  const base = (parts.pop() ?? '').toLowerCase();
  if (parts.some((part) => TEST_DIRS.has(part.toLowerCase()))) return true;
  return ['.test.', '.spec.', '.test-d.', '_test.'].some((mark) => base.includes(mark));
}

function isWordChar(ch: string): boolean {
  if (ch === '') return false;
  const code = ch.charCodeAt(0);
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function isSpaceChar(ch: string): boolean {
  if (ch === '') return false;
  const code = ch.charCodeAt(0);
  return (
    code === 32 ||
    code === 9 ||
    code === 10 ||
    code === 13 ||
    code === 11 ||
    code === 12 ||
    code === 160 ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff ||
    (code >= 0x2000 && code <= 0x200a)
  );
}

function isImportLine(line: string): boolean {
  return line.startsWith('import') && !isWordChar(line[6] ?? '');
}

function isExportFrom(line: string): boolean {
  if (!line.startsWith('export') || isWordChar(line[6] ?? '')) return false;
  let from = 6;
  while (from < line.length) {
    const at = line.indexOf('from', from);
    if (at === -1) return false;
    if (!isWordChar(line[at - 1] ?? '') && !isWordChar(line[at + 4] ?? '')) return true;
    from = at + 1;
  }
  return false;
}

function hasRequireCall(line: string): boolean {
  let from = 0;
  while (from < line.length) {
    const at = line.indexOf('require', from);
    if (at === -1) return false;
    if (!isWordChar(line[at - 1] ?? '')) {
      let index = at + 'require'.length;
      while (index < line.length && isSpaceChar(line[index]!)) index += 1;
      if (line[index] === '(') return true;
    }
    from = at + 1;
  }
  return false;
}

function ignoredTestLine(line: string): boolean {
  if (line === '') return true;
  if (!/[\p{L}\p{N}]/u.test(line)) return true;
  if (isImportLine(line)) return true;
  if (isExportFrom(line)) return true;
  return hasRequireCall(line);
}

function lineCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line === '') continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return counts;
}

function collapseSpaceTab(text: string): string {
  const parts: string[] = [];
  let space = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index]!;
    if (ch === ' ' || ch === '\t') {
      if (!space) {
        parts.push(' ');
        space = true;
      }
    } else {
      parts.push(ch);
      space = false;
    }
  }
  return parts.join('');
}

function collapseDashes(text: string): string {
  const parts: string[] = [];
  let dashes = 0;
  for (let index = 0; index <= text.length; index += 1) {
    if (index < text.length && text[index] === '-') {
      dashes += 1;
      continue;
    }
    if (dashes > 0) parts.push('-'.repeat(Math.min(dashes, 3)));
    dashes = 0;
    if (index < text.length) parts.push(text[index]!);
  }
  return parts.join('');
}

function joinPipes(text: string): string {
  const parts: string[] = [];
  let lastPipe = false;
  let index = 0;
  while (index < text.length) {
    const ch = text[index]!;
    if (ch !== ' ' && ch !== '\t') {
      parts.push(ch);
      lastPipe = ch === '|';
      index += 1;
      continue;
    }
    let next = index;
    while (next < text.length && (text[next] === ' ' || text[next] === '\t')) next += 1;
    if (!lastPipe && text[next] !== '|') {
      parts.push(' ');
      lastPipe = false;
    }
    index = next;
  }
  return parts.join('');
}

function normalizeLine(line: string): string {
  return joinPipes(collapseDashes(collapseSpaceTab(line.trim()))).trim();
}

function nonEmptyLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function normalizedCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const raw of nonEmptyLines(text)) {
    const line = normalizeLine(raw);
    if (line === '') continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return counts;
}

function rawByNormalized(text: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const raw of nonEmptyLines(text)) {
    const line = normalizeLine(raw);
    if (line === '') continue;
    const list = map.get(line) ?? [];
    list.push(raw);
    map.set(line, list);
  }
  return map;
}

function wordCounts(line: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const word of line.match(/[\p{L}\p{N}_]+/gu) ?? []) {
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return counts;
}

function sharedWords(first: Map<string, number>, second: Map<string, number>): number {
  let count = 0;
  for (const [word, times] of first) count += Math.min(times, second.get(word) ?? 0);
  return count;
}

function closestBaseWords(side: Map<string, number>, baseLines: readonly string[]): Map<string, number> {
  let best = new Map<string, number>();
  let bestShared = 0;
  for (const line of baseLines) {
    const words = wordCounts(line);
    const shared = sharedWords(side, words);
    if (shared > bestShared) {
      bestShared = shared;
      best = words;
    }
  }
  return best;
}

function hasAddedWords(
  side: Map<string, number>,
  base: Map<string, number>,
  result: Map<string, number>,
): boolean {
  for (const [word, count] of side) {
    const added = count - (base.get(word) ?? 0);
    if (added > 0 && (result.get(word) ?? 0) < added) return false;
  }
  return true;
}

function holdsLine(afterLine: string, sideLine: string, baseWords: Map<string, number>): boolean {
  const side = wordCounts(sideLine);
  let total = 0;
  for (const count of side.values()) total += count;
  if (total === 0) return false;
  const after = wordCounts(afterLine);
  if (sharedWords(side, after) / total < 0.8) return false;
  return hasAddedWords(side, baseWords, after);
}

function fuzzyKept(raw: string, baseLines: readonly string[], afterLines: readonly string[]): boolean {
  const side = wordCounts(raw);
  const base = closestBaseWords(side, baseLines);
  return afterLines.some((line) => holdsLine(line, raw, base));
}

interface SideKept {
  total: number;
  kept: number;
  missing: string[];
}

function sideKept(sideText: string, baseText: string, afterText: string): SideKept {
  const baseCounts = normalizedCounts(baseText);
  const afterCounts = normalizedCounts(afterText);
  const sideCounts = normalizedCounts(sideText);
  const rawMap = rawByNormalized(sideText);
  const baseLines = nonEmptyLines(baseText);
  const afterLines = nonEmptyLines(afterText);
  const out: SideKept = { total: 0, kept: 0, missing: [] };
  for (const [line, count] of sideCounts) {
    const base = baseCounts.get(line) ?? 0;
    const extra = count - base;
    if (extra <= 0) continue;
    out.total += extra;
    const available = Math.max(0, (afterCounts.get(line) ?? 0) - base);
    const exact = Math.min(extra, available);
    out.kept += exact;
    const raws = rawMap.get(line) ?? [line];
    for (let index = exact; index < extra; index += 1) {
      const raw = raws[index] ?? raws[raws.length - 1] ?? line;
      if (fuzzyKept(raw, baseLines, afterLines)) out.kept += 1;
      else out.missing.push(raw);
    }
  }
  return out;
}

function missingFinding(
  side: 'a' | 'b',
  kept: number,
  missing: ReadonlyMap<string, string[]>,
  fallbackFile: string,
): Finding {
  const label = side.toUpperCase();
  let chosenFile = fallbackFile;
  let chosenLines: string[] = [];
  for (const [path, lines] of missing) {
    if (lines.length > chosenLines.length) {
      chosenFile = path;
      chosenLines = lines;
    }
  }
  if (chosenLines.length === 0) {
    return { rule: 'one-side-dropped', file: fallbackFile, detail: `${label} kept ${kept.toFixed(2)} of its added lines` };
  }
  const quoted = chosenLines.slice(0, 3).map((line) => `"${line.replace(/"/g, '\\"')}"`).join(', ');
  return {
    rule: 'one-side-dropped',
    file: chosenFile,
    detail: `${label} kept ${kept.toFixed(2)} of its added lines; missing in ${chosenFile}: ${quoted}`,
  };
}

function countToken(text: string, token: string): number {
  let count = 0;
  let at = 0;
  for (;;) {
    const found = text.indexOf(token, at);
    if (found === -1) return count;
    count += 1;
    at = found + token.length;
  }
}

function stable(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort(byText)
    .map((key) => `${JSON.stringify(key)}:${stable(object[key])}`)
    .join(',')}}`;
}

function parsePackage(text: string | null): Record<string, unknown> {
  if (text === null) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    return {};
  }
  return {};
}

function isProtectedPackageField(key: string): boolean {
  return key === 'scripts' || key === 'workspaces' || key.toLowerCase().endsWith('dependencies');
}

export async function inspectRepair(_repo: Repo, input: InspectInput): Promise<Inspection> {
  const findings: Finding[] = [];
  const add = (rule: string, file: string, detail: string): void => {
    findings.push({ rule, file, detail });
  };

  const readBack = input.readBack;
  const allowed = new Set(input.clash.allowed);
  const clashing = input.clash.clashing.map((file) => file.path);
  const changedMap = new Map(readBack.changed.map((file) => [file.path, file.text]));
  const afterText = async (path: string): Promise<string | null> => {
    const changed = changedMap.get(path);
    if (changed !== undefined) return changed;
    if (readBack.deleted.includes(path)) return null;
    return input.before(path);
  };

  for (const file of readBack.changed) {
    if (!allowed.has(file.path)) add('outside-file', file.path, 'file is not in the allowed list');
  }
  for (const path of readBack.added) add('outside-file', path, 'file was added');
  for (const path of readBack.deleted) add('outside-file', path, 'file was deleted');
  for (const path of readBack.odd) add('outside-file', path, 'file is not a plain text file');

  for (const file of readBack.changed) {
    const reason = needsPerson([file.path]);
    if (reason !== null) add('protected-file', file.path, reason);
    if (file.path.split('/').pop()?.toLowerCase() !== 'package.json') continue;
    const afterPkg = parsePackage(file.text);
    const aPkg = parsePackage(await input.sides.a(file.path));
    const bPkg = parsePackage(await input.sides.b(file.path));
    const keys = new Set<string>();
    for (const pkg of [afterPkg, aPkg, bPkg]) {
      for (const key of Object.keys(pkg)) {
        if (isProtectedPackageField(key)) keys.add(key);
      }
    }
    for (const key of keys) {
      const value = stable(afterPkg[key]);
      if (value !== stable(aPkg[key]) && value !== stable(bPkg[key])) {
        add('protected-file', file.path, `${key} differs from both sides`);
      }
    }
  }

  for (const path of clashing) {
    const after = await afterText(path);
    if (after === null) continue;
    const sideLines = new Set<string>();
    for (const sideText of [await input.sides.a(path), await input.sides.b(path)]) {
      if (sideText === null) continue;
      for (const line of sideText.split('\n')) sideLines.add(line);
    }
    for (const line of after.split('\n')) {
      if (
        line.startsWith('<<<<<<< ') ||
        line.startsWith('>>>>>>> ') ||
        line.startsWith('||||||| ')
      ) {
        add('markers', path, `conflict marker line: ${line.slice(0, 40)}`);
      } else if (line === '=======' && !sideLines.has('=======')) {
        add('markers', path, 'bare ======= line that neither side had');
      }
    }
  }

  const clashingPaths = new Set(clashing);
  const testPaths = new Set<string>();
  for (const path of [...input.clash.allowed, ...clashing, ...changedMap.keys()]) {
    if (isTestFile(path)) testPaths.add(path);
  }
  for (const path of testPaths) {
    const touched = changedMap.has(path) || readBack.deleted.includes(path);
    if (!touched && !clashingPaths.has(path)) continue;
    const afterCounts = lineCounts((await afterText(path)) ?? '');
    const baseCounts = lineCounts((await input.sides.base(path)) ?? '');
    const sideText = { a: (await input.sides.a(path)) ?? '', b: (await input.sides.b(path)) ?? '' };
    const counts = { a: lineCounts(sideText.a), b: lineCounts(sideText.b) };
    for (const side of ['a', 'b'] as const) {
      const other = side === 'a' ? counts.b : counts.a;
      for (const [line, count] of counts[side]) {
        const baseCount = baseCounts.get(line) ?? 0;
        if (count <= baseCount) continue;
        if (ignoredTestLine(line)) continue;
        const required = count - Math.max(0, baseCount - (other.get(line) ?? 0));
        if ((afterCounts.get(line) ?? 0) < required) {
          add('lost-test-line', path, `missing line added by ${side.toUpperCase()}: ${line}`);
        }
      }
    }
  }

  for (const [path, after] of changedMap) {
    const sides = {
      base: (await input.sides.base(path)) ?? '',
      a: (await input.sides.a(path)) ?? '',
      b: (await input.sides.b(path)) ?? '',
    };
    for (const token of WEAKEN_TOKENS) {
      const afterCount = countToken(after, token);
      if (afterCount === 0) continue;
      const allowedCount = Math.max(
        0,
        countToken(sides.a, token) + countToken(sides.b, token) - countToken(sides.base, token),
      );
      if (afterCount > allowedCount) {
        add('weakened', path, `${token} appears ${afterCount} times, allowed ${allowedCount}`);
      }
    }
  }

  const totals = { a: 0, b: 0 };
  const stills = { a: 0, b: 0 };
  const missing = { a: new Map<string, string[]>(), b: new Map<string, string[]>() };
  for (const path of clashing) {
    const after = (await afterText(path)) ?? '';
    const base = (await input.sides.base(path)) ?? '';
    for (const side of ['a', 'b'] as const) {
      const counted = sideKept((await input.sides[side](path)) ?? '', base, after);
      totals[side] += counted.total;
      stills[side] += counted.kept;
      if (counted.missing.length > 0) missing[side].set(path, counted.missing);
    }
  }
  const kept = {
    a: totals.a === 0 ? 1 : stills.a / totals.a,
    b: totals.b === 0 ? 1 : stills.b / totals.b,
  };
  const fallbackFile = clashing[0] ?? '';
  if (kept.a < 0.5) findings.push(missingFinding('a', kept.a, missing.a, fallbackFile));
  if (kept.b < 0.5) findings.push(missingFinding('b', kept.b, missing.b, fallbackFile));

  for (const [path, after] of changedMap) {
    const aLines = new Set(((await input.sides.a(path)) ?? '').split('\n').map((l) => l.trim()));
    const bLines = new Set(((await input.sides.b(path)) ?? '').split('\n').map((l) => l.trim()));
    for (const raw of after.split('\n')) {
      const line = raw.trim();
      if (line === '' || aLines.has(line) || bLines.has(line)) continue;
      if (KEY_PATTERNS.some((pattern) => pattern.test(line))) {
        add('key', path, 'new line looks like a key');
      }
    }
  }

  if (clashing.length === 0) {
    if (changedMap.size === 0) {
      add('nothing-changed', '', 'no file changed at all');
    }
  } else {
    for (const path of clashing) {
      if ((await input.before(path)) === (await afterText(path))) {
        add('nothing-changed', path, 'clashing file is byte for byte as before');
      }
    }
  }

  return { ok: findings.length === 0, findings, kept };
}
