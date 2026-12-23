import type { Facts, LeftOutFact } from './facts.js';
import { capWords, plainSentence } from './format.js';

export interface LeftOutItem {
  fact: LeftOutFact;
  detail: string;
}

export interface LeftOutGroup {
  key: string;
  label: string;
  open: boolean;
  items: LeftOutItem[];
}

interface Kind {
  key: string;
  label: string;
  open: boolean;
}

function classify(reason: string, base: string): Kind {
  const lower = reason.trim().toLowerCase();
  if (lower === 'draft' || lower.includes('is a draft')) {
    return { key: 'draft', label: 'Draft', open: false };
  }
  if (lower === 'checks failed') return { key: 'checks-failed', label: 'Checks failed', open: false };
  if (lower === 'checks still running') return { key: 'checks-running', label: 'Checks still running', open: false };
  if (lower === 'no checks') return { key: 'no-checks', label: 'No checks', open: false };
  if (lower === 'targets another branch') return { key: 'other-branch', label: 'Targets another branch', open: false };
  if (lower.startsWith('github says it conflicts with ')) {
    return { key: 'clash-main', label: `Clashes with ${base}`, open: false };
  }
  if (lower.startsWith('github has not worked out')) {
    return { key: 'merge-unknown', label: 'GitHub has not worked out if it merges', open: false };
  }
  if (lower.includes('could not be fetched')) {
    return { key: 'fetch-failed', label: 'Could not be fetched', open: false };
  }
  if (lower === 'changes .github/') {
    return { key: 'workflows', label: 'Changes the workflows, a person must merge it', open: false };
  }
  if (lower.includes('quality gate') || lower.startsWith('it was left out')) {
    return { key: 'gate', label: 'Quality gate', open: true };
  }
  if (lower.startsWith('it fails ') && lower.includes('by itself')) {
    return { key: 'stale', label: 'Fails on its own', open: true };
  }
  if (lower.startsWith('it fails with ')) {
    return { key: 'crowd', label: 'Crowd', open: true };
  }
  if (
    (lower.startsWith('it clashes with ') && lower.includes('when the checks run')) ||
    (lower.startsWith('fails') && lower.includes('together with'))
  ) {
    return { key: 'checks-together', label: 'Checks failed together', open: true };
  }
  if (lower.includes('nearly the same entry') || lower.startsWith('both make the same fix')) {
    return { key: 'same-entry', label: 'Nearly the same entry', open: true };
  }
  if (lower.startsWith('it waits for a decision')) {
    return { key: 'decision', label: 'Waits for a decision', open: true };
  }
  if (lower.startsWith('repaired with ')) {
    return { key: 'repaired-left-out', label: 'Repaired pair left out', open: true };
  }
  if (lower.startsWith('it clashes with ') && lower.endsWith(' on the train')) {
    return { key: 'clash-train', label: 'Clashes with the train', open: true };
  }
  if (lower === 'it did not fit on this train') {
    return { key: 'did-not-fit', label: 'Did not fit on this train', open: true };
  }
  return { key: `other:${lower}`, label: capWords(plainSentence(reason), 60), open: false };
}

function detailOf(fact: LeftOutFact, kind: Kind): string {
  if (!kind.open) return '';
  if (kind.key === 'gate') return plainSentence(fact.reason.replace(/^It was left out:\s*/i, ''));
  return plainSentence(fact.reason);
}

export function leftOutGroups(facts: Facts): LeftOutGroup[] {
  const map = new Map<string, LeftOutGroup>();
  for (const fact of facts.leftOut) {
    const kind = classify(fact.reason, facts.base);
    const group = map.get(kind.key) ?? { key: kind.key, label: kind.label, open: kind.open, items: [] };
    group.items.push({ fact, detail: detailOf(fact, kind) });
    map.set(kind.key, group);
  }
  const groups = [...map.values()];
  for (const group of groups) {
    group.items.sort((a, b) => Number(a.fact.id) - Number(b.fact.id) || a.fact.id.localeCompare(b.fact.id));
  }
  groups.sort((a, b) => {
    if (a.open !== b.open) return a.open ? -1 : 1;
    return b.items.length - a.items.length || a.label.localeCompare(b.label);
  });
  return groups;
}

export function leftOutTotal(groups: readonly LeftOutGroup[]): number {
  return groups.reduce((sum, group) => sum + group.items.length, 0);
}
