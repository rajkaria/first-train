import type { CommitChecks, CheckResult } from './checks.js';

export interface Verdict {
  ok: boolean;
  newFailures: { check: string; test: string | null }[];
  unfinished: string[];
  alreadyFailing: { check: string; test: string | null }[];
}

function hasNames(result: CheckResult): boolean {
  return result.failures !== null && result.failures.length > 0;
}

export function compareChecks(base: CommitChecks, candidate: CommitChecks): Verdict {
  const verdict: Verdict = { ok: false, newFailures: [], unfinished: [], alreadyFailing: [] };
  const baseByName = new Map(base.results.map((result) => [result.name, result]));
  const candidateByName = new Map(candidate.results.map((result) => [result.name, result]));
  const names: string[] = [];
  for (const result of candidate.results) names.push(result.name);
  for (const result of base.results) {
    if (!candidateByName.has(result.name)) names.push(result.name);
  }

  for (const name of names) {
    const baseResult = baseByName.get(name);
    const candidateResult = candidateByName.get(name);
    if (!baseResult || !candidateResult) {
      if (!verdict.unfinished.includes(name)) verdict.unfinished.push(name);
      continue;
    }
    if (baseResult.state === 'unfinished' || candidateResult.state === 'unfinished') {
      if (!verdict.unfinished.includes(name)) verdict.unfinished.push(name);
      continue;
    }
    if (candidateResult.state === 'passed') continue;
    if (baseResult.state === 'passed') {
      if (hasNames(candidateResult)) {
        for (const test of candidateResult.failures!) {
          verdict.newFailures.push({ check: name, test });
        }
      } else {
        verdict.newFailures.push({ check: name, test: null });
      }
      continue;
    }
    // Both failed.
    if (hasNames(baseResult) && hasNames(candidateResult)) {
      const baseTests = new Set(baseResult.failures!);
      for (const test of candidateResult.failures!) {
        if (baseTests.has(test)) {
          verdict.alreadyFailing.push({ check: name, test });
        } else {
          verdict.newFailures.push({ check: name, test });
        }
      }
    } else {
      verdict.alreadyFailing.push({ check: name, test: null });
    }
  }

  verdict.ok = verdict.unfinished.length === 0 && verdict.newFailures.length === 0;
  return verdict;
}
