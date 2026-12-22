import type { ErrorFact, RefusedFact } from './facts-types.js';

export interface RuleContext {
  file: string;
  detail: string;
  a: string;
  b: string;
}

function fileName(file: string): string {
  return file === '' ? 'the clashing file' : file;
}

function whichSide(detail: string, a: string, b: string): string {
  if (detail.startsWith('B ')) return b || 'B';
  return a || 'A';
}

function lowerFirst(text: string): string {
  if (text === '') return '';
  return text[0]!.toLowerCase() + text.slice(1);
}

function endSentence(text: string): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  if (/[.!?]$/.test(trimmed)) return trimmed;
  return `${trimmed}.`;
}

const RULE_SENTENCES: Record<string, (ctx: RuleContext) => string> = {
  'outside-file': (ctx) => {
    const detail = ctx.detail.toLowerCase();
    if (detail.includes('added')) return `it added ${ctx.file}, which a repair may not do`;
    if (detail.includes('deleted')) return `it deleted ${ctx.file}, which a repair may not do`;
    if (detail.includes('plain text')) return `it wrote a file that is not plain text: ${ctx.file}`;
    return `it changed ${ctx.file}, which is outside the files a repair may edit`;
  },
  'protected-file': (ctx) =>
    `it changed ${ctx.file}, which is protected${ctx.detail === '' ? '' : `: ${ctx.detail}`}`,
  markers: (ctx) => `it left conflict markers in ${fileName(ctx.file)}`,
  'lost-test-line': (ctx) => {
    const added = ctx.detail.replace('missing line added by ', '');
    const side = /^B(?:\s|:)/.test(added) ? ctx.b || 'B' : ctx.a || 'A';
    return `it dropped a test line added by ${side} in ${fileName(ctx.file)}`;
  },
  weakened: (ctx) => `it weakened a check in ${fileName(ctx.file)}${ctx.detail === '' ? '' : `: ${ctx.detail}`}`,
  'weakened-test': (ctx) => `it weakened a test in ${fileName(ctx.file)}${ctx.detail === '' ? '' : `: ${ctx.detail}`}`,
  'one-side-dropped': (ctx) =>
    `the lines of ${whichSide(ctx.detail, ctx.a, ctx.b)} were missing in ${fileName(ctx.file)}`,
  key: (ctx) => `it added a line in ${fileName(ctx.file)} that looks like a secret key`,
  'nothing-changed': (ctx) =>
    ctx.file === '' ? 'it changed nothing at all' : `it changed nothing in ${fileName(ctx.file)}`,
  'checks-or-gate': (ctx) => {
    const detail = lowerFirst(ctx.detail.replace(/\.$/, ''));
    return detail === '' ? 'the checks or quality gate failed' : detail;
  },
};

export function hasRuleSentence(rule: string): boolean {
  return RULE_SENTENCES[rule] !== undefined;
}

export function ruleSentence(rule: string, ctx: RuleContext): string {
  const make = RULE_SENTENCES[rule];
  if (make !== undefined) return endSentence(make(ctx));
  if (ctx.detail !== '') return endSentence(`${rule} failed: ${ctx.detail}`);
  return endSentence(`${rule} failed`);
}

function refuseNumbers(id: string): string {
  const parts = id.split('+').map((part) => part.trim()).filter((part) => part !== '');
  if (parts.length >= 2) return `${parts[0]} and ${parts[1]}`;
  return id;
}

export function refusedSentence(refused: RefusedFact): string {
  const parts = refused.id.split('+').map((part) => part.trim()).filter((part) => part !== '');
  const ctx: RuleContext = {
    file: refused.file,
    detail: refused.detail,
    a: parts[0] ?? '',
    b: parts[1] ?? '',
  };
  const what = ruleSentence(refused.rule, ctx);
  return endSentence(`Repair of ${refuseNumbers(refused.id)}, attempt ${refused.attempt}, was refused: ${lowerFirst(what)}`);
}

export function errorSentence(error: ErrorFact): string {
  const message = endSentence(error.message);
  if (error.kind === 'round.failed') return `A round failed: ${message}`;
  if (error.kind === 'night.error') return `The night reported an error: ${message}`;
  if (error.kind === 'repair.interrupted') return `A repair was interrupted: ${message}`;
  if (error.kind === 'cross.failed') return `A cross test failed: ${message}`;
  return endSentence(`The run reported an error: ${message}`);
}

export function ruleNames(): string[] {
  return Object.keys(RULE_SENTENCES);
}
