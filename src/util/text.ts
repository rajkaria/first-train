import { createHash } from 'node:crypto';

export function shortHash(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12);
}

export function cleanRunId(run: string): string {
  return run.replace(/[^A-Za-z0-9._-]/g, '');
}

export function withRunLine(message: string, run: string): string {
  const body = message.trimEnd();
  return `${body}\n\nFirst-Train-Run: ${cleanRunId(run)}`;
}

export function byText(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function trimTrailingSlashes(text: string): string {
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 0x2f) end -= 1;
  return text.slice(0, end);
}

function validNamePart(part: string): boolean {
  if (part.length === 0) return false;
  for (let i = 0; i < part.length; i += 1) {
    const code = part.charCodeAt(i);
    const alpha = (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    if (!alpha && code !== 46 && code !== 95 && code !== 45) return false;
  }
  return true;
}

export function repoFromAddress(value: string): string | null {
  let text = value.trim();
  if (text.length === 0) return null;
  if (text.slice(0, 7).toLowerCase() === 'file://') return null;
  const schemeAt = text.indexOf('://');
  if (schemeAt !== -1) {
    try {
      const parsed = new URL(text);
      if (parsed.protocol === 'file:') return null;
      text = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    const colon = text.indexOf(':');
    if (colon === -1) return null;
    const slash = text.indexOf('/');
    if (slash !== -1 && slash < colon) return null;
    text = text.slice(colon + 1);
  }
  text = trimTrailingSlashes(text);
  let begin = 0;
  while (begin < text.length && text.charCodeAt(begin) === 0x2f) begin += 1;
  text = text.slice(begin);
  if (text.endsWith('.git')) text = text.slice(0, -4);
  let end = text.length;
  let name: string | null = null;
  while (end > 0) {
    while (end > 0 && text.charCodeAt(end - 1) === 0x2f) end -= 1;
    if (end === 0) return null;
    const stop = end;
    while (end > 0 && text.charCodeAt(end - 1) !== 0x2f) end -= 1;
    const part = text.slice(end, stop);
    if (name === null) {
      name = part;
    } else {
      if (!validNamePart(part) || !validNamePart(name)) return null;
      return `${part}/${name}`;
    }
  }
  return null;
}

function isControl(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

export function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    if (isControl(text.charCodeAt(i))) return true;
  }
  return false;
}

function escapeEnd(text: string, start: number): number {
  const next = text.charCodeAt(start);
  if (next === 0x5d) {
    let i = start + 1;
    while (i < text.length) {
      const code = text.charCodeAt(i);
      if (code === 0x07) return i + 1;
      if (code === 0x1b) {
        return text.charCodeAt(i + 1) === 0x5c ? i + 2 : i;
      }
      i += 1;
    }
    return i;
  }
  if (next === 0x5b) {
    let i = start + 1;
    while (i < text.length) {
      const code = text.charCodeAt(i);
      if (code >= 0x40 && code <= 0x7e) return i + 1;
      if (code < 0x20 || code > 0x7e) return start;
      i += 1;
    }
    return i;
  }
  if ((next >= 0x40 && next <= 0x5a) || (next >= 0x5c && next <= 0x5f)) {
    return start + 1;
  }
  return start;
}

export function stripControl(text: string, replacement = ''): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code === 0x1b) {
      i = escapeEnd(text, i + 1);
      continue;
    }
    out += isControl(code) ? replacement : text[i];
    i += 1;
  }
  return out;
}

export function quietForGitHub(text: string): string {
  let out = text.replace(/https?:\/\/(?:www\.)?github\.com/g, '');
  out = out.replace(/(^|[^A-Za-z0-9_.\-/])@/g, '$1');
  out = out.replace(/\bGH-(?=\d+)/gi, '');
  out = out.replace(/([A-Za-z0-9_/.-])#(\d+)/g, '$1 $2');
  out = out.replace(/#(\d+)/g, '$1');
  return out;
}

export function shorten(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  if (max <= 3) return '...'.slice(0, max);
  return `${line.slice(0, max - 3)}...`;
}

export function joinWithAnd(items: readonly string[], oxford = false): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  const comma = oxford ? ',' : '';
  return `${items.slice(0, -1).join(', ')}${comma} and ${items[items.length - 1]}`;
}

export function replaceSideNames(text: string, a: string, b: string): string {
  if (text === '' || a === '' || b === '') return text;
  const name = (side: string): string => (side.toUpperCase() === 'A' ? a : b);
  let out = text.replace(
    /\b(?:PRs?|pull requests?)\s+(A|B)\s+and\s+(A|B)\b/gi,
    (_match: string, first: string, second: string) => `${name(first)} and ${name(second)}`,
  );
  out = out.replace(/\b(?:PR|pull request)\s+(A|B)\b/gi, (_match: string, side: string) => name(side));
  return out;
}

export function escapeMarkdown(text: string): string {
  const escaped = text
    .replace(/\\/g, '\\\\')
    .replace(/([`*_[\]<>|@~])/g, '\\$1');
  const lines = escaped.split('\n').map((line) => {
    const withDigits = line.replace(/#(?=\d)/g, '\\#');
    return withDigits.startsWith('#') ? `\\${withDigits}` : withDigits;
  });
  return lines.join('\n').replace(/\]\(/g, ']\\(');
}
