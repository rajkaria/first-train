import { describe, expect, it } from 'vitest';
import { canMergeLists, mergeLists } from '../src/repair/listmerge.js';

describe('mergeLists', () => {
  it('keeps two changelog lines from both sides', () => {
    const text = [
      '# Changelog',
      '<<<<<<< A',
      '- Added A',
      '||||||| base',
      '=======',
      '- Added B',
      '>>>>>>> B',
      '',
    ].join('\n');
    expect(mergeLists(text)).toBe(['# Changelog', '- Added A', '- Added B', ''].join('\n'));
  });

  it('keeps a common part both sides still contain', () => {
    const text = [
      '<<<<<<< A',
      '# Changelog',
      '- Added A',
      '||||||| base',
      '# Changelog',
      '=======',
      '# Changelog',
      '- Added B',
      '>>>>>>> B',
      '',
    ].join('\n');
    expect(mergeLists(text)).toBe(['# Changelog', '- Added A', '- Added B', ''].join('\n'));
  });

  it('returns null when prose changed', () => {
    const text = [
      '<<<<<<< A',
      'Hello there',
      '||||||| base',
      '=======',
      'Hi there',
      '>>>>>>> B',
      '',
    ].join('\n');
    expect(mergeLists(text)).toBeNull();
  });

  it('keeps the same line from both sides only once', () => {
    const text = [
      '<<<<<<< A',
      '- same line',
      '||||||| base',
      '=======',
      '- same line',
      '>>>>>>> B',
      '',
    ].join('\n');
    expect(mergeLists(text)).toBe(['- same line', ''].join('\n'));
  });

  it('allows indented continuation lines', () => {
    const text = [
      '<<<<<<< A',
      '- item A',
      '  more about A',
      '||||||| base',
      '=======',
      '- item B',
      '>>>>>>> B',
      '',
    ].join('\n');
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
