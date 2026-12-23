import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gateKey, openMemory } from '../crew/memory.js';
import type { Context } from '../context.js';
import { commitMerge } from '../git/merge.js';
import { effect } from '../ledger/effects.js';
import { writeKeyed } from '../ledger/keys.js';
import { needsPerson } from '../queue/scout.js';
import { pairBody } from '../train/body.js';
import { pairBranch, type Car } from '../train/couple.js';
import { prove, failingGateIssues, gateNoAnswer, type Proof } from '../train/verify.js';
import { SONAR_NO_ANSWER } from '../train/ask-again.js';
import { blameCars, formatIssue, type BlamedCar } from '../train/blame.js';
import { duplicationLimit, gateBlameIssues, type Gate, type GateIssue } from '../sonar/gate.js';
import type { CommitChecks } from '../train/checks.js';
import { replaceSideNames, shortHash } from '../util/text.js';
import { removeTempDir } from '../util/temp.js';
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
  retryable: boolean;
  reason: string;
  how: 'lists' | 'tirion' | 'lists+tirion' | null;
  files: string[];
  car: Car | null;
  proof: Proof | null;
  attempts: AttemptFacts[];
  usd: number;
  gateBlame?: number;
  gateBlameFails?: boolean;
  kind?: string;
}

const REPAIR_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 2;

function attemptTimeout(): number {
  return REPAIR_TIMEOUT_MS;
}

function sideReaders(ctx: Context, clash: ClashCase): { base: Reader; a: Reader; b: Reader } {
  return {
    base: (path) => readBlob(ctx.git, clash.baseSha, path),
    a: (path) => readBlob(ctx.git, clash.mergedA, path),
    b: (path) => readBlob(ctx.git, clash.treeB, path),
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

function commitMessage(clash: ClashCase, who: 'tirion' | 'lists', files: readonly string[]): string {
  const subject = `Repair the clash between ${clash.a.number} and ${clash.b.number}`;
  const writer = who === 'tirion' ? 'Tirion wrote this repair.' : 'Code kept both lists.';
  if (files.length === 0) return `${subject}\n\n${writer}`;
  return `${subject}\n\nFiles: ${files.join(', ')}\n\n${writer}`;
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
  retryable = false,
): PairResult {
  return { id, outcome, retryable, reason, how, files, car, proof, attempts, usd };
}

function emptyInspection(): Inspection {
  return { ok: false, findings: [], kept: { a: 0, b: 0 } };
}

async function logRefused(
  ctx: Context,
  id: string,
  attempt: number,
  findings: readonly Finding[],
  commits: string,
): Promise<void> {
  for (const finding of findings) {
    const key = `${id}:${attempt}:${commits}:${finding.rule}:${finding.file}:${finding.detail}`;
    writeKeyed(ctx.ledger, 'repair.refused', key, {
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
  outcome: 'repaired' | 'refused' | 'failed' | 'needs-person';
  retryable: boolean;
  reason: string;
  proof: Proof | null;
  car: Car | null;
  feedback: string;
  files: string[];
  gateBlame?: number;
  gateBlameFails?: boolean;
}

async function changedFiles(ctx: Context, clash: ClashCase, tree: string): Promise<string[]> {
  const { stdout } = await ctx.git.git(['diff', '--name-only', '-z', '--no-renames', clash.tree, tree]);
  return stdout.split('\0').filter((path) => path !== '');
}

async function issuesForGate(ctx: Context, pull: number): Promise<GateIssue[]> {
  if (ctx.gate === null) return [];
  try {
    return await gateBlameIssues(ctx.gate, { pullRequest: pull });
  } catch {
    return [];
  }
}

function pairCars(clash: ClashCase): Car[] {
  return [clash.a, clash.b].map((side) => ({
    id: String(side.number),
    numbers: [side.number],
    title: side.title,
    sha: side.sha,
  }));
}

function gateDetail(reason: string): string {
  const prefix = 'The quality gate failed: ';
  return reason.startsWith(prefix) ? reason.slice(prefix.length) : reason;
}

function hasCopiedLines(issue: GateIssue): boolean {
  return issue.rule !== 'duplication' || (issue.duplicatedLines ?? 0) > 0;
}

function gateFeedback(gate: Gate, issues: readonly GateIssue[]): string {
  const lines = issues.map(formatIssue).slice(0, 20);
  return [gate.reason, ...lines].filter((line) => line !== '').join('\n');
}

function percentText(value: string): string {
  return value.endsWith('%') ? value : `${value}%`;
}

function repairWorksReason(gate: Gate): string {
  const lead = 'The repair works and all checks pass.';
  const failure = gate.failed.find((item) => item.metric.includes('duplicated_lines_density'));
  if (failure === undefined) return `${lead} SonarQube failed the gate: ${gateDetail(gate.reason)}`;
  return `${lead} SonarQube counts ${percentText(failure.actual)} copied lines in files the pull requests brought, the limit is ${percentText(failure.limit)}.`;
}

async function blameFailingCar(
  ctx: Context,
  id: string,
  clash: ClashCase,
  gate: Gate,
  issues: readonly GateIssue[],
): Promise<{ pull: number; reason: string } | null> {
  const limit = duplicationLimit(gate.failed) ?? undefined;
  const blamed = await blameCars(ctx.git, {
    baseSha: clash.baseSha,
    cars: pairCars(clash),
    issues,
    ...(limit === undefined ? {} : { limit }),
  });
  const owner = pairOwner(blamed.cars);
  if (owner === null || !owner.failsAlone) return null;
  const pull = owner.car.numbers[0]!;
  const reason = `${pull} does not pass the quality gate by itself: ${gateDetail(gate.reason)}`;
  ctx.ledger.write('gate.blamed', { id, pullRequest: pull, reason });
  return { pull, reason };
}

function refused(proof: Proof, feedback: string, files: string[]): Accepted {
  return {
    outcome: 'refused',
    retryable: false,
    reason: 'the checks or the gate failed',
    proof,
    car: null,
    feedback,
    files,
  };
}

async function gateOnlyRefusal(
  ctx: Context,
  id: string,
  clash: ClashCase,
  files: string[],
  proof: Proof,
): Promise<Accepted> {
  const gate = proof.gate!;
  const issues = await issuesForGate(ctx, proof.pull);
  const active = issues.filter(hasCopiedLines);
  const inRepaired = active.filter((issue) => files.includes(issue.file));
  if (active.length === 0 || inRepaired.length > 0) {
    return refused(proof, gateFeedback(gate, inRepaired.length > 0 ? inRepaired : active), files);
  }
  const blamed = await blameFailingCar(ctx, id, clash, gate, issues);
  if (blamed === null) {
    return {
      outcome: 'needs-person',
      retryable: false,
      reason: repairWorksReason(gate),
      proof,
      car: null,
      feedback: '',
      files,
    };
  }
  return {
    outcome: 'needs-person',
    retryable: false,
    reason: blamed.reason,
    proof,
    car: null,
    feedback: '',
    files,
    gateBlame: blamed.pull,
    gateBlameFails: true,
  };
}

function pairOwner(cars: readonly BlamedCar[]): BlamedCar | null {
  let best: BlamedCar | null = null;
  for (const car of cars) {
    if (best === null) {
      best = car;
      continue;
    }
    if (car.duplicatedLines > best.duplicatedLines) best = car;
    else if (car.duplicatedLines === best.duplicatedLines && car.issueCount > best.issueCount) best = car;
  }
  return best;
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
  const files = await changedFiles(ctx, clash, tree);
  const sha = await commitMerge(ctx.git, tree, [clash.mergedA, clash.b.sha], commitMessage(clash, how, files), date, ctx.ledger.run);
  const branch = pairBranch(clash.baseSha, [clash.a.sha, clash.b.sha, tree], ctx.ledger.run);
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
        retryable: true,
        reason: error instanceof Error ? error.message : 'the network was unavailable',
        proof: null,
        car: null,
        feedback: '',
        files,
      };
    }
    throw error;
  }

  if (proof.ok) {
    const car: Car = { id, numbers: [clash.a.number, clash.b.number], title: pairTitle(clash), sha: proof.sha };
    return { outcome: 'repaired', retryable: false, reason: '', proof, car, feedback: '', files };
  }

  if (!proof.checks.finished) {
    return { outcome: 'failed', retryable: false, reason: 'the checks did not finish', proof, car: null, feedback: '', files };
  }

  if (proof.verdict.ok && gateNoAnswer(proof.gate)) {
    return { outcome: 'failed', retryable: true, reason: SONAR_NO_ANSWER, proof, car: null, feedback: '', files };
  }

  const gateFailed = proof.gate !== null && !proof.gate.passed;
  if (proof.verdict.ok && gateFailed) {
    return gateOnlyRefusal(ctx, id, clash, files, proof);
  }
  const tests = proof.verdict.newFailures.map((failure) =>
    failure.test === null ? `check ${failure.check}` : failure.test,
  );
  const lines = tests.length > 0 ? tests : await failingGateIssues(ctx, proof.pull).catch(() => [] as string[]);
  const feedback = [gateFailed ? proof.gate!.reason : '', ...lines.slice(0, 20)]
    .filter((line) => line !== '')
    .join('\n');
  return refused(proof, feedback, files);
}

interface RunInput {
  baseSha: string;
  baseChecks: CommitChecks;
  a: Side;
  b: Side;
  failures?: string[];
}

function protectedClash(
  id: string,
  clash: ClashCase,
  files: string[],
  attempts: AttemptFacts[],
  usd: number,
): PairResult | null {
  for (const file of clash.clashing) {
    const protectedReason = needsPerson([file.path]);
    if (protectedReason !== null) {
      return result(id, 'needs-person', protectedReason, null, files, null, null, attempts, usd);
    }
    if (file.kind === 'other') {
      return result(
        id,
        'needs-person',
        `the clash in ${file.path} is not a plain text edit`,
        null,
        files,
        null,
        null,
        attempts,
        usd,
      );
    }
  }
  return null;
}

interface ListMergeFiles {
  listMerged: Map<string, string>;
  remaining: ClashFile[];
  sameFix: string;
}

async function mergeListFiles(ctx: Context, clash: ClashCase): Promise<ListMergeFiles> {
  const listMerged = new Map<string, string>();
  const remaining: ClashFile[] = [];
  let sameFix = '';
  for (const file of clash.clashing) {
    if (!canMergeLists(file.path)) {
      remaining.push(file);
      continue;
    }
    const text = await readBlob(ctx.git, clash.tree, file.path);
    const merged = text === null ? { ok: false as const, reason: '' } : mergeLists(text);
    if (merged.ok) {
      listMerged.set(file.path, merged.text);
    } else if (merged.reason.startsWith('both add nearly the same entry:')) {
      if (sameFix === '') sameFix = merged.reason;
      remaining.push(file);
    } else {
      remaining.push(file);
    }
  }
  return { listMerged, remaining, sameFix };
}

async function runTirionAttempts(
  ctx: Context,
  input: RunInput,
  clash: ClashCase,
  listMerged: Map<string, string>,
  how: PairResult['how'],
  id: string,
  files: string[],
  commits: string,
): Promise<PairResult> {
  const attempts: AttemptFacts[] = [];
  let usd = 0;
  let lastTree: string | null = null;
  let lastFiles = files;
  let lastRefusal = '';
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const step = await mendAttempt(ctx, id, clash, listMerged, attempt, input.failures);
    lastFiles = step.files;
    usd += step.usd;
    attempts.push({
      attempt,
      how: 'tirion',
      outcome: step.outcome,
      reason: step.reason,
      usd: step.usd,
      findings: step.inspection.findings,
    });
    writeKeyed(ctx.ledger, 'repair.attempt', `${id}:${attempt}:${commits}`, {
      id,
      attempt,
      outcome: step.outcome,
      seconds: step.seconds,
      usd: step.usd,
      tools: step.tools,
      files: step.files,
      findings: step.inspection.findings,
      answer: step.answer.slice(0, 500),
    });

    if (step.outcome === 'needs-person') {
      return result(id, 'needs-person', step.reason, how, lastFiles, null, null, attempts, usd);
    }
    if (step.outcome === 'failed') {
      return result(id, 'failed', step.reason, how, lastFiles, null, null, attempts, usd, step.retryable);
    }
    if (step.outcome === 'accepted' && step.tree !== null) {
      if (lastTree !== null && step.tree === lastTree) {
        return result(
          id,
          'needs-person',
          lastRefusal || 'the second attempt made the same tree as the first',
          how,
          lastFiles,
          null,
          null,
          attempts,
          usd,
        );
      }
      const accepted = await acceptAndProve(ctx, id, clash, step.tree, input.baseChecks, 'tirion');
      lastFiles = accepted.files;
      if (accepted.outcome === 'repaired') {
        return result(id, 'repaired', '', how, accepted.files, accepted.car, accepted.proof, attempts, usd);
      }
      if (accepted.outcome === 'failed') {
        return result(id, 'failed', accepted.reason, how, accepted.files, null, accepted.proof, attempts, usd, accepted.retryable);
      }
      if (accepted.outcome === 'needs-person') {
        const outcome = result(id, 'needs-person', accepted.reason, how, accepted.files, null, accepted.proof, attempts, usd);
        if (accepted.gateBlame !== undefined) outcome.gateBlame = accepted.gateBlame;
        if (accepted.gateBlameFails !== undefined) outcome.gateBlameFails = accepted.gateBlameFails;
        return outcome;
      }
      lastTree = step.tree;
      lastRefusal = accepted.feedback || accepted.reason;
      await logRefused(
        ctx,
        id,
        attempt,
        [{ rule: 'checks-or-gate', file: '', detail: lastRefusal }],
        commits,
      );
      continue;
    }
    await logRefused(ctx, id, attempt, step.inspection.findings, commits);
  }
  return result(id, 'needs-person', 'both repair attempts were refused', how, lastFiles, null, null, attempts, usd);
}

async function run(ctx: Context, input: RunInput, commits: string): Promise<PairResult> {
  const id = `${input.a.number}+${input.b.number}`;
  const clash = await openClash(ctx.git, { baseSha: input.baseSha, a: input.a, b: input.b, runId: ctx.ledger.run });
  const files = clash.clashing.map((file) => file.path);
  const blocked = protectedClash(id, clash, files, [], 0);
  if (blocked !== null) return blocked;

  const { listMerged, remaining, sameFix } = await mergeListFiles(ctx, clash);
  if (sameFix !== '') {
    const outcome = result(id, 'needs-person', sameFix, null, files, null, null, [], 0);
    outcome.kind = 'same-fix';
    return outcome;
  }
  const hasFailures = input.failures !== undefined && input.failures.length > 0;
  const failuresOnly = clash.clashing.length === 0 && hasFailures;
  if (remaining.length === 0 && !failuresOnly) {
    return listOnly(ctx, id, clash, listMerged, files, [], 0, input.baseChecks);
  }
  const how: PairResult['how'] = listMerged.size > 0 ? 'lists+tirion' : 'tirion';
  return runTirionAttempts(ctx, input, clash, listMerged, how, id, files, commits);
}

interface MendStored {
  outcome: 'edited' | 'needs-person' | 'failed' | 'refused';
  retryable: boolean;
  answer: string;
  usd: number;
  seconds: number;
  exit: number;
  tools: Record<string, number>;
  files: string[];
  inspection: Inspection;
  tree: string | null;
}

interface MendStep {
  outcome: 'accepted' | 'needs-person' | 'failed' | 'refused';
  retryable: boolean;
  reason: string;
  usd: number;
  seconds: number;
  exit: number;
  tools: Record<string, number>;
  answer: string;
  files: string[];
  inspection: Inspection;
  tree: string | null;
}

interface RetryableError extends Error {
  retryable?: boolean;
  usd?: number;
  seconds?: number;
  exit?: number;
  tools?: Record<string, number>;
  answer?: string;
}

function mapMendStored(stored: MendStored, a: number, b: number): MendStep {
  const base = {
    retryable: stored.retryable,
    usd: stored.usd,
    seconds: stored.seconds,
    exit: stored.exit,
    tools: stored.tools,
    answer: stored.answer,
    files: stored.files,
    inspection: stored.inspection,
  };
  if (stored.outcome === 'needs-person') {
    const reason = replaceSideNames(stored.answer, String(a), String(b)) || 'the model asked for a person';
    return { ...base, outcome: 'needs-person', reason, tree: null };
  }
  if (stored.outcome === 'failed') {
    return { ...base, outcome: 'failed', reason: stored.answer || 'the model failed', tree: null };
  }
  if (stored.outcome === 'edited' && stored.tree !== null && stored.inspection.ok) {
    return { ...base, outcome: 'accepted', reason: '', tree: stored.tree };
  }
  return { ...base, outcome: 'refused', reason: findingsReason(stored.inspection.findings), tree: null };
}

const ASKED_OUTSIDE_DETAIL = 'asked for something outside its folder, or for a tool it does not have';

function askedOutsideInspection(): Inspection {
  return {
    ok: false,
    findings: [{ rule: 'asked-outside', file: '', detail: ASKED_OUTSIDE_DETAIL }],
    kept: { a: 0, b: 0 },
  };
}

function retryableThrown(
  result: {
    answer: string;
    usd: number;
    seconds: number;
    exit: number;
    tools: Record<string, number>;
  },
  message?: string,
): RetryableError {
  const error = new Error(message ?? (result.answer || 'the model could not be reached; try again later')) as RetryableError;
  error.retryable = true;
  error.usd = result.usd;
  error.seconds = result.seconds;
  error.exit = result.exit;
  error.tools = result.tools;
  error.answer = result.answer;
  return error;
}

function ranOutOfTime(result: { timedOut?: boolean; exit: number }): boolean {
  return result.timedOut === true || result.exit === 143 || result.exit === 124;
}

async function storedAttempt(
  ctx: Context,
  id: string,
  attempt: number,
  clash: ClashCase,
  workDir: string,
  sessionFile: string,
  listMerged: Map<string, string>,
  failures?: string[],
): Promise<MendStored> {
  await exportTree(ctx.git, clash.tree, workDir);
  for (const [path, text] of listMerged) {
    await writeFile(join(workDir, path), text);
  }
  const [diffA, diffB] = await Promise.all([
    diffFromBase(ctx, clash.baseSha, clash.a.sha),
    diffFromBase(ctx, clash.baseSha, clash.b.sha),
  ]);
  const prompt = repairPrompt({ clash, diffA, diffB, feedback: previousFeedback(ctx, id), failures });
  const mendResult = await ctx.mend({
    dir: workDir,
    prompt,
    model: ctx.config.models.repair,
    capUsd: ctx.config.budgetUsd.repair,
    timeoutMs: attemptTimeout(),
    sessionFile,
    modelKeys: ctx.modelKeys,
    githubToken: ctx.token,
    runDir: ctx.runDir,
    pair: id,
  });
  if (mendResult.sessionRefused === true) {
    ctx.ledger.write('session.refused', { id, attempt });
  }
  if (mendResult.retryable) {
    ctx.ledger.write('repair.interrupted', {
      id,
      attempt,
      usd: mendResult.usd,
      seconds: mendResult.seconds,
      exit: mendResult.exit,
    });
    const message = ranOutOfTime(mendResult)
      ? `Tirion ran out of time after ${mendResult.seconds} seconds.`
      : undefined;
    throw retryableThrown(mendResult, message);
  }
  const common = {
    retryable: false,
    answer: mendResult.answer,
    usd: mendResult.usd,
    seconds: mendResult.seconds,
    exit: mendResult.exit,
    tools: mendResult.tools,
  };
  if (mendResult.exitClassification === 'permission_fail') {
    return {
      ...common,
      outcome: 'refused',
      files: [],
      inspection: askedOutsideInspection(),
      tree: null,
    };
  }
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
    ...common,
    outcome: mendResult.outcome,
    files: back.changed.map((file) => file.path),
    inspection,
    tree,
  };
}

function failedStep(error: RetryableError): MendStep {
  return {
    outcome: 'failed',
    retryable: true,
    reason: error.message,
    usd: error.usd ?? 0,
    seconds: error.seconds ?? 0,
    exit: error.exit ?? 0,
    tools: error.tools ?? {},
    answer: error.answer ?? '',
    files: [],
    inspection: emptyInspection(),
    tree: null,
  };
}

async function mendAttempt(
  ctx: Context,
  id: string,
  clash: ClashCase,
  listMerged: Map<string, string>,
  attempt: number,
  failures?: string[],
): Promise<MendStep> {
  const workDir = await mkdtemp(join(tmpdir(), 'first-train-repair-'));
  const sessionFile = join(ctx.runDir, 'sessions', `${id}-${attempt}.session.jsonl.gz`);
  const key = `mend:${shortHash(clash.baseSha, clash.a.sha, clash.b.sha, clash.tree, ...(failures ?? []))}:${attempt}`;
  try {
    const stored = await effect<MendStored>(ctx.ledger, {
      key,
      what: `repair ${id} with Tirion, attempt ${attempt}`,
      facts: { id, attempt },
      find: async () => null,
      act: () => storedAttempt(ctx, id, attempt, clash, workDir, sessionFile, listMerged, failures),
    });
    return mapMendStored(stored, clash.a.number, clash.b.number);
  } catch (error) {
    if (isRetryable(error)) return failedStep(error as RetryableError);
    throw error;
  } finally {
    await removeTempDir(workDir);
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
  const workDir = await mkdtemp(join(tmpdir(), 'first-train-repair-'));
  try {
    await exportTree(ctx.git, clash.tree, workDir);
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
      return result(id, 'repaired', '', 'lists', accepted.files, accepted.car, accepted.proof, attempts, usd);
    }
    if (accepted.outcome === 'needs-person') {
      const outcome = result(id, 'needs-person', accepted.reason, 'lists', accepted.files, null, accepted.proof, attempts, usd);
      if (accepted.gateBlame !== undefined) outcome.gateBlame = accepted.gateBlame;
      if (accepted.gateBlameFails !== undefined) outcome.gateBlameFails = accepted.gateBlameFails;
      return outcome;
    }
    return result(id, 'failed', accepted.reason, 'lists', accepted.files, null, accepted.proof, attempts, usd, accepted.retryable);
  } finally {
    await removeTempDir(workDir);
  }
}

function stripText(text: string, max = 200): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 3)}...`;
}

function logDone(ctx: Context, outcome: PairResult, commits: string): void {
  const attemptNumbers = outcome.attempts.map((attempt) => attempt.attempt).join(',');
  writeKeyed(ctx.ledger, 'repair.done', `${outcome.id}:${attemptNumbers}:${commits}`, {
    id: outcome.id,
    outcome: outcome.outcome,
    retryable: outcome.retryable,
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
    ...(outcome.gateBlame === undefined ? {} : { gateBlame: outcome.gateBlame }),
  });
}

function storeGateBlame(ctx: Context, input: { a: Side; b: Side }, outcome: PairResult): void {
  if (outcome.gateBlame === undefined) return;
  if (outcome.gateBlameFails === false) return;
  const side = input.a.number === outcome.gateBlame ? input.a : input.b;
  const memory = openMemory(join(ctx.runDir, '..', 'memory.jsonl'));
  memory.put({
    key: gateKey(side.sha),
    run: ctx.ledger.run,
    kind: 'gate',
    outcome: 'dropped',
    facts: {
      carSha: side.sha,
      reason: outcome.reason,
      issues: outcome.reason === '' ? [] : [outcome.reason],
    },
  });
}

export async function repairPair(
  ctx: Context,
  input: { baseSha: string; baseChecks: CommitChecks; a: Side; b: Side; failures?: string[] },
): Promise<PairResult> {
  const commits = shortHash(input.baseSha, input.a.sha, input.b.sha);
  const outcome = await run(ctx, input, commits);
  storeGateBlame(ctx, input, outcome);
  logDone(ctx, outcome, commits);
  return outcome;
}
