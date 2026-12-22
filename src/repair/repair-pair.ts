import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Context } from '../context.js';
import { commitMerge } from '../git/merge.js';
import { effect } from '../ledger/effects.js';
import { needsPerson } from '../queue/scout.js';
import { pairBody } from '../train/body.js';
import { pairBranch, type Car } from '../train/couple.js';
import { prove, failingGateIssues, type Proof } from '../train/verify.js';
import type { CommitChecks } from '../train/checks.js';
import { shortHash } from '../util/text.js';
import { openClash, readBlob, type ClashCase, type ClashFile, type Side } from './clash.js';
import { exportTree, readBack, writeTree } from './export.js';
import { inspectRepair, type Finding, type Inspection, type Reader } from './inspect.js';
import { canMergeLists, mergeLists } from './listmerge.js';
import { repairPrompt } from './prompt.js';

export interface AttemptFacts {
  attempt: number;
  how: 'lists' | 'tirion';
  outcome: string;
  reason: string;
  usd: number;
  findings: Finding[];
}

export interface PairResult {
  id: string;
  outcome: 'repaired' | 'needs-person' | 'failed';
  reason: string;
  how: 'lists' | 'tirion' | 'lists+tirion' | null;
  files: string[];
  car: Car | null;
  proof: Proof | null;
  attempts: AttemptFacts[];
  usd: number;
}

const MEND_TIMEOUT_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 2;

function sideReaders(ctx: Context, clash: ClashCase): { base: Reader; a: Reader; b: Reader } {
  return {
    base: (path) => readBlob(ctx.git, clash.baseSha, path),
    a: (path) => readBlob(ctx.git, clash.a.sha, path),
    b: (path) => readBlob(ctx.git, clash.b.sha, path),
  };
}

function beforeReader(ctx: Context, clash: ClashCase): Reader {
  return (path) => readBlob(ctx.git, clash.tree, path);
}

async function committerDate(ctx: Context, sha: string): Promise<string> {
  const { stdout } = await ctx.git.git(['show', '-s', '--format=%cI', sha]);
  const date = stdout.trim();
  if (date === '') throw new Error(`could not read the committer date of ${sha}`);
  return date;
}

async function diffFromBase(ctx: Context, baseSha: string, sha: string): Promise<string> {
  const { stdout: base } = await ctx.git.git(['merge-base', baseSha, sha]);
  const { stdout } = await ctx.git.git(['diff', '--no-ext-diff', '--no-textconv', base.trim(), sha]);
  return stdout;
}

function commitMessage(clash: ClashCase, who: 'tirion' | 'lists'): string {
  const subject = `Repair the clash between ${clash.a.number} and ${clash.b.number}`;
  const files = clash.clashing.map((file) => file.path).join(', ');
  const writer = who === 'tirion' ? 'Tirion wrote this repair.' : 'Code kept both lists.';
  return `${subject}\n\nFiles: ${files}\n\n${writer}`;
}

function pairTitle(clash: ClashCase): string {
  return `Repair the clash between ${clash.a.number} and ${clash.b.number}`;
}

function findingsReason(findings: readonly Finding[]): string {
  if (findings.length === 0) return 'the repair was refused';
  const first = findings[0]!;
  return `${first.rule} in ${first.file}: ${first.detail}`;
}

function isRetryable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { retryable?: unknown }).retryable === true;
}

function result(
  id: string,
  outcome: PairResult['outcome'],
  reason: string,
  how: PairResult['how'],
  files: string[],
  car: Car | null,
  proof: Proof | null,
  attempts: AttemptFacts[],
  usd: number,
): PairResult {
  return { id, outcome, reason, how, files, car, proof, attempts, usd };
}

async function logRefused(ctx: Context, id: string, attempt: number, findings: readonly Finding[]): Promise<void> {
  for (const finding of findings) {
    ctx.ledger.write('repair.refused', {
      id,
      attempt,
      rule: finding.rule,
      file: finding.file,
      detail: finding.detail,
    });
  }
}

function previousFeedback(ctx: Context, id: string): string {
  const refused = ctx.ledger.entries().filter((entry) => entry.kind === 'repair.refused' && entry.id === id);
  if (refused.length === 0) return '';
  return refused.map((entry) => `${entry.rule} in ${entry.file}: ${entry.detail}`).join('\n');
}

interface Accepted {
  outcome: 'repaired' | 'refused' | 'failed';
  reason: string;
  proof: Proof | null;
  car: Car | null;
  feedback: string;
}

async function acceptAndProve(
  ctx: Context,
  id: string,
  clash: ClashCase,
  tree: string,
  baseChecks: CommitChecks,
  how: 'tirion' | 'lists',
): Promise<Accepted> {
  const date = await committerDate(ctx, clash.baseSha);
  const sha = await commitMerge(ctx.git, tree, [clash.mergedA, clash.b.sha], commitMessage(clash, how), date);
  const branch = pairBranch(clash.baseSha, [clash.a.sha, clash.b.sha], 1);
  const files = clash.clashing.map((file) => file.path);
  const summary = how === 'lists' ? 'Code kept both lists.' : 'Tirion wrote this repair.';

  let proof: Proof;
  try {
    proof = await prove(ctx, {
      sha,
      branch,
      title: pairTitle(clash),
      body: pairBody({ baseSha: clash.baseSha, ids: [id], files, summary }),
      baseSha: clash.baseSha,
      baseChecks,
    });
  } catch (error) {
    if (isRetryable(error)) {
      return {
        outcome: 'failed',
        reason: error instanceof Error ? error.message : 'the network was unavailable',
        proof: null,
        car: null,
        feedback: '',
      };
    }
    throw error;
  }

  if (proof.ok) {
    const car: Car = { id, numbers: [clash.a.number, clash.b.number], title: pairTitle(clash), sha };
    return { outcome: 'repaired', reason: '', proof, car, feedback: '' };
  }

  if (!proof.checks.finished) {
    return { outcome: 'failed', reason: 'the checks did not finish', proof, car: null, feedback: '' };
  }

  let feedback = proof.verdict.newFailures
    .slice(0, 20)
    .map((failure) => (failure.test === null ? `check ${failure.check}` : failure.test))
    .join('\n');
  if (feedback === '' && proof.gate !== null && !proof.gate.passed) {
    feedback = (await failingGateIssues(ctx, proof.pull)).slice(0, 20).join('\n');
  }
  return { outcome: 'refused', reason: 'the checks or the gate failed', proof, car: null, feedback };
}

async function run(ctx: Context, input: {
  baseSha: string;
  baseChecks: CommitChecks;
  a: Side;
  b: Side;
}): Promise<PairResult> {
  const id = `${input.a.number}+${input.b.number}`;
  const attempts: AttemptFacts[] = [];
  let usd = 0;

  const clash = await openClash(ctx.git, { baseSha: input.baseSha, a: input.a, b: input.b });
  const files = clash.clashing.map((file) => file.path);

  for (const file of clash.clashing) {
    const protectedReason = needsPerson([file.path]);
    if (protectedReason !== null) {
      return result(id, 'needs-person', protectedReason, null, files, null, null, attempts, usd);
    }
    if (file.kind === 'other') {
      return result(id, 'needs-person', `the clash in ${file.path} is not a plain text edit`, null, files, null, null, attempts, usd);
    }
  }

  const listMerged = new Map<string, string>();
  const remaining: ClashFile[] = [];
  for (const file of clash.clashing) {
    if (canMergeLists(file.path)) {
      const text = await readBlob(ctx.git, clash.tree, file.path);
      const merged = text === null ? null : mergeLists(text);
      if (merged !== null) listMerged.set(file.path, merged);
      else remaining.push(file);
    } else {
      remaining.push(file);
    }
  }

  if (remaining.length === 0) {
    return listOnly(ctx, id, clash, listMerged, files, attempts, usd, input.baseChecks);
  }

  const how: PairResult['how'] = listMerged.size > 0 ? 'lists+tirion' : 'tirion';

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const step = await mendAttempt(ctx, id, clash, listMerged, attempt);
    usd += step.usd;
    attempts.push({
      attempt,
      how: 'tirion',
      outcome: step.outcome,
      reason: step.reason,
      usd: step.usd,
      findings: step.inspection.findings,
    });

    if (step.outcome === 'needs-person') {
      return result(id, 'needs-person', step.reason, how, files, null, null, attempts, usd);
    }
    if (step.outcome === 'failed') {
      return result(id, 'failed', step.reason, how, files, null, null, attempts, usd);
    }
    if (step.outcome === 'accepted' && step.tree !== null) {
      const accepted = await acceptAndProve(ctx, id, clash, step.tree, input.baseChecks, 'tirion');
      if (accepted.outcome === 'repaired') {
        return result(id, 'repaired', '', how, files, accepted.car, accepted.proof, attempts, usd);
      }
      if (accepted.outcome === 'failed') {
        return result(id, 'failed', accepted.reason, how, files, null, accepted.proof, attempts, usd);
      }
      await logRefused(ctx, id, attempt, [
        { rule: 'checks-or-gate', file: '', detail: accepted.feedback || accepted.reason },
      ]);
      continue;
    }

    await logRefused(ctx, id, attempt, step.inspection.findings);
  }

  return result(id, 'needs-person', 'both repair attempts were refused', how, files, null, null, attempts, usd);
}

interface MendStored {
  outcome: 'edited' | 'needs-person' | 'failed';
  retryable: boolean;
  answer: string;
  usd: number;
  seconds: number;
  exit: number;
  tools: Record<string, number>;
  inspection: Inspection;
  tree: string | null;
}

interface MendStep {
  outcome: 'accepted' | 'needs-person' | 'failed' | 'refused';
  reason: string;
  usd: number;
  inspection: Inspection;
  tree: string | null;
}

function mapMendStored(stored: MendStored): MendStep {
  if (stored.outcome === 'needs-person') {
    return {
      outcome: 'needs-person',
      reason: stored.answer || 'the model asked for a person',
      usd: stored.usd,
      inspection: stored.inspection,
      tree: null,
    };
  }
  if (stored.outcome === 'failed') {
    return {
      outcome: 'failed',
      reason: stored.answer || (stored.retryable ? 'the model could not be reached' : 'the model failed'),
      usd: stored.usd,
      inspection: stored.inspection,
      tree: null,
    };
  }
  if (stored.tree !== null && stored.inspection.ok) {
    return { outcome: 'accepted', reason: '', usd: stored.usd, inspection: stored.inspection, tree: stored.tree };
  }
  return {
    outcome: 'refused',
    reason: findingsReason(stored.inspection.findings),
    usd: stored.usd,
    inspection: stored.inspection,
    tree: null,
  };
}

async function mendAttempt(
  ctx: Context,
  id: string,
  clash: ClashCase,
  listMerged: Map<string, string>,
  attempt: number,
): Promise<MendStep> {
  const workDir = join(ctx.runDir, 'work', `${id}-${attempt}`);
  const sessionFile = join(ctx.runDir, 'work', `${id}-${attempt}.session.jsonl`);
  const key = `mend:${shortHash(clash.baseSha, clash.a.sha, clash.b.sha)}:${attempt}`;

  try {
    const stored = await effect<MendStored>(ctx.ledger, {
      key,
      what: `repair ${id} with Tirion, attempt ${attempt}`,
      facts: { id, attempt },
      find: async () => null,
      act: async () => {
        await exportTree(ctx.git, clash.tree, workDir);
        for (const [path, text] of listMerged) {
          await writeFile(join(workDir, path), text);
        }
        const [diffA, diffB] = await Promise.all([
          diffFromBase(ctx, clash.baseSha, clash.a.sha),
          diffFromBase(ctx, clash.baseSha, clash.b.sha),
        ]);
        const prompt = repairPrompt({ clash, diffA, diffB, feedback: previousFeedback(ctx, id) });
        const mendResult = await ctx.mend({
          dir: workDir,
          prompt,
          model: ctx.config.models.repair,
          capUsd: ctx.config.budgetUsd.repair,
          timeoutMs: MEND_TIMEOUT_MS,
          stateDir: ctx.runDir,
          sessionFile,
          modelKeys: ctx.modelKeys,
        });
        const back = await readBack(ctx.git, clash.tree, workDir);
        const inspection = await inspectRepair(ctx.git, {
          clash,
          before: beforeReader(ctx, clash),
          sides: sideReaders(ctx, clash),
          readBack: back,
        });
        let tree: string | null = null;
        if (mendResult.outcome === 'edited' && inspection.ok) {
          tree = await writeTree(ctx.git, clash.tree, back.changed);
        }
        return {
          outcome: mendResult.outcome,
          retryable: mendResult.retryable,
          answer: mendResult.answer,
          usd: mendResult.usd,
          seconds: mendResult.seconds,
          exit: mendResult.exit,
          tools: mendResult.tools,
          inspection,
          tree,
        };
      },
    });
    return mapMendStored(stored);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

async function listOnly(
  ctx: Context,
  id: string,
  clash: ClashCase,
  listMerged: Map<string, string>,
  files: string[],
  attempts: AttemptFacts[],
  usd: number,
  baseChecks: CommitChecks,
): Promise<PairResult> {
  const workDir = join(ctx.runDir, 'work', id);
  await exportTree(ctx.git, clash.tree, workDir);
  try {
    for (const [path, text] of listMerged) {
      await writeFile(join(workDir, path), text);
    }
    const back = await readBack(ctx.git, clash.tree, workDir);
    const inspection = await inspectRepair(ctx.git, {
      clash,
      before: beforeReader(ctx, clash),
      sides: sideReaders(ctx, clash),
      readBack: back,
    });
    if (!inspection.ok) {
      return result(id, 'needs-person', findingsReason(inspection.findings), 'lists', files, null, null, attempts, usd);
    }
    const tree = await writeTree(ctx.git, clash.tree, back.changed);
    const accepted = await acceptAndProve(ctx, id, clash, tree, baseChecks, 'lists');
    if (accepted.outcome === 'repaired') {
      return result(id, 'repaired', '', 'lists', files, accepted.car, accepted.proof, attempts, usd);
    }
    return result(id, 'failed', accepted.reason, 'lists', files, null, accepted.proof, attempts, usd);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

function stripText(text: string, max = 200): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3)}...`;
}

function logDone(ctx: Context, outcome: PairResult): void {
  ctx.ledger.write('repair.done', {
    id: outcome.id,
    outcome: outcome.outcome,
    reason: stripText(outcome.reason),
    how: outcome.how,
    files: outcome.files,
    car: outcome.car,
    proof:
      outcome.proof === null
        ? null
        : {
            sha: outcome.proof.sha,
            branch: outcome.proof.branch,
            pull: outcome.proof.pull,
            pullUrl: outcome.proof.pullUrl,
            ok: outcome.proof.ok,
          },
    attempts: outcome.attempts.map((attempt) => ({
      ...attempt,
      reason: stripText(attempt.reason),
      findings: attempt.findings.map((finding) => ({ ...finding, detail: stripText(finding.detail) })),
    })),
    usd: outcome.usd,
  });
}

export async function repairPair(
  ctx: Context,
  input: { baseSha: string; baseChecks: CommitChecks; a: Side; b: Side },
): Promise<PairResult> {
  const outcome = await run(ctx, input);
  logDone(ctx, outcome);
  return outcome;
}
