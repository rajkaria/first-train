import type { Entry } from '../ledger/ledger.js';
import { entryKey } from '../ledger/keys.js';
import { arr, idNumbers, num, obj, roundUsd, str, strings } from './facts-helpers.js';
import type { ClashFact, ErrorFact, Facts, GapFact, RefusedFact, RepairFact, RoleSpend } from './facts-types.js';

export function readRefused(entries: readonly Entry[]): RefusedFact[] {
  const seen = new Set<string>();
  const refused: RefusedFact[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'repair.refused') continue;
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    refused.push({
      id: str(entry.id),
      rule: str(entry.rule),
      file: str(entry.file),
      detail: str(entry.detail),
      attempt: num(entry.attempt),
      seq: entry.seq,
    });
  }
  return refused;
}

export function readErrors(entries: readonly Entry[]): ErrorFact[] {
  const errors: ErrorFact[] = [];
  for (const entry of entries) {
    if (entry.kind === 'round.failed' || entry.kind === 'night.error' || entry.kind.endsWith('.failed')) {
      errors.push({
        kind: entry.kind,
        message: str(entry.message) || str(entry.error) || 'The round failed.',
        stack: str(entry.stack),
        seq: entry.seq,
      });
    }
    if (entry.kind === 'repair.interrupted') {
      errors.push({
        kind: entry.kind,
        message: str(entry.reason) || str(entry.error) || `Repair ${str(entry.id)} was interrupted.`,
        stack: str(entry.stack),
        seq: entry.seq,
      });
    }
  }
  return errors;
}

export function readSpend(entries: readonly Entry[]): { total: number; byRole: RoleSpend[] } {
  const map = new Map<string, RoleSpend>();
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== 'agent.asked') continue;
    const key = entryKey(entry);
    if (seen.has(key)) continue;
    seen.add(key);
    const role = str(entry.role) || 'unknown';
    const current = map.get(role) ?? { role, usd: 0, tokensIn: 0, tokensOut: 0, calls: 0, seqs: [] };
    current.usd += num(entry.usd);
    current.tokensIn += num(entry.tokensIn);
    current.tokensOut += num(entry.tokensOut);
    current.calls += 1;
    current.seqs.push(entry.seq);
    map.set(role, current);
  }
  const byRole = [...map.values()]
    .map((item) => ({ ...item, usd: roundUsd(item.usd) }))
    .sort((a, b) => b.usd - a.usd || a.role.localeCompare(b.role));
  const total = roundUsd(byRole.reduce((sum, item) => sum + item.usd, 0));
  return { total, byRole };
}

export function readPulls(entries: readonly Entry[]): {
  checksRun: number;
  checksSeq: number | null;
  checkJobs: number;
  opened: number;
  openedSeqs: number[];
  closed: number;
  closedSeqs: number[];
} {
  let checksSeq: number | null = null;
  let checkJobs = 0;
  const seenChecks = new Set<string>();
  const openedSeqs: number[] = [];
  const closedSeqs: number[] = [];
  let checksRun = 0;
  for (const entry of entries) {
    if (entry.kind === 'checks.done') {
      const key = entryKey(entry);
      if (seenChecks.has(key)) {
        if (checksSeq === null || entry.seq > checksSeq) checksSeq = entry.seq;
      } else {
        seenChecks.add(key);
        checksRun += 1;
        checksSeq = entry.seq;
        const results = arr(obj(entry.checks)?.results ?? entry.results);
        checkJobs += results.length;
      }
    }
    if (entry.kind !== 'effect.done') continue;
    const what = str(entry.what);
    const key = str(entry.key);
    if (what.startsWith('open a pull request') || key.includes(':pull:')) openedSeqs.push(entry.seq);
    if (what.startsWith('close pull request') || key.includes(':close:')) closedSeqs.push(entry.seq);
  }
  return {
    checksRun,
    checksSeq,
    checkJobs,
    opened: openedSeqs.length,
    openedSeqs,
    closed: closedSeqs.length,
    closedSeqs,
  };
}

export function readTimes(entries: readonly Entry[]): {
  started: Facts['started'];
  ended: Facts['ended'];
  hoursRunning: number;
  gaps: GapFact[];
  gapSeconds: number;
  restarts: number;
  restartsSeq: number | null;
  longestSilence: Facts['longestSilence'];
  rounds: Facts['rounds'];
} {
  const starts = entries.filter((entry) => entry.kind === 'night.start');
  const first = starts[0] ?? entries[0];
  const started = first === undefined ? null : { at: first.at, seq: first.seq };
  let ended: Facts['ended'] = null;
  for (const entry of entries) {
    if (entry.kind === 'night.done' || entry.kind === 'night.stopped') {
      ended = { at: entry.at, kind: entry.kind, seq: entry.seq };
    }
  }
  const hasRound = entries.some((entry) => entry.kind === 'round.done' || entry.kind === 'round.same');
  if (ended === null && starts.length === 0 && hasRound) {
    const last = entries[entries.length - 1];
    if (last !== undefined) ended = { at: last.at, kind: last.kind, seq: last.seq };
  }
  const last = entries[entries.length - 1];
  const endTime = Date.parse(ended?.at ?? last?.at ?? '');
  const startTime = Date.parse(started?.at ?? '');
  const wallHours = Number.isFinite(endTime) && Number.isFinite(startTime) ? (endTime - startTime) / 3600000 : 0;
  const gaps: GapFact[] = entries
    .filter((entry) => entry.kind === 'night.gap')
    .map((entry) => ({
      from: str(entry.from),
      to: str(entry.to),
      seconds: Math.max(0, num(entry.seconds)),
      seq: entry.seq,
    }));
  const gapSeconds = gaps.reduce((sum, gap) => sum + gap.seconds, 0);
  const hours = Math.max(0, wallHours - gapSeconds / 3600);
  const lastStart = starts[starts.length - 1];
  const statedRestarts = lastStart === undefined ? undefined : (lastStart.restarts ?? lastStart.restartCount);
  const restarts =
    typeof statedRestarts === 'number' ? Math.max(0, statedRestarts) : Math.max(0, starts.length - 1);
  const restartsSeq = lastStart?.seq ?? null;

  let longestSilence: Facts['longestSilence'] = null;
  let previous: Entry | null = null;
  for (const entry of entries) {
    if (previous !== null) {
      const gap = (Date.parse(entry.at) - Date.parse(previous.at)) / 1000;
      if (Number.isFinite(gap) && (longestSilence === null || gap > longestSilence.seconds)) {
        longestSilence = { seconds: Math.max(0, gap), fromSeq: previous.seq, toSeq: entry.seq };
      }
    }
    previous = entry;
  }

  let total = 0;
  let nothingNew = 0;
  const seqs: number[] = [];
  for (const entry of entries) {
    if (entry.kind === 'round.same') {
      total += 1;
      nothingNew += 1;
      seqs.push(entry.seq);
    } else if (entry.kind === 'round.done') {
      total += 1;
      if (entry.same === true || entry.outcome === 'same' || entry.nothingNew === true) nothingNew += 1;
      seqs.push(entry.seq);
    }
  }
  return {
    started,
    ended,
    hoursRunning: Number(hours.toFixed(2)),
    gaps,
    gapSeconds,
    restarts,
    restartsSeq,
    longestSilence,
    rounds: { total, nothingNew, seqs },
  };
}

export function readCutOff(entries: readonly Entry[]): boolean {
  let openRound = false;
  let ended = false;
  let unfinished = false;
  for (const entry of entries) {
    if (entry.kind === 'round.looked') openRound = true;
    else if (entry.kind === 'round.done' || entry.kind === 'round.same' || entry.kind === 'round.failed') {
      openRound = false;
    }
    if (entry.kind === 'night.done' || entry.kind === 'night.stopped') {
      ended = true;
      unfinished = entry.unfinished === true;
    }
  }
  return unfinished || (ended && openRound);
}

export function readWords(entries: readonly Entry[]): Facts['words'] {
  let found: Entry | null = null;
  for (const entry of entries) if (entry.kind === 'report.words') found = entry;
  if (found === null) return null;
  return {
    headline: str(found.headline),
    text: str(found.text),
    from: str(found.from) || 'template',
    ids: strings(found.ids),
    hash: str(found.hash),
    why: str(found.why),
  };
}

export function markRepaired(clashes: ClashFact[], repairs: readonly RepairFact[]): void {
  const repaired = new Set<string>();
  for (const repair of repairs) {
    if (repair.outcome !== 'repaired') continue;
    const parts = idNumbers(repair.id).map(String);
    if (parts.length >= 2) repaired.add(`${parts[0]}+${parts[1]}`).add(`${parts[1]}+${parts[0]}`);
    repaired.add(repair.id);
  }
  for (const clash of clashes) {
    clash.repaired = repaired.has(`${clash.a}+${clash.b}`);
  }
}
