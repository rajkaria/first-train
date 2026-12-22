import type { Entry } from '../ledger/ledger.js';
import { arr, obj, str, type Obj } from './facts-helpers.js';

export interface TitleMaps {
  titles: Map<string, string>;
  authors: Map<string, string>;
}

function addTitle(titles: Map<string, string>, key: unknown, title: unknown): void {
  const name = str(key);
  const text = str(title);
  if (name !== '' && text !== '' && !titles.has(name)) titles.set(name, text);
}

function addAuthor(authors: Map<string, string>, key: unknown, author: unknown): void {
  const name = str(key);
  const text = str(author);
  if (name !== '' && text !== '' && !authors.has(name)) authors.set(name, text);
}

function addItem(
  item: unknown,
  titles: Map<string, string>,
  authors: Map<string, string> | null,
): void {
  const record = obj(item);
  if (record === null) return;
  addTitle(titles, record.number, record.title);
  addTitle(titles, record.id, record.title);
  if (authors !== null) {
    addAuthor(authors, record.number, record.author);
    addAuthor(authors, record.id, record.author);
  }
}

function addLook(entry: Entry, maps: TitleMaps, newest: boolean): void {
  const look = obj(entry.scan) ?? entry;
  const titles = newest ? new Map<string, string>() : maps.titles;
  const authors = newest ? new Map<string, string>() : maps.authors;
  for (const key of ['ready', 'pulls', 'notReady', 'items']) {
    for (const item of arr((look as Obj)[key])) addItem(item, titles, authors);
  }
  if (!newest) return;
  for (const [key, title] of titles) if (!maps.titles.has(key)) maps.titles.set(key, title);
  for (const [key, author] of authors) if (!maps.authors.has(key)) maps.authors.set(key, author);
}

export function readTitleMaps(entries: readonly Entry[]): TitleMaps {
  const maps: TitleMaps = { titles: new Map(), authors: new Map() };
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.kind !== 'round.looked') continue;
    addLook(entry, maps, true);
    break;
  }
  for (const entry of entries) {
    if (entry.kind === 'round.looked') {
      addLook(entry, maps, false);
      continue;
    }
    for (const key of ['ready', 'pulls', 'cars', 'items', 'notReady']) {
      for (const item of arr(entry[key])) addItem(item, maps.titles, maps.authors);
    }
    const car = obj(entry.car);
    if (car !== null) {
      addTitle(maps.titles, car.id, car.title);
      for (const number of arr(car.numbers)) addTitle(maps.titles, number, car.title);
    }
    const proof = obj(entry.proof);
    if (proof !== null) addTitle(maps.titles, proof.pull, entry.title);
    if (typeof entry.number === 'number' && typeof entry.title === 'string') {
      addTitle(maps.titles, entry.number, entry.title);
    }
  }
  return maps;
}
