import type { Context } from '../context.js';
import type { Entry, Ledger } from '../ledger/ledger.js';
import { entryKey } from '../ledger/keys.js';

export function spendEntries(entries: readonly Entry[]): number {
  const seen = new Set<string>();
  let total = 0;
  for (const entry of entries) {
    if (entry.kind !== 'agent.asked' && entry.kind !== 'repair.done') continue;
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    const usd = entry.usd;
    if (typeof usd === 'number' && Number.isFinite(usd)) total += usd;
  }
  return total;
}

export function spendUsd(ledger: Ledger): number {
  return spendEntries(ledger.entries());
}

export function nightBudget(ctx: Context): number {
  return ctx.config.budgetUsd?.night ?? 20;
}

export function overBudget(ctx: Context): boolean {
  return spendUsd(ctx.ledger) >= nightBudget(ctx);
}

export function ensureBudgetLogged(ctx: Context): boolean {
  if (!overBudget(ctx)) return false;
  if (ctx.ledger.entries().some((entry) => entry.kind === 'night.budget')) return true;
  ctx.ledger.write('night.budget', { usd: spendUsd(ctx.ledger), limit: nightBudget(ctx) });
  return true;
}
