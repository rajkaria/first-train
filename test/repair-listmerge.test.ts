import { describe, expect, it } from 'vitest';
import { canMergeLists, mergeLists } from '../src/repair/listmerge.js';

function conflict(left: string[], base: string[], right: string[]): string {
  return ['<<<<<<< A', ...left, '||||||| base', ...base, '=======', ...right, '>>>>>>> B', ''].join('\n');
}

function merged(text: string): string {
  const result = mergeLists(text);
  if (!result.ok) throw new Error(result.reason);
  return result.text;
}

describe('mergeLists', () => {
  it('keeps two changelog lines from both sides', () => {
    const text = `# Changelog\n${conflict(['- Added A'], [], ['- Added B'])}`;
    expect(merged(text)).toBe(['# Changelog', '- Added A', '- Added B', ''].join('\n'));
  });

  it('keeps a common part both sides still contain', () => {
    const text = conflict(['# Changelog', '- Added A'], ['# Changelog'], ['# Changelog', '- Added B']);
    expect(merged(text)).toBe(['# Changelog', '- Added A', '- Added B', ''].join('\n'));
  });

  it('refuses when prose changed and gives the reason', () => {
    const text = conflict(['Hello there'], [], ['Hi there']);
    const result = mergeLists(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('not a list');
  });

  it('keeps the same line from both sides only once', () => {
    const text = conflict(['- same line'], [], ['- same line']);
    expect(merged(text)).toBe(['- same line', ''].join('\n'));
  });

  it('allows indented continuation lines', () => {
    const text = conflict(['- item A', '  more about A'], [], ['- item B']);
    expect(merged(text)).toBe(
      ['- item A', '  more about A', '- item B', ''].join('\n'),
    );
  });

  it('refuses two lines with the same first link target', () => {
    const text = conflict(
      ['- [Tool](https://example.test/same) added'],
      [],
      ['- [Other](https://example.test/same) shipped'],
    );
    const result = mergeLists(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('both add nearly the same entry: ');
  });

  it('refuses two lines with the same text in the first brackets', () => {
    const text = conflict(
      ['- [AllSwap Multichain Address Validator](https://example.test/one)'],
      [],
      ['- [AllSwap Multichain Address Validator](https://example.test/two)'],
    );
    const result = mergeLists(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('both add nearly the same entry: ');
  });

  it('handles a long line of spaces, brackets or dashes quickly', () => {
    const lines = [
      `- a${' '.repeat(100_000)}b`,
      `- ${'['.repeat(100_000)}x`,
      `- ${'-'.repeat(100_000)}`,
    ];
    for (const line of lines) {
      const text = conflict([line], [], ['- other']);
      const started = Date.now();
      const result = mergeLists(text);
      expect(result.ok).toBe(true);
      expect(Date.now() - started).toBeLessThan(100);
    }
  });

  it('refuses two lines that share at least 85 percent of their words', () => {
    const text = conflict(
      ['- Add support for the new widget loader today'],
      [],
      ['- Add support for the new widget adapter today'],
    );
    const result = mergeLists(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('both add nearly the same entry: ');
  });
});

describe('canMergeLists', () => {
  it('accepts markdown and changelog names only', () => {
    for (const path of ['CHANGELOG.md', 'docs/NOTES.md', 'page.mdx', 'a.markdown', 'CHANGELOG']) {
      expect(canMergeLists(path)).toBe(true);
    }
    for (const path of ['src/app.ts', 'README.txt']) {
      expect(canMergeLists(path)).toBe(false);
    }
  });
});
