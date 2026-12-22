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

function ignoredTestLine(line: string): boolean {
  if (line === '') return true;
  if (!/[\p{L}\p{N}]/u.test(line)) return true;
  if (/^import\b/.test(line)) return true;
  if (/^export\b.*\bfrom\b/.test(line)) return true;
  return /\brequire\s*\(/.test(line);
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

  const testPaths = new Set<string>();
  for (const path of [...input.clash.allowed, ...clashing, ...changedMap.keys()]) {
    if (isTestFile(path)) testPaths.add(path);
  }
  for (const path of testPaths) {
    const afterCounts = lineCounts((await afterText(path)) ?? '');
    const baseCounts = lineCounts((await input.sides.base(path)) ?? '');
    for (const side of ['a', 'b'] as const) {
      const sideCounts = lineCounts((await input.sides[side](path)) ?? '');
      for (const [line, count] of sideCounts) {
        if (count <= (baseCounts.get(line) ?? 0)) continue;
        if (ignoredTestLine(line)) continue;
        if ((afterCounts.get(line) ?? 0) < count) {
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
  for (const path of clashing) {
    const afterCounts = lineCounts((await afterText(path)) ?? '');
    const baseCounts = lineCounts((await input.sides.base(path)) ?? '');
    for (const side of ['a', 'b'] as const) {
      const sideCounts = lineCounts((await input.sides[side](path)) ?? '');
      for (const [line, count] of sideCounts) {
        const base = baseCounts.get(line) ?? 0;
        const extra = count - base;
        if (extra <= 0) continue;
        totals[side] += extra;
        const afterExtra = Math.max(0, (afterCounts.get(line) ?? 0) - base);
        stills[side] += Math.min(extra, afterExtra);
      }
    }
  }
  const kept = {
    a: totals.a === 0 ? 1 : stills.a / totals.a,
    b: totals.b === 0 ? 1 : stills.b / totals.b,
  };
  if (kept.a < 0.5) {
    add('one-side-dropped', clashing[0] ?? '', `A kept ${kept.a.toFixed(2)} of its added lines`);
  }
  if (kept.b < 0.5) {
    add('one-side-dropped', clashing[0] ?? '', `B kept ${kept.b.toFixed(2)} of its added lines`);
  }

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
