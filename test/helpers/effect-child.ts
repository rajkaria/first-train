import { appendFileSync } from 'node:fs';
import { effect } from '../../src/ledger/effects.js';
import { openLedger } from '../../src/ledger/ledger.js';

const ledgerFile = process.argv[2];
const actionFile = process.argv[3];

if (ledgerFile === undefined || actionFile === undefined) {
  process.stderr.write('usage: effect-child <ledger-file> <action-file>\n');
  process.exit(2);
}

const ledger = openLedger(ledgerFile, 'child-run');

void effect<{ lines: number }>(ledger, {
  key: 'append',
  what: 'append a line and hang',
  find: async () => null,
  act: async () => {
    appendFileSync(actionFile, 'done\n');
    setInterval(() => {}, 1000);
    await new Promise<never>(() => {});
    return { lines: 1 };
  },
});
