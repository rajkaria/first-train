import type { Context } from '../context.js';
import { baseline } from '../train/verify.js';
import type { RoundState } from './round-model.js';

export async function baseStep(ctx: Context, state: RoundState): Promise<RoundState> {
  const checks = await baseline(ctx, state.baseSha);
  if (!checks.finished) {
    return {
      ...state,
      baseChecks: checks,
      waiting: true,
      outcome: 'waiting',
      reason: 'The base checks did not finish.',
    };
  }
  return { ...state, baseChecks: checks, waiting: false };
}
