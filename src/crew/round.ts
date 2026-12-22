import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ToolRegistry,
  defineWorkflow,
  tool,
  toolStep,
  workflowEdge,
  type AgentWorkflowCheckpoint,
  type JsonObject,
} from '@future-agi/omega-core';
import type { Context } from '../context.js';
import type { RunModel } from './ask.js';
import { saveCheckpoint, readCheckpoint } from './checkpoint.js';
import { baseStep } from './round-base.js';
import { boardStep } from './round-board.js';
import { lookStep } from './round-look.js';
import { mendStep } from './round-mend.js';
import { noteStep } from './round-note.js';
import { planStep } from './round-plan.js';
import { emptyState, resultFromState, unwrapState, type RoundResult, type RoundSnapshot, type RoundState } from './round-model.js';
import { reapOrphans, stopChildren } from '../repair/orphans.js';

export const ROUND_WORKFLOW_VERSION = 'round-v1';

export interface RoundOptions {
  now?: () => Date;
  until?: Date;
  maxRepairsPerRound?: number;
  signal?: AbortSignal;
  run?: RunModel;
  previous?: RoundSnapshot | null;
  onStep?: (step: string) => void;
  onCheckpoint?: (checkpoint: AgentWorkflowCheckpoint) => Promise<void> | void;
}

interface StepHandler {
  (ctx: Context, options: RoundOptions, state: RoundState, previous: RoundSnapshot | null): Promise<RoundState>;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function objectOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function headsOf(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(objectOf(value))) {
    if (typeof item === 'string') out[key] = item;
  }
  return out;
}

function readPreviousSnapshot(ctx: Context): RoundSnapshot | null {
  const entries = ctx.ledger.entries();
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind === 'round.failed') return null;
    if (entry.kind === 'round.same') {
      return { baseSha: str(entry.baseSha), heads: headsOf(entry.heads), left: 0, outcome: 'same' };
    }
    if (entry.kind === 'round.done') {
      return {
        baseSha: str(entry.baseSha),
        heads: headsOf(entry.heads),
        left: num(entry.left),
        outcome: str(entry.outcome),
      };
    }
  }
  return null;
}

function makeTool(
  name: string,
  handler: StepHandler,
  ctx: Context,
  options: RoundOptions,
  previous: RoundSnapshot | null,
  errors: unknown[],
): ReturnType<typeof tool> {
  return tool({
    name,
    description: `The ${name} step of one First Train round.`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: true },
    execute: async (input: unknown) => {
      options.onStep?.(name);
      try {
        const state = name === 'look' ? emptyState() : unwrapState(input);
        const next = await handler(ctx, options, state, previous);
        return next as unknown as JsonObject;
      } catch (error) {
        errors.push(error);
        throw error;
      }
    },
  });
}

const handlers: Record<string, StepHandler> = {
  look: (_ctx, options, _state, previous) =>
    lookStep(_ctx, { now: options.now, previous }),
  base: (ctx, _options, state) => baseStep(ctx, state),
  plan: (ctx, options, state) =>
    planStep(
      ctx,
      {
        now: options.now,
        until: options.until,
        maxRepairsPerRound: options.maxRepairsPerRound,
        signal: options.signal,
        run: options.run ?? ctx.run,
      },
      state,
    ),
  mend: (ctx, options, state) =>
    mendStep(
      ctx,
      { now: options.now, until: options.until, signal: options.signal, run: options.run ?? ctx.run },
      state,
    ),
  board: (ctx, _options, state) => boardStep(ctx, state),
  note: (ctx, _options, state) => noteStep(ctx, state),
};

function buildWorkflow(ctx: Context, options: RoundOptions, previous: RoundSnapshot | null, errors: unknown[]) {
  const names = ['look', 'base', 'plan', 'mend', 'board', 'note'];
  const registry = new ToolRegistry({ validateInput: false });
  for (const name of names) {
    registry.register(makeTool(name, handlers[name]!, ctx, options, previous, errors));
  }
  const runtime = new OmegaRuntime({ tools: registry, autoTracing: false });
  const steps = names.map((name) => toolStep(name, name));
  const edges = [
    workflowEdge('look', 'base', { condition: { path: 'output.content.same', equals: false } }),
    workflowEdge('base', 'plan', { condition: { path: 'output.content.waiting', equals: false } }),
    workflowEdge('base', 'note', { condition: { path: 'output.content.waiting', equals: true } }),
    workflowEdge('plan', 'mend'),
    workflowEdge('mend', 'board'),
    workflowEdge('board', 'note'),
  ];
  const workflow = defineWorkflow({
    id: 'first-train-round',
    name: 'First Train round',
    version: ROUND_WORKFLOW_VERSION,
    steps,
    edges,
  });
  return { workflow, runtime };
}

function errorFromResult(resultError: string, captured: unknown[], hookError: unknown): Error {
  const source = hookError ?? captured[captured.length - 1];
  if (source instanceof Error) {
    const wrapped = new Error(source.message);
    wrapped.stack = source.stack ?? wrapped.stack;
    return wrapped;
  }
  const error = new Error(resultError !== '' ? resultError : 'The round failed.');
  return error;
}

function abortError(): Error {
  const error = new Error('The night was stopped.');
  error.name = 'AbortError';
  return error;
}

export async function runRound(ctx: Context, options: RoundOptions = {}): Promise<RoundResult> {
  await reapOrphans(ctx.ledger, ctx.runDir);
  const onAbort = (): void => {
    void stopChildren(ctx.runDir);
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });
  const previous = options.previous !== undefined ? options.previous : readPreviousSnapshot(ctx);
  const errors: unknown[] = [];
  let hookError: unknown;
  const { workflow, runtime } = buildWorkflow(ctx, options, previous, errors);
  const checkpointHook = options.onCheckpoint;
  const runner = new AgentWorkflowRunner({
    runtime,
    journal: false,
    maxSupersteps: 20,
    onCheckpoint: async (checkpoint) => {
      await saveCheckpoint(ctx.runDir, ROUND_WORKFLOW_VERSION, checkpoint);
      if (checkpointHook !== undefined) {
        try {
          await checkpointHook(checkpoint);
        } catch (error) {
          hookError = error;
          throw error;
        }
      }
    },
  });
  const checkpoint = await readCheckpoint(ctx.runDir, ROUND_WORKFLOW_VERSION);
  const runInput = {
    input: { round: (options.now ?? (() => new Date()))().toISOString() },
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  };
  try {
    const output = checkpoint !== null
      ? await runner.resume(workflow.workflow, runInput, { checkpoint })
      : await runner.run(workflow.workflow, runInput);
    if (output.status !== 'succeeded') {
      if (options.signal?.aborted === true) throw abortError();
      const record = objectOf(output.output);
      const message = typeof record.error === 'string' ? record.error : 'The round failed.';
      throw errorFromResult(message, errors, hookError);
    }
    const state = unwrapState(output.output) as RoundState;
    return resultFromState(state);
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
  }
}

export const round = runRound;
