import { describe, expect, it } from 'vitest';
import { canMergeLists, mergeLists } from '../src/repair/listmerge.js';

function conflict(left: string[], base: string[], right: string[]): string {
  return ['<<<<<<< A', ...left, '||||||| base', ...base, '=======', ...right, '>>>>>>> B', ''].join('\n');
}

describe('mergeLists', () => {
  it('keeps two changelog lines from both sides', () => {
    const text = `# Changelog\n${conflict(['- Added A'], [], ['- Added B'])}`;
    expect(mergeLists(text)).toBe(['# Changelog', '- Added A', '- Added B', ''].join('\n'));
  });

  it('keeps a common part both sides still contain', () => {
    const text = conflict(['# Changelog', '- Added A'], ['# Changelog'], ['# Changelog', '- Added B']);
    expect(mergeLists(text)).toBe(['# Changelog', '- Added A', '- Added B', ''].join('\n'));
  });

  it('returns null when prose changed', () => {
    const text = conflict(['Hello there'], [], ['Hi there']);
    expect(mergeLists(text)).toBeNull();
  });

  it('keeps the same line from both sides only once', () => {
    const text = conflict(['- same line'], [], ['- same line']);
    expect(mergeLists(text)).toBe(['- same line', ''].join('\n'));
  });

  it('allows indented continuation lines', () => {
    const text = conflict(['- item A', '  more about A'], [], ['- item B']);
    expect(mergeLists(text)).toBe(
      ['- item A', '  more about A', '- item B', ''].join('\n'),
    );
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
