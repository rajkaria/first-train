import { createHash } from 'node:crypto';

export function shortHash(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12);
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
