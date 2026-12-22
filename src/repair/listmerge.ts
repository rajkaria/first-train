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
  let index = 0;
  while (index < line.length && (line[index] === ' ' || line[index] === '\t')) index += 1;
  const ch = line[index];
  return (ch === '-' || ch === '*') && line[index + 1] === ' ';
}

function isIndented(line: string): boolean {
  const first = line[0];
  return (first === ' ' || first === '\t') && line.trim() !== '';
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

function isSpaceCode(code: number): boolean {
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

function isSpaceChar(ch: string): boolean {
  return ch !== '' && isSpaceCode(ch.charCodeAt(0));
}

function isDigit(ch: string): boolean {
  return ch !== '' && ch >= '0' && ch <= '9';
}

function isWordCode(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function nextHttp(lower: string, from: number): { at: number; prefix: number } {
  let at = lower.indexOf('http', from);
  while (at !== -1) {
    const prefix = lower.startsWith('https://', at) ? 8 : lower.startsWith('http://', at) ? 7 : 0;
    if (prefix > 0) return { at, prefix };
    at = lower.indexOf('http', at + 1);
  }
  return { at: -1, prefix: 0 };
}

function findBareLink(line: string): string {
  const lower = line.toLowerCase();
  let from = 0;
  while (from < line.length) {
    const found = nextHttp(lower, from);
    if (found.at === -1) return '';
    let end = found.at + found.prefix;
    while (end < line.length) {
      const ch = line[end]!;
      if (isSpaceChar(ch) || ch === ')' || ch === ']' || ch === '>') break;
      end += 1;
    }
    if (end > found.at + found.prefix) return line.slice(found.at, end).trim();
    from = found.at + found.prefix;
  }
  return '';
}

function firstLink(line: string): string {
  let from = 0;
  while (from < line.length) {
    const open = line.indexOf('](', from);
    if (open === -1) break;
    const close = line.indexOf(')', open + 2);
    if (close === -1) break;
    let start = open + 2;
    while (start < close && isSpaceChar(line[start]!)) start += 1;
    let end = start;
    while (end < close && !isSpaceChar(line[end]!)) end += 1;
    if (end > start) return line.slice(start, end).trim();
    from = close + 1;
  }
  return findBareLink(line);
}

function firstBracket(line: string): string {
  let from = 0;
  while (from < line.length) {
    const open = line.indexOf('[', from);
    if (open === -1) return '';
    const close = line.indexOf(']', open + 1);
    if (close === -1) return '';
    if (close > open + 1) return line.slice(open + 1, close).trim();
    from = close + 1;
  }
  return '';
}

function stripMarkdownLinks(line: string): string {
  const parts: string[] = [];
  let plainStart = 0;
  let index = 0;
  while (index < line.length) {
    const ch = line[index]!;
    const open = ch === '[' ? index : ch === '!' && line[index + 1] === '[' ? index + 1 : -1;
    if (open === -1) {
      index += 1;
      continue;
    }
    const close = line.indexOf(']', open + 1);
    if (close === -1) break;
    if (line[close + 1] !== '(') {
      index = close + 1;
      continue;
    }
    const closeParen = line.indexOf(')', close + 2);
    if (closeParen === -1) break;
    parts.push(line.slice(plainStart, index), line.slice(open + 1, close));
    index = closeParen + 1;
    plainStart = index;
  }
  parts.push(line.slice(plainStart));
  return parts.join('');
}

function stripUrls(text: string): string {
  const lower = text.toLowerCase();
  const parts: string[] = [];
  let plainStart = 0;
  let from = 0;
  while (from < text.length) {
    const found = nextHttp(lower, from);
    if (found.at === -1) break;
    parts.push(text.slice(plainStart, found.at), ' ');
    let end = found.at + found.prefix;
    while (end < text.length && !isSpaceChar(text[end]!)) end += 1;
    from = end;
    plainStart = from;
  }
  parts.push(text.slice(plainStart));
  return parts.join('');
}

function stripPrNumbers(text: string): string {
  const lower = text.toLowerCase();
  const parts: string[] = [];
  let plainStart = 0;
  let index = 0;
  while (index < text.length) {
    const before = index === 0 ? 0 : text.charCodeAt(index - 1);
    const atWord = index === 0 || !isWordCode(before);
    if (atWord) {
      const afterPhrase = lower.startsWith('pull request', index)
        ? index + 12
        : lower.startsWith('pr', index)
          ? index + 2
          : -1;
      if (afterPhrase !== -1) {
        let cursor = afterPhrase;
        while (cursor < text.length && isSpaceChar(text[cursor]!)) cursor += 1;
        if (text[cursor] === '#') cursor += 1;
        const digitsStart = cursor;
        while (cursor < text.length && isDigit(text[cursor]!)) cursor += 1;
        const boundary = cursor >= text.length || !isWordCode(text.charCodeAt(cursor));
        if (cursor > digitsStart && boundary) {
          parts.push(text.slice(plainStart, index), ' ');
          index = cursor;
          plainStart = index;
          continue;
        }
      }
    }
    index += 1;
  }
  parts.push(text.slice(plainStart));
  return parts.join('');
}

function stripHashNumbers(text: string): string {
  const parts: string[] = [];
  let plainStart = 0;
  let index = 0;
  while (index < text.length) {
    if (text[index] === '#') {
      let cursor = index + 1;
      while (cursor < text.length && isDigit(text[cursor]!)) cursor += 1;
      if (cursor > index + 1) {
        parts.push(text.slice(plainStart, index), ' ');
        index = cursor;
        plainStart = index;
        continue;
      }
    }
    index += 1;
  }
  parts.push(text.slice(plainStart));
  return parts.join('');
}

function stripNumbers(text: string): string {
  const parts: string[] = [];
  let plainStart = 0;
  let index = 0;
  while (index < text.length) {
    const ch = text[index]!;
    if (isDigit(ch)) {
      const before = index === 0 ? 0 : text.charCodeAt(index - 1);
      if (index === 0 || !isWordCode(before)) {
        let cursor = index;
        while (cursor < text.length && isDigit(text[cursor]!)) cursor += 1;
        const boundary = cursor >= text.length || !isWordCode(text.charCodeAt(cursor));
        if (boundary) {
          parts.push(text.slice(plainStart, index), ' ');
          index = cursor;
          plainStart = index;
          continue;
        }
      }
    }
    index += 1;
  }
  parts.push(text.slice(plainStart));
  return parts.join('');
}

function isWordLetter(ch: string): boolean {
  const code = ch.codePointAt(0)!;
  if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) return true;
  if (code < 128) return false;
  return /[\p{L}\p{N}]/u.test(ch);
}

function wordsOf(text: string): string[] {
  const lower = text.toLowerCase();
  const words: string[] = [];
  let current: string[] = [];
  for (const ch of lower) {
    if (isWordLetter(ch)) {
      current.push(ch);
    } else if (current.length > 0) {
      words.push(current.join(''));
      current = [];
    }
  }
  if (current.length > 0) words.push(current.join(''));
  return words;
}

function stripWords(line: string): string[] {
  const noLinks = stripMarkdownLinks(line);
  const noUrls = stripUrls(noLinks);
  const noPr = stripPrNumbers(noUrls);
  const noHashes = stripHashNumbers(noPr);
  return wordsOf(stripNumbers(noHashes));
}

function sharedWords(a: string, b: string): boolean {
  const left = countLines(stripWords(a));
  const right = countLines(stripWords(b));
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
