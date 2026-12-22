import { describe, expect, it } from 'vitest';
import type { Side } from '../src/repair/clash.js';
import { crossCommit, crossSentence, crossTest } from '../src/train/crosstest.js';
import { commitOnBranch, mirrorSetup } from './helpers/repo.js';

const { repo } = mirrorSetup();

function side(number: number, sha: string): Side {
  return { number, title: `Pull request ${number}`, sha };
}

describe('crossCommit', () => {
  it('merges the code into the base and takes the tests file as the tests side has it', async () => {
    const t = await repo();
    await t.write('src/app.ts', 'export function value() {\n  return 1;\n}\n');
    await t.write('test/app.test.ts', "import { value } from '../src/app.js';\nvalue();\n");
    const baseSha = await t.commitAll('base');

    const codeSha = await commitOnBranch(
      t,
      baseSha,
      'code',
      { 'src/app.ts': 'export function value() {\n  return 2;\n}\n' },
      [],
      'change the value',
    );
    const testsSha = await commitOnBranch(
      t,
      baseSha,
      'tests',
      { 'test/app.test.ts': "import { value } from '../src/app.js';\nexpect(value()).toBe(2);\n" },
      [],
      'add a test',
    );

    const result = await crossCommit(t.repo, {
      baseSha,
      code: side(1845, codeSha),
      tests: side(1704, testsSha),
    });
    expect(result).not.toBeNull();
    if (result === null) throw new Error('expected a cross commit');
    expect(result.testFiles).toEqual(['test/app.test.ts']);
    expect(result.skipped).toEqual([]);

    const crossTestFile = await t.repo.git(['show', `${result.sha}:test/app.test.ts`]);
    const testsVersion = await t.repo.git(['show', `${testsSha}:test/app.test.ts`]);
    expect(crossTestFile.stdout).toBe(testsVersion.stdout);

    const crossCode = await t.repo.git(['show', `${result.sha}:src/app.ts`]);
    const codeVersion = await t.repo.git(['show', `${codeSha}:src/app.ts`]);
    expect(crossCode.stdout).toBe(codeVersion.stdout);

    const crossParents = (await t.repo.git(['rev-list', '--parents', '-n', '1', result.sha]))
      .stdout.trim()
      .split(' ')
      .slice(1);
    expect(crossParents).toHaveLength(1);
    const mergeParents = (
      await t.repo.git(['rev-list', '--parents', '-n', '1', crossParents[0]!])
    )
      .stdout.trim()
      .split(' ')
      .slice(1);
    expect(mergeParents.sort()).toEqual([baseSha, codeSha].sort());

    const crossDate = (await t.repo.git(['show', '-s', '--format=%cI', result.sha])).stdout.trim();
    const baseDate = (await t.repo.git(['show', '-s', '--format=%cI', baseSha])).stdout.trim();
    expect(crossDate).toBe(baseDate);
  });

  it('returns null when the tests side changed no test file', async () => {
    const t = await repo();
    await t.write('src/app.ts', 'export function value() {\n  return 1;\n}\n');
    await t.write('test/app.test.ts', 'value();\n');
    const baseSha = await t.commitAll('base');
    const codeSha = await commitOnBranch(
      t,
      baseSha,
      'code',
      { 'src/app.ts': 'export function value() {\n  return 2;\n}\n' },
      [],
      'code only',
    );
    const otherCodeSha = await commitOnBranch(
      t,
      baseSha,
      'other',
      { 'src/app.ts': 'export function value() {\n  return 3;\n}\n' },
      [],
      'more code only',
    );

    const result = await crossCommit(t.repo, {
      baseSha,
      code: side(1, codeSha),
      tests: side(2, otherCodeSha),
    });
    expect(result).toBeNull();
  });

  it('skips deleted test files and lists them', async () => {
    const t = await repo();
    await t.write('src/app.ts', 'export function value() {\n  return 1;\n}\n');
    await t.write('test/app.test.ts', 'value();\n');
    const baseSha = await t.commitAll('base');
    const codeSha = await commitOnBranch(
      t,
      baseSha,
      'code',
      { 'src/app.ts': 'export function value() {\n  return 2;\n}\n' },
      [],
      'change code',
    );
    const deleteSha = await commitOnBranch(
      t,
      baseSha,
      'delete',
      { 'test/extra.test.ts': 'extra();\n' },
      ['test/app.test.ts'],
      'replace the test file',
    );

    const result = await crossCommit(t.repo, {
      baseSha,
      code: side(1, codeSha),
      tests: side(3, deleteSha),
    });
    expect(result).not.toBeNull();
    if (result === null) throw new Error('expected a cross commit');
    expect(result.testFiles).toEqual(['test/extra.test.ts']);
    expect(result.skipped).toEqual(['test/app.test.ts']);
    const kept = await t.repo.git(['show', `${result.sha}:test/app.test.ts`]);
    expect(kept.stdout).toBe('value();\n');
    const present = await t.repo.git(['show', `${result.sha}:test/extra.test.ts`]);
    expect(present.stdout).toBe('extra();\n');
  });
});

describe('crossTest and crossSentence', () => {
  it('runs both directions and writes the two results as sentences', async () => {
    const t = await repo();
    await t.write('src/app.ts', 'export function value() {\n  return 1;\n}\n');
    const baseSha = await t.commitAll('base');

    const aSha = await commitOnBranch(
      t,
      baseSha,
      'a',
      {
        'src/app.ts': 'export function value() {\n  return 2;\n}\n',
        'test/a.test.ts': 'a();\n',
      },
      [],
      'a code and test',
    );
    const bSha = await commitOnBranch(
      t,
      baseSha,
      'b',
      {
        'src/app.ts': 'export function value() {\n  return 3;\n}\n',
        'test/b.test.ts': 'b();\n',
      },
      [],
      'b code and test',
    );
    const a = side(1845, aSha);
    const b = side(1704, bSha);

    const aOnBExpected = await crossCommit(t.repo, { baseSha, code: a, tests: b });
    const bOnAExpected = await crossCommit(t.repo, { baseSha, code: b, tests: a });
    expect(aOnBExpected).not.toBeNull();
    expect(bOnAExpected).not.toBeNull();

    const calls: { sha: string; name: string }[] = [];
    const results = await crossTest({
      repo: t.repo,
      baseSha,
      a,
      b,
      run: async (sha, name) => {
        calls.push({ sha, name });
        if (sha === aOnBExpected!.sha) {
          return { light: 'green', url: 'https://example.test/pass', newFailures: [] };
        }
        expect(sha).toBe(bOnAExpected!.sha);
        return {
          light: 'red',
          url: 'https://example.test/fail',
          newFailures: ['t1', 't2', 't3'],
        };
      },
    });

    expect(calls).toHaveLength(2);
    expect(calls[0]!.name).not.toBe(calls[1]!.name);
    expect(results.map((item) => [item.code, item.tests])).toEqual([
      [1845, 1704],
      [1704, 1845],
    ]);
    expect(crossSentence(results)).toBe(
      '1845 passes the tests of 1704. 1704 fails 3 tests of 1845.',
    );
  });

  it('says when one side has no tests or a run did not finish', async () => {
    const t = await repo();
    await t.write('src/app.ts', 'export function value() {\n  return 1;\n}\n');
    const baseSha = await t.commitAll('base');
    const codeSha = await commitOnBranch(
      t,
      baseSha,
      'code',
      { 'src/app.ts': 'export function value() {\n  return 2;\n}\n' },
      [],
      'code only',
    );
    const testSha = await commitOnBranch(
      t,
      baseSha,
      'test',
      { 'test/a.test.ts': 'a();\n' },
      [],
      'test only',
    );

    const results = await crossTest({
      repo: t.repo,
      baseSha,
      a: side(10, codeSha),
      b: side(20, testSha),
      run: async () => ({ light: 'unknown', url: 'https://example.test/pending', newFailures: [] }),
    });
    expect(results).toHaveLength(2);
    const sentence = crossSentence(results);
    expect(sentence).toContain('has no test files');
    expect(sentence).toContain('did not finish');
  });
});
