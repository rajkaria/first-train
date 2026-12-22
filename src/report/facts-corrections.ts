import type { Entry } from '../ledger/ledger.js';
import { arr, obj, str } from './facts-helpers.js';
import type { CorrectionFact, CorrectionLeftOut } from './facts-types.js';

function correctionsOf(value: unknown): CorrectionLeftOut[] {
  const out: CorrectionLeftOut[] = [];
  for (const item of arr(value)) {
    const record = obj(item);
    if (record === null) continue;
    const id = str(record.id);
    if (id === '') continue;
    const kind = str(record.kind);
    const withId = str(record.with);
    out.push({
      id,
      why: str(record.why),
      ...(kind === '' ? {} : { kind }),
      ...(withId === '' ? {} : { with: withId }),
    });
  }
  return out;
}

export function readCorrections(entries: readonly Entry[]): CorrectionFact[] {
  const out: CorrectionFact[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'agent.corrected') continue;
    const role = str(entry.role) || 'agent';
    const leftOut = correctionsOf(entry.leftOut);
    if (leftOut.length === 0) continue;
    const key = `${role}\u0000${JSON.stringify(leftOut)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ role, leftOut, seq: entry.seq });
  }
  return out;
}
