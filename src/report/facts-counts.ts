import type { Entry } from '../ledger/ledger.js';
import { entryKey } from '../ledger/keys.js';
import { spendSummary } from '../crew/budget.js';
import { GAP_MS } from '../crew/night-clock.js';
import { arr, idNumbers, num, obj, roundUsd, str, strings } from './facts-helpers.js';
import type { ClashFact, ErrorFact, Facts, GapFact, NoAnswerFact, RefusedFact, RepairFact, RoleSpend, StopFact } from './facts-types.js';

function refusedFact(entry: Entry): RefusedFact {
  return {
    id: str(entry.id),
    rule: str(entry.rule),
    file: str(entry.file),
    detail: str(entry.detail),
    attempt: num(entry.attempt),
    seq: entry.seq,
  };
}

function betterRefusal(current: RefusedFact, next: RefusedFact): boolean {
  if (next.rule !== 'nothing-changed' && current.rule === 'nothing-changed') return true;
  if (next.rule === current.rule) return false;
  return current.rule === 'nothing-changed';
}

export function readRefused(entries: readonly Entry[]): RefusedFact[] {
  const byAttempt = new Map<string, RefusedFact>();
  for (const entry of entries) {
    if (entry.kind !== 'repair.refused') continue;
    const next = refusedFact(entry);
    const key = `${next.id}\u0000${next.attempt}`;
    const current = byAttempt.get(key);
    if (current === undefined || betterRefusal(current, next)) byAttempt.set(key, next);
  }
  return [...byAttempt.values()].sort((a, b) => a.seq - b.seq);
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
  const summary = spendSummary(entries);
  const byRole = summary.byRole
    .map((item) => ({ ...item, usd: roundUsd(item.usd) }))
    .sort((a, b) => b.usd - a.usd || a.role.localeCompare(b.role));
  return { total: roundUsd(summary.total), byRole };
}

function runStartMs(entries: readonly Entry[]): number | null {
  const start = entries.find((entry) => entry.kind === 'night.start' || entry.kind === 'ride.start');
  const at = start?.at ?? entries[0]?.at ?? '';
  const ms = Date.parse(at);
  return Number.isFinite(ms) ? ms : null;
}

function checksStartedAt(entry: Entry): string {
  if (typeof entry.startedAt === 'string' && entry.startedAt !== '') return entry.startedAt;
  const checks = obj(entry.checks);
  return typeof checks?.startedAt === 'string' ? checks.startedAt : '';
}

export function readPulls(entries: readonly Entry[]): {
  checksRun: number;
  checksEarlier: number;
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
  let checksEarlier = 0;
  const startMs = runStartMs(entries);
  for (const entry of entries) {
    if (entry.kind === 'checks.done') {
      const key = entryKey(entry);
      if (seenChecks.has(key)) {
        if (checksSeq === null || entry.seq > checksSeq) checksSeq = entry.seq;
      } else {
        seenChecks.add(key);
        checksSeq = entry.seq;
        const startedAt = checksStartedAt(entry);
        const startedMs = Date.parse(startedAt);
        const earlier =
          startedAt !== '' &&
          Number.isFinite(startedMs) &&
          startMs !== null &&
          startedMs < startMs;
        if (earlier) {
          checksEarlier += 1;
        } else {
          checksRun += 1;
          const results = arr(obj(entry.checks)?.results ?? entry.results);
          checkJobs += results.length;
        }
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
    checksEarlier,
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
  stops: StopFact[];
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
      cause: 'sleep',
      seq: entry.seq,
    }));
  const stops: StopFact[] = [];
  for (let index = 1; index < entries.length; index += 1) {
    const entry = entries[index]!;
    if (entry.kind !== 'night.start') continue;
    const previous = entries[index - 1]!;
    if (entry.restart !== true && previous.kind !== 'night.stopped') continue;
    const fromMs = Date.parse(previous.at);
    const toMs = Date.parse(entry.at);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) continue;
    const spanMs = toMs - fromMs;
    if (spanMs <= GAP_MS) continue;
    let coveredMs = 0;
    for (const gap of gaps) {
      const gapFrom = Date.parse(gap.from);
      const gapTo = Date.parse(gap.to);
      if (!Number.isFinite(gapFrom) || !Number.isFinite(gapTo)) continue;
      const overlap = Math.max(0, Math.min(toMs, gapTo) - Math.max(fromMs, gapFrom));
      coveredMs += overlap;
    }
    const freeMs = Math.max(0, spanMs - coveredMs);
    if (freeMs <= GAP_MS) continue;
    gaps.push({
      from: previous.at,
      to: entry.at,
      seconds: Math.round(freeMs / 1000),
      cause: 'stopped',
      seq: entry.seq,
    });
    if (previous.kind === 'night.stopped') {
      stops.push({
        from: previous.at,
        to: entry.at,
        seconds: Math.round(spanMs / 1000),
        seq: entry.seq,
      });
    }
  }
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
    stops,
    restarts,
    restartsSeq,
    longestSilence,
    rounds: { total, nothingNew, seqs },
  };
}

export function readNoAnswer(entries: readonly Entry[]): NoAnswerFact[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.kind !== 'agent.refused') continue;
    if (!/did not answer/i.test(str(entry.reason))) continue;
    const role = str(entry.role);
    counts.set(role, (counts.get(role) ?? 0) + 1);
  }
  return [...counts.entries()].map(([role, count]) => ({ role, count }));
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
