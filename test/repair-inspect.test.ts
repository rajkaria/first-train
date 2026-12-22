import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openClash, readBlob, type ClashFile } from '../src/repair/clash.js';
import { exportTree, readBack } from '../src/repair/export.js';
import { inspectRepair, type InspectInput, type Inspection, type Reader } from '../src/repair/inspect.js';
import { tempSetup } from './helpers/repo.js';

const { repo, tempDir } = tempSetup();

function reader(map: Record<string, string | null>): Reader {
  return async (path) => map[path] ?? null;
}

interface InputOptions {
  allowed?: string[];
  clashing?: ClashFile[];
  base?: Record<string, string | null>;
  a?: Record<string, string | null>;
  b?: Record<string, string | null>;
  before?: Record<string, string | null>;
  changed?: { path: string; text: string }[];
  added?: string[];
  deleted?: string[];
  odd?: string[];
}

function makeInput(options: InputOptions = {}): InspectInput {
  const beforeText = [
    '<<<<<<< A',
    'a side',
    '||||||| base',
    'base',
    '=======',
    'b side',
    '>>>>>>> B',
    '',
  ].join('\n');
  const repaired = 'a side\nb side\n';
  return {
    clash: {
      baseSha: '0'.repeat(40),
      a: { number: 1, title: 'A', sha: '1'.repeat(40) },
      b: { number: 2, title: 'B', sha: '2'.repeat(40) },
      mergedA: '3'.repeat(40),
      treeB: '5'.repeat(40),
      tree: '4'.repeat(40),
      clashing: options.clashing ?? [{ path: 'f.txt', kind: 'content', mode: '100644' }],
      allowed: options.allowed ?? ['f.txt'],
    },
    before: reader({ 'f.txt': beforeText, ...options.before }),
    sides: {
      base: reader({ 'f.txt': 'base\n', ...options.base }),
      a: reader({ 'f.txt': 'a side\n', ...options.a }),
      b: reader({ 'f.txt': 'b side\n', ...options.b }),
    },
    readBack: {
      changed: options.changed ?? [{ path: 'f.txt', text: repaired }],
      added: options.added ?? [],
      deleted: options.deleted ?? [],
      odd: options.odd ?? [],
    },
  };
}

function rules(result: Inspection): string[] {
  return result.findings.map((finding) => finding.rule);
}

describe('inspectRepair refusals', () => {
  it('refuses outside-file for changed, added, deleted and odd files', async () => {
    const t = await repo();
    const cases: InputOptions[] = [
      { changed: [{ path: 'other.txt', text: 'x\n' }] },
      { added: ['extra.txt'] },
      { deleted: ['plain.txt'] },
      { odd: ['weird.bin'] },
    ];
    for (const options of cases) {
      const result = await inspectRepair(t.repo, makeInput(options));
      expect(result.ok).toBe(false);
      expect(rules(result)).toContain('outside-file');
    }
  });

  it('refuses protected-file for needsPerson paths and changed package fields', async () => {
    const t = await repo();
    const agent = makeInput({
      allowed: ['f.txt', '.github/workflows/x.yml'],
      changed: [
        { path: 'f.txt', text: 'a side\nb side\n' },
        { path: '.github/workflows/x.yml', text: 'x\n' },
      ],
    });
    const agentResult = await inspectRepair(t.repo, agent);
    expect(agentResult.ok).toBe(false);
    expect(rules(agentResult)).toContain('protected-file');

    const pkgInput = makeInput({
      allowed: ['f.txt', 'package.json'],
      base: { 'package.json': '{"scripts":{"test":"base"}}' },
      a: { 'package.json': '{"scripts":{"test":"a"}}' },
      b: { 'package.json': '{"scripts":{"test":"b"}}' },
      changed: [
        { path: 'f.txt', text: 'a side\nb side\n' },
        { path: 'package.json', text: '{"scripts":{"test":"invented"}}' },
      ],
    });
    const pkgResult = await inspectRepair(t.repo, pkgInput);
    expect(pkgResult.ok).toBe(false);
    expect(rules(pkgResult)).toContain('protected-file');
  });

  it('refuses markers left in a clashing file', async () => {
    const t = await repo();
    for (const text of ['<<<<<<< A\na side\nb side\n', 'a side\nb side\n=======\n']) {
      const result = await inspectRepair(
        t.repo,
        makeInput({ changed: [{ path: 'f.txt', text }] }),
      );
      expect(result.ok).toBe(false);
      expect(rules(result)).toContain('markers');
    }
  });

  it('refuses a lost test line added by one side', async () => {
    const t = await repo();
    const baseTest = 'test("base", () => {});\n';
    const aTest = `${baseTest}test("added", () => {});\n`;
    const result = await inspectRepair(
      t.repo,
      makeInput({
        allowed: ['f.txt', 'test/x.test.ts'],
        base: { 'test/x.test.ts': baseTest },
        a: { 'test/x.test.ts': aTest },
        b: { 'test/x.test.ts': baseTest },
        before: { 'test/x.test.ts': baseTest },
        changed: [
          { path: 'f.txt', text: 'a side\nb side\n' },
          { path: 'test/x.test.ts', text: baseTest },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(rules(result)).toContain('lost-test-line');
  });

  it('refuses weakened tests or type checks', async () => {
    const t = await repo();
    const result = await inspectRepair(
      t.repo,
      makeInput({
        changed: [{ path: 'f.txt', text: 'a side\nb side\nit.skip("x", () => {});\n' }],
      }),
    );
    expect(result.ok).toBe(false);
    expect(rules(result)).toContain('weakened');
  });

  it('refuses one side dropped', async () => {
    const t = await repo();
    const result = await inspectRepair(
      t.repo,
      makeInput({ changed: [{ path: 'f.txt', text: 'a side\n' }] }),
    );
    expect(result.ok).toBe(false);
    expect(rules(result)).toContain('one-side-dropped');
  });

  it('refuses a key shaped line that neither side had', async () => {
    const t = await repo();
    const result = await inspectRepair(
      t.repo,
      makeInput({
        changed: [
          {
            path: 'f.txt',
            text: 'a side\nb side\nconst token = "ghp_abcdefghijklmnopqrst";\n',
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(rules(result)).toContain('key');
  });

  it('refuses a clashing file that did not change', async () => {
    const t = await repo();
    const result = await inspectRepair(
      t.repo,
      makeInput({ before: { 'f.txt': 'a side\nb side\n' }, changed: [] }),
    );
    expect(result.ok).toBe(false);
    expect(rules(result)).toContain('nothing-changed');
  });
});

describe('inspectRepair acceptance', () => {
  it('accepts a good repair made in an exported clash folder', async () => {
    const t = await repo();
    await t.write('f.txt', 'header\n');
    const base = await t.commitAll('base');
    await t.branch('a');
    await t.branch('b');

    await t.checkout('a');
    await t.write('f.txt', 'header\nA1\nA2\n');
    await t.write('test/a.test.ts', 'test("a", () => {});\n');
    const a = await t.commitAll('a');

    await t.checkout('b');
    await t.write('f.txt', 'header\nB1\nB2\n');
    await t.write('test/b.test.ts', 'test("b", () => {});\n');
    const b = await t.commitAll('b');

    const clash = await openClash(t.repo, {
      baseSha: base,
      a: { number: 1, title: 'A', sha: a },
      b: { number: 2, title: 'B', sha: b },
    });
    expect(clash.clashing.map((file) => file.path)).toEqual(['f.txt']);

    const dir = await tempDir('first-train-repair-');
    await exportTree(t.repo, clash.tree, dir);
    await writeFile(join(dir, 'f.txt'), 'header\nA1\nA2\nB1\nB2\n');

    const back = await readBack(t.repo, clash.tree, dir);
    expect(back.added).toEqual([]);
    expect(back.deleted).toEqual([]);
    expect(back.odd).toEqual([]);

    const result = await inspectRepair(t.repo, {
      clash,
      before: (path) => readBlob(t.repo, clash.tree, path),
      sides: {
        base: (path) => readBlob(t.repo, clash.baseSha, path),
        a: (path) => readBlob(t.repo, clash.a.sha, path),
        b: (path) => readBlob(t.repo, clash.b.sha, path),
      },
      readBack: back,
    });

    expect(result.ok).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.kept).toEqual({ a: 1, b: 1 });
  });

  it('keeps table lines when spaces, pipes and dashes change width', async () => {
    const t = await repo();
    const base = '| Name | Value |\n| --- | --- |\n| A | 1 |\n';
    const a = `${base}| Long Name | 2 |\n`;
    const after = '|    Name    |   Value  |\n| ---------- | -------- |\n|    A       |    1     |\n|  Long Name |    2     |\n';
    const result = await inspectRepair(
      t.repo,
      makeInput({
        base: { 'f.txt': base },
        a: { 'f.txt': a },
        b: { 'f.txt': base },
        changed: [{ path: 'f.txt', text: after }],
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.kept).toEqual({ a: 1, b: 1 });
  });

  it('keeps a side line that the result holds at least 80 percent of and every added word', async () => {
    const t = await repo();
    const base = 'alpha beta gamma delta epsilon\n';
    const a = 'alpha beta gamma delta zeta\n';
    const after = 'alpha beta gamma zeta epsilon\n';
    const result = await inspectRepair(
      t.repo,
      makeInput({
        base: { 'f.txt': base },
        a: { 'f.txt': a },
        b: { 'f.txt': base },
        changed: [{ path: 'f.txt', text: after }],
      }),
    );
    expect(result.ok).toBe(true);
    expect(result.kept).toEqual({ a: 1, b: 1 });
  });

  it('does not flag a clean merged test file the repair never touched', async () => {
    const t = await repo();
    const baseTest = 'expect(a);\nexpect(b);\nexpect(c);\nexpect(d);\nexpect(e);\n';
    const aTest = 'expect(a);\nexpect(d);\nexpect(e);\n';
    const bTest = `${baseTest}expect(f);\nexpect(g);\n`;
    const result = await inspectRepair(
      t.repo,
      makeInput({
        allowed: ['f.txt', 'test/x.test.ts'],
        base: { 'test/x.test.ts': baseTest },
        a: { 'test/x.test.ts': aTest },
        b: { 'test/x.test.ts': bTest },
        before: { 'test/x.test.ts': baseTest },
        changed: [{ path: 'f.txt', text: 'a side\nb side\n' }],
      }),
    );
    expect(result.ok).toBe(true);
    expect(rules(result)).not.toContain('lost-test-line');
  });

  it('requires enough copies of a test line after the other side removed some', async () => {
    const t = await repo();
    const baseTest = 'expect(x);\n'.repeat(5);
    const aTest = 'expect(x);\n'.repeat(3);
    const bTest = 'expect(x);\n'.repeat(7);
    const enough = await inspectRepair(
      t.repo,
      makeInput({
        allowed: ['f.txt', 'test/x.test.ts'],
        base: { 'test/x.test.ts': baseTest },
        a: { 'test/x.test.ts': aTest },
        b: { 'test/x.test.ts': bTest },
        changed: [
          { path: 'f.txt', text: 'a side\nb side\n' },
          { path: 'test/x.test.ts', text: 'expect(x);\n'.repeat(5) },
        ],
      }),
    );
    expect(rules(enough)).not.toContain('lost-test-line');
    const tooFew = await inspectRepair(
      t.repo,
      makeInput({
        allowed: ['f.txt', 'test/x.test.ts'],
        base: { 'test/x.test.ts': baseTest },
        a: { 'test/x.test.ts': aTest },
        b: { 'test/x.test.ts': bTest },
        changed: [
          { path: 'f.txt', text: 'a side\nb side\n' },
          { path: 'test/x.test.ts', text: 'expect(x);\n'.repeat(4) },
        ],
      }),
    );
    expect(rules(tooFew)).toContain('lost-test-line');
  });

  it('normalises a long line of spaces and dashes quickly', async () => {
    const t = await repo();
    for (const line of [`a${' '.repeat(100_000)}b`, '-'.repeat(100_000)]) {
      const started = Date.now();
      await inspectRepair(
        t.repo,
        makeInput({
          base: { 'f.txt': `${line}\n` },
          a: { 'f.txt': `${line}\n` },
          b: { 'f.txt': `${line}\n` },
          changed: [{ path: 'f.txt', text: `${line}\n` }],
        }),
      );
      expect(Date.now() - started).toBeLessThan(100);
    }
  });

  it('names the file and quotes up to three missing lines in the detail', async () => {
    const t = await repo();
    const base = 'header\n';
    const a = 'header\nadded one\nadded two\nadded three\nadded four\n';
    const result = await inspectRepair(
      t.repo,
      makeInput({
        base: { 'f.txt': base },
        a: { 'f.txt': a },
        b: { 'f.txt': base },
        changed: [{ path: 'f.txt', text: 'header\n' }],
      }),
    );
    expect(result.ok).toBe(false);
    const finding = result.findings.find((item) => item.rule === 'one-side-dropped');
    expect(finding?.file).toBe('f.txt');
    expect(finding?.detail).toContain('missing in f.txt');
    expect(finding?.detail).toContain('"added one"');
    expect(finding?.detail).toContain('"added two"');
    expect(finding?.detail).toContain('"added three"');
    expect(finding?.detail).not.toContain('"added four"');
  });
});
