import { join } from 'node:path';
import type { Context } from '../context.js';
import type { PullRequest } from '../types.js';
import type { Clash } from '../types.js';
import type { CommitChecks } from '../train/checks.js';
import type { Car } from '../train/couple.js';
import type { RepairSummary } from '../train/body.js';
import { openMemory } from './memory.js';

export interface RoundCar extends Car {
  approved: boolean;
  createdAt: string;
  lines: number;
  files: string[];
  how: string | null;
}

export interface NeedsPerson {
  id: string;
  numbers: number[];
  title: string;
  reason: string;
  verdict: string;
  kind: string;
  crossSentence: string;
  a: string;
  b: string;
  aTitle: string;
  bTitle: string;
  why: string;
}

export interface RepairedDetail {
  id: string;
  car: RoundCar;
  summary: string;
  files: string[];
  how: string | null;
}

export interface PairCandidate {
  id: string;
  a: number;
  b: number;
  aTitle: string;
  bTitle: string;
  aSha: string;
  bSha: string;
  files: string[];
  failures: string[];
  onlyLists: boolean;
  hidden: boolean;
}

export interface PlanClash {
  a: string;
  b: string;
  files: string[];
  soft?: boolean;
}

export interface PlanState {
  singles: RoundCar[];
  cars: RoundCar[];
  repairedNumbers: number[];
  clashes: PlanClash[];
  candidates: PairCandidate[];
  repairs: PairCandidate[];
  order: string[];
  dispatchFrom: string;
  dispatchWhy: string;
  existingNeedsPerson: NeedsPerson[];
  repairedSummaries: RepairSummary[];
  leftOut: { car: RoundCar; why: Record<string, unknown> }[];
}

export interface MendEntry {
  id: string;
  numbers: number[];
  title: string;
  outcome: string;
  retryable: boolean;
  kind: string;
  reason: string;
  how: string | null;
  car: RoundCar | null;
  branch: string;
  pull: number;
  pullUrl: string;
  usd: number;
  files: string[];
  crossSentence: string;
  needsPerson: boolean;
}

export interface MendState {
  results: MendEntry[];
  repaired: RepairedDetail[];
  needsPerson: NeedsPerson[];
}

export interface BoardState {
  outcome: string;
  reason: string;
  retryable: boolean;
  cars: RoundCar[];
  dropped: unknown[];
  tries: number;
  flaky: string[];
  branch: string;
  sha: string;
  pull: number;
  pullUrl: string;
}

export interface RoundState {
  baseSha: string;
  base: string;
  scannedAt: string;
  heads: Record<string, string>;
  open: number;
  read: number;
  ready: PullRequest[];
  notReady: { number: number; reason: string }[];
  clashesWithBase: number[];
  pairsTested: number;
  clashes: Clash[];
  train: number[];
  same: boolean;
  waiting: boolean;
  reason: string;
  lookSeq: number;
  baseChecks: CommitChecks | null;
  plan: PlanState | null;
  mend: MendState | null;
  board: BoardState | null;
  outcome: string;
  retryable: boolean;
  branch: string;
  sha: string;
  pull: number;
  pullUrl: string;
  ids: string[];
  cars: RoundCar[];
  dropped: unknown[];
  repaired: string[];
  repairedDetails: RepairedDetail[];
  needsPerson: NeedsPerson[];
  usd: number;
  left: number;
}

export interface RoundResult {
  outcome: string;
  reason: string;
  retryable: boolean;
  baseSha: string;
  heads: Record<string, string>;
  left: number;
  branch: string;
  sha: string;
  pull: number;
  ids: string[];
  cars: RoundCar[];
  dropped: unknown[];
  repaired: string[];
  needsPerson: NeedsPerson[];
  usd: number;
  same: boolean;
  waiting: boolean;
  lookSeq: number;
}

export interface RoundSnapshot {
  baseSha: string;
  heads: Record<string, string>;
  left: number;
  outcome: string;
}

export function memoryFile(ctx: Context): string {
  return join(ctx.runDir, '..', 'memory.jsonl');
}

export function memoryOf(ctx: Context): ReturnType<typeof openMemory> {
  return openMemory(memoryFile(ctx));
}

export function emptyState(): RoundState {
  return {
    baseSha: '',
    base: '',
    scannedAt: '',
    heads: {},
    open: 0,
    read: 0,
    ready: [],
    notReady: [],
    clashesWithBase: [],
    pairsTested: 0,
    clashes: [],
    train: [],
    same: false,
    waiting: false,
    reason: '',
    lookSeq: 0,
    baseChecks: null,
    plan: null,
    mend: null,
    board: null,
    outcome: '',
    retryable: false,
    branch: '',
    sha: '',
    pull: 0,
    pullUrl: '',
    ids: [],
    cars: [],
    dropped: [],
    repaired: [],
    repairedDetails: [],
    needsPerson: [],
    usd: 0,
    left: 0,
  };
}

export function unwrapState(value: unknown): RoundState {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return emptyState();
  const record = value as Record<string, unknown>;
  if (typeof record.name === 'string' && typeof record.ok === 'boolean' && 'content' in record) {
    const content = record.content;
    if (typeof content === 'object' && content !== null && !Array.isArray(content)) {
      return { ...emptyState(), ...(content as Partial<RoundState>) };
    }
  }
  return { ...emptyState(), ...(record as Partial<RoundState>) };
}

export function howSummary(how: string | null): string {
  if (how === 'lists') return 'Code kept both lists.';
  if (how === 'tirion') return 'Tirion wrote this repair.';
  if (how === 'lists+tirion') return 'Code kept both lists, then Tirion wrote the rest.';
  return '';
}

export function resultFromState(state: RoundState): RoundResult {
  return {
    outcome: state.outcome,
    reason: state.reason,
    retryable: state.retryable,
    baseSha: state.baseSha,
    heads: state.heads,
    left: state.left,
    branch: state.branch,
    sha: state.sha,
    pull: state.pull,
    ids: state.ids,
    cars: state.cars,
    dropped: state.dropped,
    repaired: state.repaired,
    needsPerson: state.needsPerson,
    usd: state.usd,
    same: state.same,
    waiting: state.waiting,
    lookSeq: state.lookSeq,
  };
}
