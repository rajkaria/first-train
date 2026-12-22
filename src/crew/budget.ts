import { byText } from '../util/text.js';
import type { Context } from '../context.js';
import type { Entry, Ledger } from '../ledger/ledger.js';
import { entryKey } from '../ledger/keys.js';

export interface SpendRole {
  role: string;
  usd: number;
  tokensIn: number;
  tokensOut: number;
  calls: number;
  seqs: number[];
}

export interface SpendSummary {
  total: number;
  byRole: SpendRole[];
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (typeof value !== 'object' || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort(byText)) {
    out[key] = sortValue((value as Record<string, unknown>)[key]);
  }
  return out;
}

function contentKey(entry: Entry): string {
  const facts: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entry)) {
    if (key === 'seq' || key === 'at' || key === 'run') continue;
    facts[key] = value;
  }
  return `${entry.kind}:${JSON.stringify(sortValue(facts))}`;
}

function spendKey(entry: Entry): string {
  if (typeof entry.key === 'string' && entry.key !== '') return entryKey(entry);
  if (entry.kind === 'agent.asked') {
    const question = typeof entry.question === 'string' && entry.question !== '' ? entry.question : '';
    const role = typeof entry.role === 'string' ? entry.role : '';
    if (question !== '') return `agent.asked:${role}:${question}`;
    return contentKey(entry);
  }
  return entryKey(entry);
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function addRole(
  map: Map<string, SpendRole>,
  role: string,
  entry: Entry,
  options: { tokens: boolean; calls: boolean },
): void {
  const current = map.get(role) ?? { role, usd: 0, tokensIn: 0, tokensOut: 0, calls: 0, seqs: [] };
  current.usd += num(entry.usd);
  if (options.tokens) {
    current.tokensIn += num(entry.tokensIn);
    current.tokensOut += num(entry.tokensOut);
  }
  if (options.calls) current.calls += 1;
  current.seqs.push(entry.seq);
  map.set(role, current);
}

function repairIdsWithAttempts(entries: readonly Entry[]): Set<string> {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'repair.attempt') continue;
    const id = str(entry.id);
    if (id !== '') ids.add(id);
  }
  return ids;
}

export function spendSummary(entries: readonly Entry[]): SpendSummary {
  const map = new Map<string, SpendRole>();
  const seen = new Set<string>();
  const attempted = repairIdsWithAttempts(entries);
  let total = 0;
  for (const entry of entries) {
    const key = spendKey(entry);
    if (seen.has(key)) continue;
    if (entry.kind === 'agent.asked') {
      seen.add(key);
      addRole(map, str(entry.role) || 'unknown', entry, { tokens: true, calls: true });
      total += num(entry.usd);
    } else if (entry.kind === 'repair.attempt') {
      seen.add(key);
      addRole(map, 'tirion', entry, { tokens: false, calls: false });
      total += num(entry.usd);
    } else if (entry.kind === 'repair.done') {
      if (attempted.has(str(entry.id))) continue;
      seen.add(key);
      addRole(map, 'tirion', entry, { tokens: false, calls: false });
      total += num(entry.usd);
    }
  }
  const byRole = [...map.values()].sort((a, b) => b.usd - a.usd || a.role.localeCompare(b.role));
  return { total, byRole };
}

export function spendEntries(entries: readonly Entry[]): number {
  return spendSummary(entries).total;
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
