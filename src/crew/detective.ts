import { tool, type ToolDefinition } from '@future-agi/omega-core';
import { replaceSideNames, shorten } from '../util/text.js';
import { ask, type AskDeps } from './ask.js';

export type ClashKind = 'neighbours' | 'broken-promise' | 'same-fix' | 'opposite' | 'unclear';

export interface DetectiveInput {
  a: { id: string; title: string; diff: string };
  b: { id: string; title: string; diff: string };
  files: string[];
  failures: string[];
}

export interface Proof {
  file: string;
  line: string;
}

export interface Investigated {
  kind: ClashKind;
  why: string;
  proof: Proof[];
}

const KINDS: readonly ClashKind[] = ['neighbours', 'broken-promise', 'same-fix', 'opposite', 'unclear'];
const DIFF_LIMIT = 40_000;
const PROMPT_DIFF_LIMIT = 12_000;

const INSTRUCTIONS = [
  'You are the detective for two pull requests that clash.',
  'Name the kind of clash: neighbours (adjacent edits), broken-promise (one breaks what the other relies on), same-fix (both make the same change), opposite (they make opposite changes) or unclear.',
  'For same-fix and opposite, quote proof lines that appear verbatim in one of the diffs, each with its file.',
  'Answer with one JSON object with keys kind, why and proof (a list of objects with file and line).',
].join(' ');

interface ParsedDiff {
  sections: Map<string, string[]>;
  changed: string[];
  proofLines: Map<string, Set<string>>;
}

function nonEmptySuffix(text: string, prefix: string): string | null {
  if (!text.startsWith(prefix)) return null;
  const value = text.slice(prefix.length);
  return value === '' ? null : value;
}

function diffFilePath(raw: string): string | null {
  const git = nonEmptySuffix(raw, 'diff --git a/');
  if (git !== null) {
    const split = git.indexOf(' b/');
    if (split > 0) {
      const b = git.slice(split + ' b/'.length);
      if (b !== '') return b;
    }
  }
  const plus = nonEmptySuffix(raw, '+++ b/');
  if (plus !== null) return plus;
  return nonEmptySuffix(raw, '--- a/');
}

function parseDiff(diff: string): ParsedDiff {
  const sections = new Map<string, string[]>();
  const proofLines = new Map<string, Set<string>>();
  const changed: string[] = [];
  let current: string | null = null;

  function ensure(file: string): void {
    if (!sections.has(file)) {
      sections.set(file, []);
      proofLines.set(file, new Set());
      changed.push(file);
    }
  }

  for (const raw of diff.split(/\r?\n/)) {
    const file = diffFilePath(raw);
    if (file !== null) {
      current = file;
      ensure(file);
    }
    if (current === null) continue;
    ensure(current);
    sections.get(current)!.push(raw);
    const set = proofLines.get(current)!;
    const trimmed = raw.trim();
    if (trimmed !== '') {
      set.add(trimmed);
      if (raw.length > 0 && (raw[0] === '+' || raw[0] === '-' || raw[0] === ' ')) {
        const bare = raw.slice(1).trim();
        if (bare !== '') set.add(bare);
      }
    }
  }
  return { sections, changed, proofLines };
}

function makeTools(aDiff: ParsedDiff, bDiff: ParsedDiff, aId: string, bId: string): ToolDefinition[] {
  const listTool = tool({
    name: 'list_changed_files',
    description: `List the files changed by one side of the clash. Side a is pull request ${aId}; side b is pull request ${bId}.`,
    inputSchema: {
      type: 'object',
      properties: { side: { type: 'string', enum: ['a', 'b'] } },
      required: ['side'],
      additionalProperties: false,
    },
    annotations: { readOnly: true },
    execute: (args) => {
      const side = (args as Record<string, unknown>).side;
      if (side !== 'a' && side !== 'b') throw new Error('side must be a or b');
      return { files: side === 'a' ? aDiff.changed : bDiff.changed };
    },
  });

  const readTool = tool({
    name: 'read_diff',
    description: `Read lines of the diff for one changed file of one side. Side a is pull request ${aId}; side b is pull request ${bId}.`,
    inputSchema: {
      type: 'object',
      properties: {
        side: { type: 'string', enum: ['a', 'b'] },
        file: { type: 'string' },
        from: { type: 'number' },
        lines: { type: 'number' },
      },
      required: ['side', 'file'],
      additionalProperties: false,
    },
    annotations: { readOnly: true },
    execute: (args) => {
      const record = args as Record<string, unknown>;
      const side = record.side;
      if (side !== 'a' && side !== 'b') throw new Error('side must be a or b');
      if (typeof record.file !== 'string') throw new Error('file must be a string');
      const parsed = side === 'a' ? aDiff : bDiff;
      const lines = parsed.sections.get(record.file);
      if (lines === undefined) throw new Error(`file ${record.file} is not changed on side ${side}`);
      const rawFrom = typeof record.from === 'number' && Number.isFinite(record.from) ? Math.floor(record.from) : 1;
      const rawLines = typeof record.lines === 'number' && Number.isFinite(record.lines) ? Math.floor(record.lines) : 80;
      const from = Math.max(1, rawFrom);
      const count = Math.min(200, Math.max(1, rawLines));
      return {
        file: record.file,
        from,
        total: lines.length,
        lines: lines.slice(from - 1, from - 1 + count),
      };
    },
  });

  return [listTool, readTool];
}

function makeParser(
  aProof: Map<string, Set<string>>,
  bProof: Map<string, Set<string>>,
  aId: string,
  bId: string,
): (value: unknown) => Investigated {
  return (value: unknown): Investigated => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      throw new Error('The answer must be a JSON object with kind, why and proof.');
    }
    const record = value as Record<string, unknown>;
    if (typeof record.kind !== 'string' || !KINDS.includes(record.kind as ClashKind)) {
      throw new Error('kind must be neighbours, broken-promise, same-fix, opposite or unclear.');
    }
    if (typeof record.why !== 'string') {
      throw new Error('why must be a string.');
    }
    let kind = record.kind as ClashKind;
    const rawProof = record.proof === undefined ? [] : record.proof;
    if (!Array.isArray(rawProof)) throw new Error('proof must be a list of { file, line }.');
    const proof: Proof[] = [];
    for (const item of rawProof) {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      if (typeof entry.file !== 'string' || typeof entry.line !== 'string') continue;
      const file = entry.file.trim();
      const line = entry.line.trim();
      if (file === '' || line === '') continue;
      const inA = aProof.get(file)?.has(line) === true;
      const inB = bProof.get(file)?.has(line) === true;
      if (inA || inB) proof.push({ file, line });
    }
    if ((kind === 'same-fix' || kind === 'opposite') && proof.length === 0) kind = 'unclear';
    return { kind, why: shorten(replaceSideNames(record.why, aId, bId), 400), proof };
  };
}

export async function investigate(deps: AskDeps, input: DetectiveInput): Promise<Investigated> {
  const aDiffText = input.a.diff.slice(0, DIFF_LIMIT);
  const bDiffText = input.b.diff.slice(0, DIFF_LIMIT);
  const aDiff = parseDiff(aDiffText);
  const bDiff = parseDiff(bDiffText);
  const needsTools = aDiffText.length > PROMPT_DIFF_LIMIT || bDiffText.length > PROMPT_DIFF_LIMIT;
  const aId = input.a.id;
  const bId = input.b.id;
  const tools = needsTools ? makeTools(aDiff, bDiff, aId, bId) : undefined;
  const names = `The two pull requests are named ${aId} and ${bId}. Use only those names in why and proof, never A or B.`;

  const data: Record<string, unknown> = {
    [aId]: needsTools && aDiffText.length > PROMPT_DIFF_LIMIT
      ? { side: 'a', title: input.a.title, diffInTools: true }
      : { side: 'a', title: input.a.title, diff: aDiffText },
    [bId]: needsTools && bDiffText.length > PROMPT_DIFF_LIMIT
      ? { side: 'b', title: input.b.title, diffInTools: true }
      : { side: 'b', title: input.b.title, diff: bDiffText },
    files: input.files,
    failures: input.failures,
  };

  const asked = await ask(deps, {
    role: 'detective',
    instructions: needsTools
      ? `${INSTRUCTIONS} ${names} Read diffs with list_changed_files and read_diff when a diff is not in the data.`
      : `${INSTRUCTIONS} ${names}`,
    data,
    ...(tools === undefined ? {} : { tools }),
    maxTurns: needsTools ? 6 : 4,
    parse: makeParser(aDiff.proofLines, bDiff.proofLines, aId, bId),
  });

  if (asked.value === null) {
    return {
      kind: 'unclear',
      why: asked.problem === '' ? 'the detective could not answer' : asked.problem,
      proof: [],
    };
  }
  return asked.value;
}
