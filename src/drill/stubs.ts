import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { questionKey, type AskReply, type AskRequest, type RunModel } from '../crew/ask.js';
import type { MendInput, MendResult } from '../repair/mender.js';
import type { GateDeps } from '../sonar/gate.js';

function isHexChar(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 48 && code <= 57) || (code >= 97 && code <= 102);
}

function dataBody(input: string, sameTag: boolean): string | null {
  let from = 0;
  while (from < input.length) {
    const start = input.indexOf('DATA ', from);
    if (start === -1) return null;
    let tagEnd = start + 'DATA '.length;
    while (tagEnd < input.length && isHexChar(input[tagEnd]!)) tagEnd += 1;
    const tag = input.slice(start + 'DATA '.length, tagEnd);
    if (tag !== '' && input[tagEnd] === '\n') {
      const bodyStart = tagEnd + 1;
      let close = bodyStart;
      while (close < input.length) {
        const at = input.indexOf('\nEND ', close);
        if (at === -1) break;
        let endTag = at + 5;
        while (endTag < input.length && isHexChar(input[endTag]!)) endTag += 1;
        const closing = input.slice(at + 5, endTag);
        if (closing !== '' && (!sameTag || closing.startsWith(tag))) {
          return input.slice(bodyStart, at);
        }
        close = at + 1;
      }
    }
    from = start + 1;
  }
  return null;
}

export function dataOf(input: string): Record<string, unknown> {
  const body = dataBody(input, true);
  if (body === null) return {};
  try {
    const value: unknown = JSON.parse(body);
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function greedyOrder(cars: { id: string }[], clashes: { a: string; b: string }[], maxCars: number): string[] {
  const keys = new Set(
    clashes.map((clash) => (clash.a <= clash.b ? `${clash.a}\0${clash.b}` : `${clash.b}\0${clash.a}`)),
  );
  const key = (a: string, b: string): string => (a <= b ? `${a}\0${b}` : `${b}\0${a}`);
  const order: string[] = [];
  for (const car of cars) {
    if (order.length >= maxCars) break;
    if (order.some((id) => keys.has(key(id, car.id)))) continue;
    order.push(car.id);
  }
  return order;
}

export function dispatcherReply(request: AskRequest): string {
  const data = dataOf(request.input);
  const cars = Array.isArray(data.cars) ? (data.cars as { id: string }[]) : [];
  const clashes = Array.isArray(data.clashes) ? (data.clashes as { a: string; b: string; files: string[] }[]) : [];
  const pairs = Array.isArray(data.pairs) ? (data.pairs as { id: string }[]) : [];
  const maxCars = typeof data.maxCars === 'number' ? data.maxCars : 12;
  const maxRepairs = typeof data.maxRepairs === 'number' ? data.maxRepairs : 4;
  const order = greedyOrder(cars, clashes, maxCars);
  const repairs = pairs.slice(0, maxRepairs).map((pair) => pair.id);
  return JSON.stringify({ order, repairs, why: 'Chosen by the test dispatcher.' });
}

export function scriptedReply(request: AskRequest): AskReply {
  if (request.role === 'dispatcher') {
    return { text: dispatcherReply(request), usage: { inputTokens: 100, outputTokens: 20 } };
  }
  if (request.role === 'detective') {
    return {
      text: JSON.stringify({ kind: 'neighbours', why: 'The edits touch the same lines.', proof: [] }),
      usage: { inputTokens: 100, outputTokens: 20 },
    };
  }
  return {
    text: JSON.stringify({ headline: 'A quiet night', text: 'The train is ready.' }),
    usage: { inputTokens: 10, outputTokens: 5 },
  };
}

export function scriptedRun(onCall?: (request: AskRequest) => void | Promise<void>): RunModel {
  return async (request) => {
    await onCall?.(request);
    return scriptedReply(request);
  };
}

export async function scriptedMend(input: MendInput): Promise<MendResult> {
  await writeFile(join(input.dir, 'src', 'clash.ts'), 'export function value() {\n  return 2;\n  return 3;\n}\n');
  return {
    outcome: 'edited',
    retryable: false,
    answer: 'Wrote the combined return.',
    usd: 0.05,
    seconds: 1,
    model: 'stub',
    exit: 0,
    tools: { calls: 1, successes: 1, errors: 0, denials: 0 },
  };
}

export function questionOf(request: AskRequest): string {
  const body = dataBody(request.input, false);
  const payload = body !== null ? body : request.input;
  return questionKey(request.role, request.instructions, payload);
}

export function sonarGate(input: {
  analyses: () => { number: number; sha: string }[] | Promise<{ number: number; sha: string }[]>;
  failed?: { value: boolean };
  host?: string;
  projectKey?: string;
}): GateDeps {
  const json = (value: unknown): Response => new Response(JSON.stringify(value), { status: 200 });
  return {
    host: input.host ?? 'https://sonar.test',
    projectKey: input.projectKey ?? 'acme_app',
    token: 'sonar-token',
    now: () => 0,
    sleep: async () => {},
    fetch: (async (request: string | URL | Request) => {
      const url = String(request);
      if (url.includes('project_pull_requests/list')) {
        if (input.failed?.value === true) return json({ pullRequests: [] });
        const analyses = await input.analyses();
        return json({
          pullRequests: analyses.map((analysis) => ({
            key: String(analysis.number),
            analysisDate: '2026-01-01T00:00:00Z',
            commit: { sha: analysis.sha },
            status: { qualityGateStatus: 'OK' },
          })),
        });
      }
      if (url.includes('/api/issues/search')) return json({ issues: [] });
      return json({});
    }) as typeof fetch,
  };
}
