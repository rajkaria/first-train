import { describe, expect, it } from 'vitest';
import { pairBody, trainBody } from '../src/train/body.js';
import type { Car, Coupled } from '../src/train/couple.js';

const car: Car = {
  id: '1704',
  numbers: [1704],
  title: 'Ping @name about #12 see https://github.com/owner/repo <script>alert(1)</script>',
  sha: 'a'.repeat(40),
};

const bumped: Coupled['bumped'] = [
  { car: { id: '1756', numbers: [1756], title: 'Other <b>change</b>', sha: 'b'.repeat(40) }, files: ['src/x.ts'] },
];

describe('trainBody', () => {
  it('escapes untrusted titles and writes the footer', () => {
    const body = trainBody({
      cars: [car],
      bumped,
      joined: [{ car: '1800', files: ['CHANGELOG.md', 'docs/NOTES.md'] }],
      baseSha: 'c'.repeat(40),
      repairs: [{ id: '1704+1756', files: ['src/a.ts', 'src/b.ts'], summary: 'Fixed @bob `<tag>`' }],
      needsPerson: [{ id: '1800', reason: 'Tests still fail @alice' }],
    });

    expect(body).toContain('First Train never merges. A person does.');
    expect(body).not.toContain('@name');
    expect(body).not.toContain('@bob');
    expect(body).not.toContain('@alice');
    expect(body).not.toContain('#12');
    expect(body).not.toContain('github.com');
    expect(body).not.toContain('http');
    expect(body).not.toContain('<script');
    expect(body).not.toContain('<b>');
    expect(body).toContain('&lt;script&gt;');
    expect(body).toContain('src/x.ts');
    expect(body).toContain('1704+1756');
    expect(body).toContain('src/a.ts');
    expect(body).toContain('1800');
    expect(body).toContain('Tests still fail alice');
    expect(body).toContain('### Lists joined by code');
    expect(body).toContain('CHANGELOG.md');
    expect(body).toContain('docs/NOTES.md');
  });


  it('escapes only what GitHub Markdown needs and keeps hostile titles harmless', () => {
    const body = trainBody({
      cars: [
        {
          id: '1800',
          numbers: [1800],
          title: 'feat(i18n) - a + b. [x](javascript:1) <b> @name #12 `c` ~ |',
          sha: 'd'.repeat(40),
        },
      ],
      bumped: [],
      baseSha: 'c'.repeat(40),
      repairs: [],
      needsPerson: [],
    });
    expect(body).toContain('feat(i18n) - a + b.');
    expect(body).not.toContain('feat\\(i18n\\)');
    expect(body).not.toContain('](javascript:');
    expect(body).not.toContain('<b>');
    expect(body).not.toContain('@name');
    expect(body).not.toContain('#12');
    expect(body).toContain('\\`c\\`');
    expect(body).toContain('\\~');
    expect(body).toContain('\\|');
  });

  it('lists dropped cars under Left out with their reasons', () => {
    const body = trainBody({
      cars: [car],
      bumped: [],
      dropped: [{ id: '1829', title: 'Gate car', reason: 'The quality gate failed: 425 of its 732 new lines are copies.' }],
      baseSha: 'c'.repeat(40),
      repairs: [],
      needsPerson: [],
    });
    expect(body).toContain('### Left out');
    expect(body).toContain('- 1829: Gate car. The quality gate failed');
  });

  it('shortens a long title', () => {
    const long = 'x'.repeat(200);
    const body = trainBody({
      cars: [{ id: '1', numbers: [1], title: long, sha: 'a'.repeat(40) }],
      bumped: [],
      baseSha: 'c'.repeat(40),
      repairs: [],
      needsPerson: [],
    });
    expect(body).not.toContain(long);
    expect(body).toContain('...');
  });
});

describe('pairBody', () => {
  it('names the pair, the files and the footer', () => {
    const body = pairBody({
      baseSha: 'c'.repeat(40),
      ids: ['1704', '1756'],
      files: ['src/a.ts'],
      summary: 'Merge both @name <script>',
    });
    expect(body).toContain('1704');
    expect(body).toContain('1756');
    expect(body).toContain('src/a.ts');
    expect(body).toContain('First Train never merges. A person does.');
    expect(body).not.toContain('@name');
    expect(body).not.toContain('<script');
  });
});
