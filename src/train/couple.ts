import { commitMerge, testMerge } from '../git/merge.js';
import { resolveSha, type Repo } from '../git/repo.js';
import { quietForGitHub, shortHash, shorten } from '../util/text.js';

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
}

function boardMessage(car: Car): string {
  const kind = car.id.includes('+') ? 'repaired pair' : 'pull request';
  return shorten(quietForGitHub(`Board ${kind} ${car.id}: ${car.title}`), 100);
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
  input: { baseSha: string; cars: readonly Car[] },
): Promise<Coupled> {
  const baseSha = await resolveSha(repo, input.baseSha);
  const date = await committerDate(repo, baseSha);

  let head = baseSha;
  const boarded: Car[] = [];
  const bumped: { car: Car; files: string[] }[] = [];

  for (const car of input.cars) {
    const carSha = await resolveSha(repo, car.sha);
    if (await isAncestor(repo, carSha, head)) {
      boarded.push(car);
      continue;
    }

    const merge = await testMerge(repo, head, carSha);
    if (!merge.clean) {
      bumped.push({ car, files: merge.files });
      continue;
    }

    head = await commitMerge(repo, merge.tree, [head, carSha], boardMessage(car), date);
    boarded.push(car);
  }

  return { sha: head, boarded, bumped };
}

export function trainBranch(baseSha: string, cars: readonly Car[]): string {
  return `first-train/${shortHash(baseSha, ...cars.map((car) => car.sha))}`;
}

export function pairBranch(
  baseSha: string,
  shas: readonly string[],
  attempt: number,
): string {
  if (!Number.isInteger(attempt) || attempt < 1) {
    throw new Error('a pair attempt must be a whole number from 1 up');
  }
  const hash = shortHash(baseSha, ...shas);
  if (attempt === 1) return `first-train/pair-${hash}`;
  return `first-train/again-${attempt}-${hash}`;
}
