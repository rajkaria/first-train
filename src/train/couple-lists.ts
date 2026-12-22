import type { MergeResult } from '../git/merge.js';
import type { Repo } from '../git/repo.js';
import { readBlob } from '../repair/clash.js';
import { writeTree } from '../repair/export.js';
import { canMergeLists, mergeLists } from '../repair/listmerge.js';

export interface ListJoin {
  tree: string;
  files: string[];
}

function countLines(lines: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
  return counts;
}

function addedCounts(side: readonly string[], base: readonly string[]): Map<string, number> {
  const remaining = countLines(base);
  const out = new Map<string, number>();
  for (const line of side) {
    const left = remaining.get(line) ?? 0;
    if (left > 0) {
      remaining.set(line, left - 1);
      continue;
    }
    if (line.trim() === '') continue;
    out.set(line, (out.get(line) ?? 0) + 1);
  }
  return out;
}

function keepsAddedLines(
  joinedCounts: ReadonlyMap<string, number>,
  side: string,
  other: string,
  base: string,
): boolean {
  for (const text of [side, other]) {
    const added = addedCounts(text.split('\n'), base.split('\n'));
    for (const [line, count] of added) {
      if ((joinedCounts.get(line) ?? 0) < count) return false;
    }
  }
  return true;
}

function markerFree(joined: string, side: string, other: string): boolean {
  const sideLines = new Set([...side.split('\n'), ...other.split('\n')]);
  for (const line of joined.split('\n')) {
    if (
      line.startsWith('<<<<<<< ') ||
      line.startsWith('||||||| ') ||
      line.startsWith('>>>>>>> ')
    ) {
      return false;
    }
    if (line === '=======' && !sideLines.has('=======')) return false;
  }
  return true;
}

async function verifyJoined(
  repo: Repo,
  input: { head: string; carSha: string; mergeBase: string; path: string; text: string },
): Promise<boolean> {
  const [headText, carText, baseText] = await Promise.all([
    readBlob(repo, input.head, input.path),
    readBlob(repo, input.carSha, input.path),
    readBlob(repo, input.mergeBase, input.path),
  ]);
  if (headText === null || carText === null) return false;
  if (!markerFree(input.text, headText, carText)) return false;
  return keepsAddedLines(
    countLines(input.text.split('\n')),
    headText,
    carText,
    baseText ?? '',
  );
}

export async function joinListMerge(
  repo: Repo,
  input: { head: string; carSha: string; merge: MergeResult },
): Promise<ListJoin | null> {
  if (input.merge.files.length === 0) return null;
  if (!input.merge.files.every(canMergeLists)) return null;
  const baseResult = await repo.git(['merge-base', input.head, input.carSha]);
  const mergeBase = baseResult.stdout.trim();
  if (mergeBase === '') return null;
  const files: { path: string; text: string }[] = [];
  for (const path of input.merge.files) {
    const conflictText = await readBlob(repo, input.merge.tree, path);
    if (conflictText === null) return null;
    const merged = mergeLists(conflictText);
    if (!merged.ok) return null;
    const verified = await verifyJoined(repo, {
      head: input.head,
      carSha: input.carSha,
      mergeBase,
      path,
      text: merged.text,
    });
    if (!verified) return null;
    files.push({ path, text: merged.text });
  }
  try {
    const tree = await writeTree(repo, input.merge.tree, files);
    return { tree, files: input.merge.files };
  } catch {
    return null;
  }
}
