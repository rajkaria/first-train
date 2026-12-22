import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { OpenPull, WorkflowJob, WorkflowRun } from '../github/client.js';
import type { PullRequest } from '../types.js';

export type Hook = (point: string) => Promise<void>;

export interface WorldCounts {
  pushes: number;
  pullsOpened: number;
  comments: number;
  merges: number;
}

export interface WorldOwned {
  pull: OpenPull;
  base: string;
}

export interface WorldRun {
  workflowFile: string;
  headSha: string;
  run: WorkflowRun;
  jobs: WorkflowJob[];
}

export interface WorldPush {
  branch: string;
  sha: string;
}

export interface WorldPull {
  branch: string;
  base: string;
  number: number;
}

export interface WorldModelCall {
  role: string;
  question: string;
  priorSame: number;
  answeredBefore: number;
}

export interface WorldState {
  nextId: number;
  pulls: PullRequest[];
  owned: WorldOwned[];
  shas: Record<string, string>;
  runs: WorldRun[];
  pushLog: WorldPush[];
  pullLog: WorldPull[];
  modelCalls: WorldModelCall[];
  counts: WorldCounts;
}

export function initialWorld(pulls: PullRequest[]): WorldState {
  return {
    nextId: 100,
    pulls,
    owned: [],
    shas: {},
    runs: [],
    pushLog: [],
    pullLog: [],
    modelCalls: [],
    counts: { pushes: 0, pullsOpened: 0, comments: 0, merges: 0 },
  };
}

export function effectTotal(counts: WorldCounts): number {
  return counts.pushes + counts.pullsOpened + counts.comments + counts.merges;
}

export function effectsText(counts: WorldCounts): string {
  return `pushes ${counts.pushes}, pull requests ${counts.pullsOpened}, comments ${counts.comments}, merges ${counts.merges}`;
}

export async function readWorld(file: string): Promise<WorldState> {
  const text = await readFile(file, 'utf8');
  return JSON.parse(text) as WorldState;
}

export async function writeWorld(file: string, state: WorldState): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(`${JSON.stringify(state)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
}

const chains = new Map<string, Promise<unknown>>();

export function updateWorld<T>(file: string, mutate: (state: WorldState) => T): Promise<T> {
  const previous = chains.get(file) ?? Promise.resolve();
  const next = previous.then(async () => {
    const state = await readWorld(file);
    const result = mutate(state);
    await writeWorld(file, state);
    return result;
  });
  chains.set(file, next.catch(() => undefined));
  return next;
}
