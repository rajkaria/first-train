export type ListMergeResult = { ok: true; text: string } | { ok: false; reason: string };

function isStart(line: string): boolean {
  return line.startsWith('<<<<<<< ');
}

function isOursBase(line: string): boolean {
  return line.startsWith('||||||| ');
}

function isSeparator(line: string): boolean {
  return line === '=======';
}

function isTheirs(line: string): boolean {
  return line.startsWith('>>>>>>> ');
}

function countLines(lines: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) {
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return counts;
}

function isListItem(line: string): boolean {
  return /^[ \t]*[-*] /.test(line);
}

function isIndented(line: string): boolean {
  return /^[ \t]+/.test(line) && line.trim() !== '';
}

function sideIsLists(side: readonly string[], common: readonly string[]): boolean {
  const remaining = countLines(common);
  let inList = false;
  for (const line of side) {
    const left = remaining.get(line) ?? 0;
    if (left > 0) {
      remaining.set(line, left - 1);
      if (line.trim() !== '') {
        if (isListItem(line)) inList = true;
        else if (!isIndented(line)) inList = false;
      }
      continue;
    }
    if (line.trim() === '') continue;
    if (isListItem(line)) {
      inList = true;
      continue;
    }
    if (isIndented(line) && inList) continue;
    return false;
  }
  for (const count of remaining.values()) {
    if (count > 0) return false;
  }
  return true;
}

function addedLines(side: readonly string[], common: readonly string[]): string[] {
  const remaining = countLines(common);
  const out: string[] = [];
  for (const line of side) {
    const left = remaining.get(line) ?? 0;
    if (left > 0) {
      remaining.set(line, left - 1);
      continue;
    }
    if (line.trim() !== '') out.push(line);
  }
  return out;
}

function firstLink(line: string): string {
  const markdown = /\]\(\s*([^)\s]+)[^)]*\)/.exec(line);
  if (markdown !== null) return markdown[1]!.trim();
  const bare = /(https?:\/\/[^\s)\]>]+)/i.exec(line);
  return bare === null ? '' : bare[1]!.trim();
}

function firstBracket(line: string): string {
  const match = /\[([^\]]+)\]/.exec(line);
  return match === null ? '' : match[1]!.trim();
}

function wordsOf(line: string): Map<string, number> {
  const withoutLinks = line
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b(?:pull request|pr)\s*#?\d+\b/gi, ' ')
    .replace(/#\d+/g, ' ')
    .replace(/\b\d+\b/g, ' ');
  const words = withoutLinks
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((word) => word !== '');
  return countLines(words);
}

function sharedWords(a: string, b: string): boolean {
  const left = wordsOf(a);
  const right = wordsOf(b);
  let totalLeft = 0;
  let totalRight = 0;
  let shared = 0;
  for (const count of left.values()) totalLeft += count;
  for (const count of right.values()) totalRight += count;
  const total = Math.max(totalLeft, totalRight);
  if (total === 0) return false;
  for (const [word, count] of left) {
    shared += Math.min(count, right.get(word) ?? 0);
  }
  return shared / total >= 0.85;
}

function nearlySame(a: string, b: string): boolean {
  if (a.trim() === b.trim()) return false;
  const linkA = firstLink(a);
  if (linkA !== '' && linkA === firstLink(b)) return true;
  const bracketA = firstBracket(a).toLowerCase();
  if (bracketA !== '' && bracketA === firstBracket(b).toLowerCase()) return true;
  return sharedWords(a, b);
}

function mergeConflict(
  a: readonly string[],
  common: readonly string[],
  b: readonly string[],
): ListMergeResult {
  if (!sideIsLists(a, common) || !sideIsLists(b, common)) {
    return { ok: false, reason: 'the conflict is not a list' };
  }
  const addedA = addedLines(a, common);
  const addedB = addedLines(b, common);
  for (const left of addedA) {
    for (const right of addedB) {
      if (nearlySame(left, right)) {
        return { ok: false, reason: `both add nearly the same entry: ${left.trim()} / ${right.trim()}` };
      }
    }
  }
  const remainingA = countLines(a);
  const keptB: string[] = [];
  for (const line of b) {
    const left = remainingA.get(line) ?? 0;
    if (left > 0) {
      remainingA.set(line, left - 1);
    } else {
      keptB.push(line);
    }
  }
  return { ok: true, text: [...a, ...keptB].join('\n') };
}

export function mergeLists(text: string): ListMergeResult {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!isStart(line)) {
      out.push(line);
      i += 1;
      continue;
    }
    i += 1;
    const a: string[] = [];
    while (
      i < lines.length &&
      !isOursBase(lines[i]!) &&
      !isSeparator(lines[i]!) &&
      !isStart(lines[i]!)
    ) {
      a.push(lines[i]!);
      i += 1;
    }
    if (i >= lines.length || isStart(lines[i]!)) {
      return { ok: false, reason: 'could not read the conflict markers' };
    }

    const common: string[] = [];
    if (isOursBase(lines[i]!)) {
      i += 1;
      while (i < lines.length && !isSeparator(lines[i]!) && !isStart(lines[i]!)) {
        common.push(lines[i]!);
        i += 1;
      }
    }
    if (i >= lines.length || !isSeparator(lines[i]!)) {
      return { ok: false, reason: 'could not read the conflict markers' };
    }
    i += 1;

    const b: string[] = [];
    while (i < lines.length && !isTheirs(lines[i]!) && !isStart(lines[i]!)) {
      b.push(lines[i]!);
      i += 1;
    }
    if (i >= lines.length || !isTheirs(lines[i]!)) {
      return { ok: false, reason: 'could not read the conflict markers' };
    }
    i += 1;

    const merged = mergeConflict(a, common, b);
    if (!merged.ok) return merged;
    out.push(...merged.text.split('\n'));
  }
  return { ok: true, text: out.join('\n') };
}

export function canMergeLists(path: string): boolean {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? '';
  const lower = base.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.mdx') || lower.endsWith('.markdown')) return true;
  return base.toUpperCase().startsWith('CHANGELOG');
}
