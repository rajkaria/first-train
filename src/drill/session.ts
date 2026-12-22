import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import type { Config } from '../config.js';
import type { Context } from '../context.js';
import type { RunModel } from '../crew/ask.js';
import { runRound } from '../crew/round.js';
import type { RoundResult } from '../crew/round-model.js';
import { openLedger, type Ledger } from '../ledger/ledger.js';
import { openDrillRepo, createWorldRepo } from './world-git.js';
import { createWorldGitHub } from './world-github.js';
import { configOf, DRILL_NOW } from './scenario.js';
import { questionOf, scriptedMend, scriptedReply, sonarGate } from './stubs.js';
import { readWorld, updateWorld, type Hook } from './world.js';

export interface SessionOptions {
  sideDir: string;
  hook: Hook;
  config?: Config;
  brokenEffects?: boolean;
}

export interface DrillSession {
  ctx: Context;
  ledger: Ledger;
  worldFile: string;
  close(): Promise<void>;
}

function brokenEffectLedger(ledger: Ledger): Ledger {
  return {
    run: ledger.run,
    file: ledger.file,
    get closed() {
      return ledger.closed === true;
    },
    write: (kind, facts) => ledger.write(kind, facts),
    entries: () => ledger.entries().filter((entry) => entry.kind !== 'effect.done'),
    close: () => ledger.close(),
  };
}

export function checkpointPoint(checkpoint: AgentWorkflowCheckpoint): string {
  const completed = checkpoint.completedNodeIds;
  const last = completed.length > 0 ? completed[completed.length - 1]! : '';
  return `checkpoint:${checkpoint.phase}:${checkpoint.superstep}:${last}`;
}

export async function openSession(options: SessionOptions): Promise<DrillSession> {
  const config = options.config ?? configOf();
  const worldFile = join(options.sideDir, 'world.json');
  const runDir = join(options.sideDir, 'run');
  await mkdir(runDir, { recursive: true });
  const rawLedger = openLedger(join(runDir, 'ledger.jsonl'), 'drill');
  const ledger = options.brokenEffects === true ? brokenEffectLedger(rawLedger) : rawLedger;
  const mirror = openDrillRepo(join(options.sideDir, 'mirror.git'));
  const git = createWorldRepo(
    mirror,
    join(options.sideDir, 'origin.git'),
    worldFile,
    config.repo,
    config.checks.map((check) => check.name),
    options.hook,
  );
  const github = createWorldGitHub(worldFile, options.hook);
  const run: RunModel = async (request) => {
    const reply = scriptedReply(request);
    const question = questionOf(request);
    await updateWorld(worldFile, (state) => {
      const priorSame = state.modelCalls.filter((call) => call.question === question).length;
      const answeredBefore = ledger
        .entries()
        .filter(
          (entry) =>
            entry.kind === 'agent.asked' &&
            entry.role === request.role &&
            entry.question === question &&
            entry.problem === '',
        ).length;
      state.modelCalls.push({ role: request.role, question, priorSame, answeredBefore });
    });
    await options.hook(`effect:model:${request.role}:${question}`);
    return reply;
  };
  const gate = sonarGate({
    analyses: async () =>
      (await readWorld(worldFile)).owned.map((owned) => ({
        number: owned.pull.number,
        sha: owned.pull.headSha,
      })),
  });
  const ctx: Context = {
    config,
    github,
    git,
    ledger,
    token: 'drill-token',
    runDir,
    gate,
    modelKeys: {},
    mend: scriptedMend,
    run,
    close: async () => rawLedger.close(),
  };
  return {
    ctx,
    ledger: rawLedger,
    worldFile,
    close: async () => rawLedger.close(),
  };
}

export async function runDrillRound(
  session: DrillSession,
  hook: Hook,
  onStep?: (step: string) => void,
): Promise<RoundResult> {
  return runRound(session.ctx, {
    now: () => new Date(DRILL_NOW),
    onCheckpoint: async (checkpoint) => {
      await hook(checkpointPoint(checkpoint));
    },
    ...(onStep === undefined ? {} : { onStep }),
  });
}
