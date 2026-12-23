import type { Context } from '../context.js';
import type { Gate } from '../sonar/gate.js';
import { readGate } from '../sonar/gate.js';
import { readChecks, type CommitChecks } from './checks.js';
import { askAgain } from './ask-again.js';

export interface ProofWaitInput {
  branch: string;
  pull: number;
  sha: string;
  baseSha: string;
  asked: boolean;
}

export interface ProofWaitResult {
  sha: string;
  checks: CommitChecks;
  gate: Gate | null;
  asked: boolean;
}

const POLL_MS = 20_000;
const ASK_AGAIN_MS = 6 * 60_000;
const FIRST_GATE_MS = 20 * 60_000;
const SECOND_GATE_MS = 10 * 60_000;
const CHECK_SLACK_MS = 15 * 60_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function timedOut(gate: Gate): Gate {
  return {
    ...gate,
    state: 'error',
    passed: false,
    reason: 'Sonar did not answer before the timeout. Check the Sonar dashboard and try again.',
  };
}

function checksDeps(ctx: Context) {
  return { github: ctx.github, repo: ctx.config.repo, config: ctx.config };
}

interface WaitState {
  sha: string;
  asked: boolean;
  checks: CommitChecks;
  gate: Gate;
  gateDeadline: number;
  checksDeadline: number;
}

function shouldAsk(state: WaitState, now: number, openedAt: number): boolean {
  return (
    !state.asked &&
    state.gate.state === 'waiting' &&
    state.checks.finished &&
    now - openedAt >= ASK_AGAIN_MS &&
    now < state.gateDeadline
  );
}

function allDone(state: WaitState, now: number): boolean {
  const checksDone = state.checks.finished || state.checksDeadline <= now;
  const gateDone = state.gate.state !== 'waiting' || state.gateDeadline <= now;
  return checksDone && gateDone;
}

function sleepFor(state: WaitState, now: number): number {
  const leftChecks = !state.checks.finished && state.checksDeadline > now ? state.checksDeadline - now : POLL_MS;
  const leftGate = state.gate.state === 'waiting' && state.gateDeadline > now ? state.gateDeadline - now : POLL_MS;
  return Math.min(POLL_MS, leftChecks, leftGate);
}

export async function waitForProof(ctx: Context, input: ProofWaitInput): Promise<ProofWaitResult> {
  const deps = ctx.gate!;
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  const openedAt = now();
  const checkMs = (ctx.config.checkMinutes * 60_000) + CHECK_SLACK_MS;
  const state: WaitState = {
    sha: input.sha,
    asked: input.asked,
    checks: await readChecks(checksDeps(ctx), input.sha),
    gate: await readGate(deps, { pullRequest: input.pull, sha: input.sha }),
    gateDeadline: openedAt + (input.asked ? SECOND_GATE_MS : FIRST_GATE_MS),
    checksDeadline: openedAt + checkMs,
  };
  for (;;) {
    const t = now();
    if (state.gate.state === 'waiting' && state.gateDeadline <= t) state.gate = timedOut(state.gate);
    if (shouldAsk(state, t, openedAt)) {
      const rotated = await askAgain(ctx, { branch: input.branch, old: state.sha, baseSha: input.baseSha });
      state.sha = rotated.sha;
      state.asked = true;
      state.gateDeadline = t + SECOND_GATE_MS;
      state.checksDeadline = t + checkMs;
      state.checks = await readChecks(checksDeps(ctx), state.sha);
      state.gate = await readGate(deps, { pullRequest: input.pull, sha: state.sha });
      continue;
    }
    if (allDone(state, t)) break;
    await sleep(sleepFor(state, t));
    if (now() === t) break;
    const after = now();
    if (!state.checks.finished && state.checksDeadline > after) {
      state.checks = await readChecks(checksDeps(ctx), state.sha);
    }
    if (state.gate.state === 'waiting' && state.gateDeadline > after) {
      state.gate = await readGate(deps, { pullRequest: input.pull, sha: state.sha });
    }
  }
  if (state.gate.state === 'waiting') state.gate = timedOut(state.gate);
  return { sha: state.sha, checks: state.checks, gate: state.gate, asked: state.asked };
}
