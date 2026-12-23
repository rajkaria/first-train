export interface ClashFact {
  a: string;
  b: string;
  files: string[];
  repaired: boolean;
  soft?: boolean;
  hidden?: boolean;
  seq: number;
}

export interface GapFact {
  from: string;
  to: string;
  seconds: number;
  cause: 'sleep' | 'stopped';
  seq: number;
}

export interface StopFact {
  from: string;
  to: string;
  seconds: number;
  seq: number;
}

export interface NoAnswerFact {
  role: string;
  count: number;
}

export interface QueueFacts {
  open: number;
  read: number;
  ready: number;
  clashPairs: number;
  clashingCars: number;
  seq: number | null;
}

export interface TrainCarFact {
  id: string;
  numbers: number[];
  title: string;
  author: string;
  how: string;
}

export interface CrossTableFact {
  a: string;
  b: string;
  codeATestsA: string;
  codeATestsB: string;
  codeBTestsA: string;
  codeBTestsB: string;
}

export interface DecisionFact {
  id: string;
  a: string;
  b: string;
  aTitle: string;
  bTitle: string;
  kind: string;
  reason: string;
  action: string;
  cross: CrossTableFact | null;
  seq: number;
}

export interface CheckFact {
  name: string;
  state: string;
  url: string;
}

export interface TrainFacts {
  branch: string;
  sha: string;
  pull: number;
  pullUrl: string;
  cars: TrainCarFact[];
  checks: CheckFact[];
  gate: { state: string; passed: boolean; url: string; reason: string } | null;
  seq: number | null;
}

export interface RepairFact {
  id: string;
  title: string;
  outcome: string;
  reason: string;
  how: string;
  howText: string;
  who: string;
  files: string[];
  attempts: number;
  proofUrls: string[];
  branch: string;
  usd: number;
  seq: number;
}

export interface RunEvidenceFact {
  cars: string[];
  light: string;
  url: string;
  failures: string[];
}

export interface HiddenPairFact {
  a: string;
  b: string;
  dropped: string;
  kept: string;
  failures: string[];
  runs: RunEvidenceFact[];
  proven: boolean;
  seq: number;
}

export interface RivalFact {
  id: string;
  a: string;
  b: string;
  aTitle: string;
  bTitle: string;
  sentence: string;
  why: string;
  seq: number;
}

export interface LeftOutFact {
  id: string;
  numbers: number[];
  title: string;
  reason: string;
  issues?: string[];
  seq: number;
}

export interface NoLongerNeededFact {
  a: string;
  b: string;
  missing: string;
  reason: string;
  seq: number;
}

export interface CorrectionLeftOut {
  id: string;
  why: string;
  kind?: string;
  with?: string;
}

export interface CorrectionFact {
  role: string;
  leftOut: CorrectionLeftOut[];
  seq: number;
}

export interface RefusedFact {
  id: string;
  rule: string;
  file: string;
  detail: string;
  attempt: number;
  seq: number;
}

export interface RoleSpend {
  role: string;
  usd: number;
  tokensIn: number;
  tokensOut: number;
  calls: number;
  seqs: number[];
}

export interface ErrorFact {
  kind: string;
  message: string;
  stack: string;
  seq: number;
}

export interface UnansweredFact {
  id: string;
  numbers: string[];
  seq: number;
}

export interface Facts {
  run: string;
  queueRepo: string;
  repo: string;
  base: string;
  titles: Record<string, string>;
  authors: Record<string, string>;
  started: { at: string; seq: number } | null;
  ended: { at: string; kind: string; seq: number } | null;
  running: boolean;
  cutOff: boolean;
  hoursRunning: number;
  gaps: GapFact[];
  gapSeconds: number;
  stops: StopFact[];
  restarts: number;
  restartsSeq: number | null;
  longestSilence: { seconds: number; fromSeq: number; toSeq: number } | null;
  rounds: { total: number; nothingNew: number; seqs: number[] };
  queue: QueueFacts;
  clashes: ClashFact[];
  train: TrainFacts | null;
  hiddenPairs: HiddenPairFact[];
  trainReason: { outcome: string; reason: string; seq: number } | null;
  decisions: DecisionFact[];
  noLongerNeeded: NoLongerNeededFact[];
  repairs: RepairFact[];
  rivals: RivalFact[];
  leftOut: LeftOutFact[];
  corrections: CorrectionFact[];
  refused: RefusedFact[];
  checksRun: number;
  checksEarlier: number;
  checksSeq: number | null;
  checkJobs: number;
  pullsOpened: number;
  pullsOpenedSeqs: number[];
  pullsClosed: number;
  pullsClosedSeqs: number[];
  spend: { total: number; byRole: RoleSpend[] };
  questionsToModels: number;
  errors: ErrorFact[];
  unanswered: UnansweredFact[];
  noAnswer: NoAnswerFact[];
  words: { headline: string; text: string; from: string; ids?: string[]; hash?: string; why?: string } | null;
  empty: boolean;
}
