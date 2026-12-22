import type { Entry } from '../ledger/ledger.js';
import { entryKey } from '../ledger/keys.js';
import { idNumbers, num, obj, roundUsd, str, strings, type Obj } from './facts-helpers.js';
import type { RepairFact } from './facts-types.js';

function howText(how: string): string {
  if (how === 'lists') return 'Code kept both lists';
  if (how === 'tirion') return 'Tirion wrote the repair';
  if (how === 'lists+tirion') return 'Code kept both lists, then Tirion wrote the rest';
  return 'No repair was made';
}

function whoText(how: string): string {
  if (how === 'lists') return 'code, both lists kept';
  if (how === 'tirion') return 'Tirion';
  if (how === 'lists+tirion') return 'code, both lists kept, then Tirion';
  return 'no repair';
}

function proofUrls(entries: readonly Entry[], proof: Obj | null): string[] {
  const urls: string[] = [];
  const add = (url: string): void => {
    if (url !== '' && !urls.includes(url)) urls.push(url);
  };
  if (proof !== null) {
    add(str(proof.pullUrl));
    add(str(proof.url));
    const sha = str(proof.sha);
    const branch = str(proof.branch);
    for (const entry of entries) {
      if (entry.kind !== 'checks.done') continue;
      if ((sha !== '' && entry.sha === sha) || (branch !== '' && entry.branch === branch)) {
        add(str(entry.runUrl));
        add(str(entry.pullUrl));
      }
    }
  }
  return urls;
}

export function readRepairs(
  entries: readonly Entry[],
  titles: Map<string, string>,
  queue: string,
): RepairFact[] {
  const byKey = new Map<string, Entry>();
  for (const entry of entries) {
    if (entry.kind !== 'repair.done') continue;
    byKey.set(entryKey(entry), entry);
  }
  const repairs: RepairFact[] = [];
  for (const entry of byKey.values()) {
    const id = str(entry.id);
    const car = obj(entry.car);
    const proof = obj(entry.proof);
    const proofPull = num(proof?.pull);
    const proofBranch = str(proof?.branch);
    const urls = proofUrls(entries, proof);
    const pullUrl = str(proof?.pullUrl);
    if (pullUrl === '' && proofPull > 0) urls.unshift(`https://github.com/${queue}/pull/${proofPull}`);
    const attempts = Array.isArray(entry.attempts) ? entry.attempts.length : num(entry.attempts);
    const numbers = idNumbers(id);
    const title =
      str(car?.title) ||
      str(entry.title) ||
      (numbers.length > 1 ? `Repair the clash between ${numbers[0]} and ${numbers[1]}` : '') ||
      titles.get(id) ||
      id;
    const how = str(entry.how);
    repairs.push({
      id,
      title,
      outcome: str(entry.outcome),
      reason: str(entry.reason),
      how,
      howText: howText(how),
      who: whoText(how),
      files: strings(entry.files),
      attempts,
      proofUrls: urls.filter((url) => url !== ''),
      branch: proofBranch || str(entry.branch),
      usd: roundUsd(num(entry.usd) || num(car?.usd)),
      seq: entry.seq,
    });
  }
  repairs.sort((a, b) => a.seq - b.seq);
  return repairs;
}
