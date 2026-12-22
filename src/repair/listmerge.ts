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

function mergeConflict(
  a: readonly string[],
  common: readonly string[],
  b: readonly string[],
): string[] | null {
  if (!sideIsLists(a, common) || !sideIsLists(b, common)) return null;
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
  return [...a, ...keptB];
}

export function mergeLists(text: string): string | null {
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
    if (i >= lines.length || isStart(lines[i]!)) return null;

    const common: string[] = [];
    if (isOursBase(lines[i]!)) {
      i += 1;
      while (i < lines.length && !isSeparator(lines[i]!) && !isStart(lines[i]!)) {
        common.push(lines[i]!);
        i += 1;
      }
    }
    if (i >= lines.length || !isSeparator(lines[i]!)) return null;
    i += 1;

    const b: string[] = [];
    while (i < lines.length && !isTheirs(lines[i]!) && !isStart(lines[i]!)) {
      b.push(lines[i]!);
      i += 1;
    }
    if (i >= lines.length || !isTheirs(lines[i]!)) return null;
    i += 1;

    const merged = mergeConflict(a, common, b);
    if (merged === null) return null;
    out.push(...merged);
  }
  return out.join('\n');
}

export function canMergeLists(path: string): boolean {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? '';
  const lower = base.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.mdx') || lower.endsWith('.markdown')) return true;
  return base.toUpperCase().startsWith('CHANGELOG');
}
