import { existsSync, readFileSync } from 'node:fs';
import { readLedger } from '../ledger/ledger.js';
import { entryKey } from '../ledger/keys.js';
import { spendEntries } from '../crew/budget.js';
import type { WorldCounts, WorldModelCall, WorldState } from './world.js';

export interface ComparisonLine {
  name: string;
  ok: boolean;
  detail?: string;
}

export interface CompareInput {
  controlTree: string | null;
  drillTree: string | null;
  controlCounts: WorldCounts;
  world: WorldState;
  ledgerFile: string;
  controlLedgerFile: string;
}

function line(name: string, ok: boolean, detail: string): ComparisonLine {
  return detail === '' ? { name, ok } : { name, ok, detail };
}

function checkLedger(file: string): ComparisonLine {
  const name = 'Ledger has no torn or repeated effect lines';
  if (!existsSync(file)) return line(name, false, 'the ledger file is missing');
  const raw = readFileSync(file, 'utf8');
  if (raw === '') return line(name, false, 'the ledger is empty');
  if (!raw.endsWith('\n')) return line(name, false, 'the last line is torn');
  const lines = raw.slice(0, -1).split('\n');
  const doneKeys = new Set<string>();
  for (let index = 0; index < lines.length; index += 1) {
    const text = lines[index]!;
    let parsed: Record<string, unknown>;
    try {
      const value: unknown = JSON.parse(text);
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return line(name, false, `line ${index + 1} is not an entry`);
      }
      parsed = value as Record<string, unknown>;
    } catch {
      return line(name, false, `line ${index + 1} is not valid JSON`);
    }
    if (parsed.seq !== index + 1) {
      return line(name, false, `line ${index + 1} has seq ${String(parsed.seq)}`);
    }
    if (parsed.kind === 'effect.done' && typeof parsed.key === 'string') {
      if (doneKeys.has(parsed.key)) {
        return line(name, false, `repeated effect.done for ${parsed.key}`);
      }
      doneKeys.add(parsed.key);
    }
  }
  return line(name, true, '');
}

function checkRepairDone(file: string): ComparisonLine {
  const name = 'No pair has two repair.done lines';
  if (!existsSync(file)) return line(name, false, 'the ledger file is missing');
  try {
    const seen = new Set<string>();
    for (const entry of readLedger(file)) {
      if (entry.kind !== 'repair.done') continue;
      const id = typeof entry.id === 'string' && entry.id !== '' ? entry.id : entryKey(entry);
      if (seen.has(id)) return line(name, false, `repeated repair.done for ${id}`);
      seen.add(id);
    }
    return line(name, true, '');
  } catch (error) {
    return line(name, false, error instanceof Error ? error.message : String(error));
  }
}

function ledgerSpend(file: string): number {
  if (!existsSync(file)) return 0;
  try {
    return spendEntries(readLedger(file));
  } catch {
    return 0;
  }
}

function checkCost(controlFile: string, drillFile: string): ComparisonLine {
  const name = 'Total cost matches the control';
  const control = ledgerSpend(controlFile);
  const drill = ledgerSpend(drillFile);
  return line(name, control === drill, control === drill ? '' : `control $${String(control)}, drill $${String(drill)}`);
}

function checkPushes(world: WorldState): ComparisonLine {
  const name = 'No branch was pushed twice with the same commit';
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const push of world.pushLog) {
    const key = `${push.branch}\u0000${push.sha}`;
    if (seen.has(key) && !duplicates.includes(push.branch)) duplicates.push(push.branch);
    seen.add(key);
  }
  return line(
    name,
    duplicates.length === 0,
    duplicates.length === 0 ? '' : `pushed twice: ${duplicates.join(', ')}`,
  );
}

function checkPulls(world: WorldState): ComparisonLine {
  const name = 'No second pull request for one branch';
  const seenLog = new Set<string>();
  const duplicates: string[] = [];
  for (const item of world.pullLog) {
    if (seenLog.has(item.branch) && !duplicates.includes(item.branch)) duplicates.push(item.branch);
    seenLog.add(item.branch);
  }
  const owned = new Set<string>();
  for (const item of world.owned) {
    if (owned.has(item.pull.headRef) && !duplicates.includes(item.pull.headRef)) {
      duplicates.push(item.pull.headRef);
    }
    owned.add(item.pull.headRef);
  }
  return line(
    name,
    duplicates.length === 0,
    duplicates.length === 0 ? '' : `more than one pull request: ${duplicates.join(', ')}`,
  );
}

function checkModels(world: WorldState): ComparisonLine {
  const name = 'No recorded model answer was asked again';
  const groups = new Map<string, WorldModelCall[]>();
  for (const call of world.modelCalls) {
    const list = groups.get(call.question) ?? [];
    list.push(call);
    groups.set(call.question, list);
  }
  for (const calls of groups.values()) {
    for (let index = 1; index < calls.length; index += 1) {
      const previous = calls[index - 1]!;
      const current = calls[index]!;
      if (current.answeredBefore > previous.answeredBefore) {
        return line(name, false, `${current.role} was asked again after its answer was recorded`);
      }
    }
  }
  return line(name, true, '');
}

function checkCounts(control: WorldCounts, drill: WorldCounts): ComparisonLine {
  const name = 'Effect counts match the control';
  const same =
    control.pushes === drill.pushes &&
    control.pullsOpened === drill.pullsOpened &&
    control.comments === drill.comments &&
    control.merges === drill.merges;
  const detail = same
    ? ''
    : `control ${control.pushes}/${control.pullsOpened}/${control.comments}/${control.merges}, drill ${drill.pushes}/${drill.pullsOpened}/${drill.comments}/${drill.merges}`;
  return line(name, same, detail);
}

export function compareDrill(input: CompareInput): ComparisonLine[] {
  const treeOk = input.controlTree !== null && input.drillTree === input.controlTree;
  const treeDetail =
    treeOk || input.drillTree === null
      ? input.drillTree === input.controlTree
        ? ''
        : 'there is no ready train branch'
      : `control ${input.controlTree ?? 'none'}, drill ${input.drillTree}`;
  return [
    line('Train branch has the same tree as the control', treeOk, treeDetail),
    checkPushes(input.world),
    checkPulls(input.world),
    checkModels(input.world),
    checkLedger(input.ledgerFile),
    checkRepairDone(input.ledgerFile),
    checkCounts(input.controlCounts, input.world.counts),
    checkCost(input.controlLedgerFile, input.ledgerFile),
  ];
}
