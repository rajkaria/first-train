import type { Context } from '../context.js';
import type { Ledger } from '../ledger/ledger.js';
import type { Entry } from '../ledger/ledger.js';
import { resolveSha } from '../git/repo.js';
import type { Gate, GateDeps } from '../sonar/gate.js';
import { gateBlameIssues } from '../sonar/gate.js';
import { compareChecks, type Verdict } from './baseline.js';
import { waitForChecks, type CommitChecks, type CheckDeps } from './checks.js';
import { checksDoneKey, gateDoneKey, writeKeyed } from '../ledger/keys.js';
import { publishBranch, publishPull, type PublishDeps } from './publish.js';
import { shortHash } from '../util/text.js';
import { resolveAsked } from './ask-again.js';
import { waitForProof } from './proof-wait.js';

export interface Proof {
  sha: string;
  branch: string;
  pull: number;
  pullUrl: string;
  checks: CommitChecks;
  verdict: Verdict;
  gate: Gate | null;
  ok: boolean;
  reasons: string[];
}

const CHECKS_SLACK_MINUTES = 15;

export function gateNoAnswer(gate: Gate | null): boolean {
  return gate !== null && (gate.state === 'error' || gate.state === 'waiting');
}

function publishDeps(ctx: Context): PublishDeps {
  return {
    ledger: ctx.ledger,
    github: ctx.github,
    git: ctx.git,
    repo: ctx.config.repo,
    token: ctx.token,
  };
}

function checkDeps(ctx: Context): CheckDeps {
  return {
    github: ctx.github,
    repo: ctx.config.repo,
    config: ctx.config,
  };
}

function gateDeps(ctx: Context): GateDeps | null {
  return ctx.gate;
}

function latestFor(ledger: Ledger, kind: string, sha: string): Entry | undefined {
  for (let i = ledger.entries().length - 1; i >= 0; i -= 1) {
    const entry = ledger.entries()[i]!;
    if (entry.kind === kind && entry.sha === sha) return entry;
  }
  return undefined;
}

export async function baseline(ctx: Context, baseSha: string): Promise<CommitChecks> {
  const sha = await resolveSha(ctx.git, baseSha);
  const previous = latestFor(ctx.ledger, 'checks.done', sha);
  const stored = previous?.checks as CommitChecks | undefined;
  if (stored !== undefined && stored.finished) return stored;

  const branch = `first-train/base-${shortHash(sha)}`;
  await publishBranch(publishDeps(ctx), { branch, sha, baseSha: sha });
  const checks = await waitForChecks(checkDeps(ctx), sha, {
    timeoutMs: (ctx.config.checkMinutes + CHECKS_SLACK_MINUTES) * 60_000,
  });
  const facts = {
    sha,
    role: 'base',
    branch,
    startedAt: checks.startedAt ?? null,
    finished: checks.finished,
    runUrl: checks.runUrl,
    checks,
  };
  writeKeyed(ctx.ledger, 'checks.done', checksDoneKey(facts), facts);
  return checks;
}

function reasonsFor(verdict: Verdict, gate: Gate | null): string[] {
  const reasons: string[] = [];
  for (const failure of verdict.newFailures) {
    reasons.push(
      failure.test === null ? `check ${failure.check} failed` : `check ${failure.check} failed: ${failure.test}`,
    );
  }
  for (const name of verdict.unfinished) {
    reasons.push(`check ${name} did not finish`);
  }
  if (gate !== null && !gate.passed) {
    reasons.push(gate.reason);
  }
  return reasons;
}

interface Waited {
  sha: string;
  checks: CommitChecks;
  gate: Gate | null;
}

async function waitFor(
  ctx: Context,
  input: { branch: string; pull: number; sha: string; baseSha: string; asked: boolean },
): Promise<Waited> {
  if (gateDeps(ctx) === null) {
    const checks = await waitForChecks(checkDeps(ctx), input.sha, {
      timeoutMs: (ctx.config.checkMinutes + CHECKS_SLACK_MINUTES) * 60_000,
    });
    return { sha: input.sha, checks, gate: null };
  }
  return waitForProof(ctx, input);
}

function storeProof(
  ctx: Context,
  input: { branch: string; pull: number; pullUrl: string },
  waited: Waited,
): void {
  const checksFacts = {
    sha: waited.sha,
    role: 'pair',
    branch: input.branch,
    pull: input.pull,
    pullUrl: input.pullUrl,
    startedAt: waited.checks.startedAt ?? null,
    finished: waited.checks.finished,
    runUrl: waited.checks.runUrl,
    checks: waited.checks,
  };
  writeKeyed(ctx.ledger, 'checks.done', checksDoneKey(checksFacts), checksFacts);
  if (waited.gate !== null) {
    const gateFacts = { sha: waited.sha, pull: input.pull, pullUrl: input.pullUrl, gate: waited.gate };
    writeKeyed(ctx.ledger, 'gate.done', gateDoneKey(gateFacts), gateFacts);
  }
}

function proofOf(
  input: { branch: string; pull: number; pullUrl: string },
  sha: string,
  checks: CommitChecks,
  gate: Gate | null,
  baseChecks: CommitChecks,
): Proof {
  const verdict = compareChecks(baseChecks, checks);
  const ok = verdict.ok && (gate === null || gate.passed);
  return {
    sha,
    branch: input.branch,
    pull: input.pull,
    pullUrl: input.pullUrl,
    checks,
    verdict,
    gate,
    ok,
    reasons: reasonsFor(verdict, gate),
  };
}

export async function prove(
  ctx: Context,
  input: { sha: string; branch: string; title: string; body: string; baseSha: string; baseChecks: CommitChecks },
): Promise<Proof> {
  const original = await resolveSha(ctx.git, input.sha);
  const hasSonar = gateDeps(ctx) !== null;
  const resolved = hasSonar
    ? await resolveAsked(ctx, input.branch, original)
    : { sha: original, asked: false };
  const sha = await resolveSha(ctx.git, resolved.sha);
  const replace = 'replace' in resolved ? resolved.replace : undefined;

  const checksEntry = latestFor(ctx.ledger, 'checks.done', sha);
  const gateEntry = latestFor(ctx.ledger, 'gate.done', sha);
  const storedChecks = checksEntry?.checks as CommitChecks | undefined;
  const storedGate = gateEntry?.gate as Gate | undefined;
  const definite =
    storedChecks !== undefined &&
    storedChecks.finished &&
    (!hasSonar || (storedGate !== undefined && storedGate.state === 'passed')) &&
    (storedGate === undefined || storedGate.state !== 'error');

  if (!definite) {
    await publishBranch(publishDeps(ctx), {
      branch: input.branch,
      sha,
      baseSha: input.baseSha,
      ...(replace === undefined ? {} : { replace }),
    });
    const pull = await publishPull(publishDeps(ctx), {
      branch: input.branch,
      base: ctx.config.base,
      title: input.title,
      body: input.body,
    });
    const waited = await waitFor(ctx, {
      branch: input.branch,
      pull: pull.number,
      sha,
      baseSha: input.baseSha,
      asked: resolved.asked,
    });
    storeProof(ctx, { branch: input.branch, pull: pull.number, pullUrl: pull.url }, waited);
    return proofOf(
      { branch: input.branch, pull: pull.number, pullUrl: pull.url },
      waited.sha,
      waited.checks,
      waited.gate,
      input.baseChecks,
    );
  }

  const checks = storedChecks!;
  const gate = hasSonar ? (storedGate ?? null) : null;
  return proofOf(
    {
      branch: input.branch,
      pull: (checksEntry?.pull as number | undefined) ?? 0,
      pullUrl: (checksEntry?.pullUrl as string | undefined) ?? '',
    },
    sha,
    checks,
    gate,
    input.baseChecks,
  );
}

export async function failingGateIssues(ctx: Context, pull: number): Promise<string[]> {
  const deps = gateDeps(ctx);
  if (deps === null) return [];
  const issues = await gateBlameIssues(deps, { pullRequest: pull });
  return issues
    .filter((issue) => issue.rule !== 'duplication' || (issue.duplicatedLines ?? 0) > 0)
    .map((issue) => `${issue.file}${issue.line === null ? '' : `:${issue.line}`} ${issue.severity}: ${issue.message}`);
}
