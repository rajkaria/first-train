import type { Entry } from '../ledger/ledger.js';
import { readCutOff, readErrors, readPulls, readRefused, readSpend, readTimes, readWords, markRepaired } from './facts-counts.js';
import { readDecisions } from './facts-decisions.js';
import { str } from './facts-helpers.js';
import { readCorrections } from './facts-corrections.js';
import { readHiddenPairs } from './facts-hidden.js';
import { readLeftOut, readRivals } from './facts-people.js';
import { readRepairs } from './facts-repairs.js';
import { readTitleMaps } from './facts-titles.js';
import { readBase, readQueue, readTrain, readTrainReason } from './facts-train.js';
import { readUnanswered } from './facts-unanswered.js';
import type { Facts } from './facts-types.js';

export type * from './facts-types.js';

export function readFacts(entries: readonly Entry[], options: { queue: string; repo: string }): Facts {
  const titleMaps = readTitleMaps(entries);
  const times = readTimes(entries);
  const { queue, clashes } = readQueue(entries);
  const train = readTrain(entries, options.repo, titleMaps.titles, titleMaps.authors);
  const repairs = readRepairs(entries, titleMaps.titles, options.repo);
  const rivals = readRivals(entries, titleMaps.titles);
  const onTrain = new Set<number>();
  if (train !== null) {
    for (const car of train.cars) for (const number of car.numbers) onTrain.add(number);
  }
  const leftOut = readLeftOut(entries, titleMaps.titles, rivals).filter(
    (item) => item.numbers.length === 0 || !item.numbers.every((number) => onTrain.has(number)),
  );
  markRepaired(clashes, repairs);
  const pulled = readPulls(entries);
  const spend = readSpend(entries);
  const errors = readErrors(entries);
  const words = readWords(entries);
  const run = str(entries[0]?.run);
  const decisions = readDecisions(entries, titleMaps.titles, rivals, onTrain);
  const empty =
    train === null &&
    queue.ready === 0 &&
    repairs.filter((item) => item.outcome === 'repaired').length === 0;
  return {
    run,
    queueRepo: options.queue,
    repo: options.repo,
    base: readBase(entries),
    titles: Object.fromEntries(titleMaps.titles),
    authors: Object.fromEntries(titleMaps.authors),
    ...times,
    running: times.started !== null && times.ended === null,
    cutOff: readCutOff(entries),
    queue,
    clashes: clashes.map((clash) => ({ ...clash })),
    train,
    hiddenPairs: readHiddenPairs(entries),
    trainReason: readTrainReason(entries),
    decisions,
    repairs,
    rivals,
    leftOut,
    corrections: readCorrections(entries),
    refused: readRefused(entries),
    checksRun: pulled.checksRun,
    checksEarlier: pulled.checksEarlier,
    checksSeq: pulled.checksSeq,
    checkJobs: pulled.checkJobs,
    pullsOpened: pulled.opened,
    pullsOpenedSeqs: pulled.openedSeqs,
    pullsClosed: pulled.closed,
    pullsClosedSeqs: pulled.closedSeqs,
    spend,
    questionsToModels: spend.byRole.reduce((sum, role) => sum + role.calls, 0),
    errors,
    unanswered: readUnanswered(entries),
    words,
    empty,
  };
}
