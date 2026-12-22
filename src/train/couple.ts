import { commitMerge, testMerge } from '../git/merge.js';
import { resolveSha, type Repo } from '../git/repo.js';
import { quietForGitHub, shortHash, shorten } from '../util/text.js';
import { joinListMerge } from './couple-lists.js';

export interface Car {
  id: string;
  numbers: number[];
  title: string;
  sha: string;
}

export interface Coupled {
  sha: string;
  boarded: Car[];
  bumped: { car: Car; files: string[] }[];
  joined: { car: string; files: string[] }[];
}

function boardMessage(car: Car, joinedFiles: readonly string[] = []): string {
  const kind = car.id.includes('+') ? 'repaired pair' : 'pull request';
  const subject = shorten(quietForGitHub(`Board ${kind} ${car.id}: ${car.title}`), 100);
  if (joinedFiles.length === 0) return subject;
  return `${subject}\n\nBoth lists kept: ${joinedFiles.join(', ')}`;
}

async function isAncestor(repo: Repo, ancestor: string, descendant: string): Promise<boolean> {
  const result = await repo.git(['merge-base', '--is-ancestor', ancestor, descendant], {
    okCodes: [0, 1],
  });
  return result.code === 0;
}

async function committerDate(repo: Repo, sha: string): Promise<string> {
  const { stdout } = await repo.git(['show', '-s', '--format=%cI', sha]);
  const date = stdout.trim();
  if (date === '') {
    throw new Error(`could not read the committer date of ${sha}`);
  }
  return date;
}

export async function couple(
  repo: Repo,
  input: { baseSha: string; cars: readonly Car[]; run?: string; runId?: string },
): Promise<Coupled> {
  const baseSha = await resolveSha(repo, input.baseSha);
  const date = await committerDate(repo, baseSha);
  const runId = input.run ?? input.runId;

  let head = baseSha;
  const boarded: Car[] = [];
  const bumped: { car: Car; files: string[] }[] = [];
  const joined: { car: string; files: string[] }[] = [];

  for (const car of input.cars) {
    const carSha = await resolveSha(repo, car.sha);
    if (await isAncestor(repo, carSha, head)) {
      boarded.push(car);
      continue;
    }

    const merge = await testMerge(repo, head, carSha);
    if (!merge.clean) {
      const listJoin = await joinListMerge(repo, { head, carSha, merge });
      if (listJoin === null) {
        bumped.push({ car, files: merge.files });
        continue;
      }
      head = await commitMerge(
        repo,
        listJoin.tree,
        [head, carSha],
        boardMessage(car, listJoin.files),
        date,
        runId,
      );
      boarded.push(car);
      joined.push({ car: car.id, files: listJoin.files });
      continue;
    }

    head = await commitMerge(repo, merge.tree, [head, carSha], boardMessage(car), date, runId);
    boarded.push(car);
  }

  return { sha: head, boarded, bumped, joined };
}

function hashed(baseSha: string, shas: readonly string[], runId?: string): string {
  const parts = [baseSha, ...shas];
  if (runId !== undefined && runId !== '') parts.push(runId);
  return shortHash(...parts);
}

export function trainBranch(baseSha: string, cars: readonly Car[], runId?: string): string {
  return `first-train/${hashed(baseSha, cars.map((car) => car.sha), runId)}`;
}

export function pairBranch(baseSha: string, shas: readonly string[], runId?: string): string {
  return `first-train/pair-${hashed(baseSha, shas, runId)}`;
}
