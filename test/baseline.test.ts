import { describe, expect, it } from 'vitest';
import { compareChecks } from '../src/train/baseline.js';
import type { CommitChecks, CheckResult } from '../src/train/checks.js';

function result(name: string, state: CheckResult['state'], failures: string[] | null = null): CheckResult {
  return { name, state, failures, url: '' };
}

function checks(results: CheckResult[]): CommitChecks {
  return { sha: 'sha', finished: true, results, runUrl: null };
}

describe('compareChecks', () => {
  it('is ok when both sides pass', () => {
    const verdict = compareChecks(
      checks([result('unit', 'passed')]),
      checks([result('unit', 'passed')]),
    );
    expect(verdict).toEqual({ ok: true, newFailures: [], unfinished: [], alreadyFailing: [] });
  });

  it('reports a new failing test that the base passed', () => {
    const verdict = compareChecks(
      checks([result('unit', 'passed')]),
      checks([result('unit', 'failed', ['test/a.test.ts > breaks'])]),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.newFailures).toEqual([{ check: 'unit', test: 'test/a.test.ts > breaks' }]);
  });

  it('ignores failures that already fail on the base by name', () => {
    const verdict = compareChecks(
      checks([result('unit', 'failed', ['a > old', 'a > also old'])]),
      checks([result('unit', 'failed', ['a > old', 'a > also old'])]),
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.alreadyFailing).toEqual([
      { check: 'unit', test: 'a > old' },
      { check: 'unit', test: 'a > also old' },
    ]);
  });

  it('catches one new failure beside old ones', () => {
    const verdict = compareChecks(
      checks([result('unit', 'failed', ['a > old'])]),
      checks([result('unit', 'failed', ['a > old', 'a > new'])]),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.newFailures).toEqual([{ check: 'unit', test: 'a > new' }]);
    expect(verdict.alreadyFailing).toEqual([{ check: 'unit', test: 'a > old' }]);
  });

  it('compares whole checks when test names are missing', () => {
    const verdict = compareChecks(
      checks([result('lint', 'passed')]),
      checks([result('lint', 'failed', null)]),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.newFailures).toEqual([{ check: 'lint', test: null }]);
  });

  it('treats a check without names as already failing when the base failed it', () => {
    const verdict = compareChecks(
      checks([result('lint', 'failed', null)]),
      checks([result('lint', 'failed', ['a > new'])]),
    );
    expect(verdict.ok).toBe(true);
    expect(verdict.alreadyFailing).toEqual([{ check: 'lint', test: null }]);
  });

  it('is not ok when either side has an unfinished check', () => {
    const baseUnfinished = compareChecks(
      checks([result('unit', 'unfinished')]),
      checks([result('unit', 'passed')]),
    );
    expect(baseUnfinished.ok).toBe(false);
    expect(baseUnfinished.unfinished).toEqual(['unit']);
    const candidateUnfinished = compareChecks(
      checks([result('unit', 'passed')]),
      checks([result('unit', 'unfinished')]),
    );
    expect(candidateUnfinished.ok).toBe(false);
    expect(candidateUnfinished.unfinished).toEqual(['unit']);
  });

  it('treats a check missing on one side as unfinished', () => {
    const verdict = compareChecks(
      checks([result('unit', 'passed'), result('lint', 'passed')]),
      checks([result('unit', 'passed')]),
    );
    expect(verdict.ok).toBe(false);
    expect(verdict.unfinished).toEqual(['lint']);
  });
});
