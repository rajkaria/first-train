import type { Entry } from '../ledger/ledger.js';
import { readErrors, readPulls, readRefused, readSpend, readTimes, readWords, markRepaired } from './facts-counts.js';
import { str } from './facts-helpers.js';
import { readLeftOut, readRivals } from './facts-people.js';
import { readQueue, readRepairs, readTrain, titlesOf } from './facts-train.js';
import type { Facts } from './facts-types.js';

export type * from './facts-types.js';

export function readFacts(entries: readonly Entry[], options: { queue: string; repo: string }): Facts {
  const titles = titlesOf(entries);
  const times = readTimes(entries);
  const { queue, clashes } = readQueue(entries);
  const train = readTrain(entries, options.queue, titles);
  const repairs = readRepairs(entries, titles, options.queue);
  const rivals = readRivals(entries, titles);
  const onTrain = new Set<number>();
  if (train !== null) {
    for (const car of train.cars) for (const number of car.numbers) onTrain.add(number);
  }
  const leftOut = readLeftOut(entries, titles, rivals).filter(
    (item) => item.numbers.length === 0 || !item.numbers.every((number) => onTrain.has(number)),
  );
  markRepaired(clashes, repairs);
  const pulled = readPulls(entries);
  const spend = readSpend(entries);
  const errors = readErrors(entries);
  const words = readWords(entries);
  const run = str(entries[0]?.run);
  const empty =
    train === null &&
    queue.ready === 0 &&
    repairs.filter((item) => item.outcome === 'repaired').length === 0;
  return {
    run,
    queueRepo: options.queue,
    repo: options.repo,
    ...times,
    running: times.started !== null && times.ended === null,
    queue,
    clashes: clashes.map((clash) => ({ ...clash })),
    train,
    repairs,
    rivals,
    leftOut,
    refused: readRefused(entries),
    checksRun: pulled.checksRun,
    checksSeq: pulled.checksSeq,
    checkJobs: pulled.checkJobs,
    pullsOpened: pulled.opened,
    pullsOpenedSeqs: pulled.openedSeqs,
    pullsClosed: pulled.closed,
    pullsClosedSeqs: pulled.closedSeqs,
    spend,
    errors,
    words,
    empty,
  };
}
