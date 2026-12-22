import { createHash } from 'node:crypto';

export function shortHash(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12);
}

export function quietForGitHub(text: string): string {
  let out = text.replace(/https?:\/\/github\.com/g, '');
  out = out.replace(/(^|[\s(])@([A-Za-z0-9-]+)/g, '$1$2');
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
