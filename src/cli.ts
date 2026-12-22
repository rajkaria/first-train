#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { runScanCommand, USAGE, UsageError } from './commands/scan.js';
import { runInitCommand } from './commands/init.js';
import { runRepairCommand } from './commands/repair.js';
import { runReportCommand } from './commands/report.js';
import { runDrillCommand } from './commands/drill.js';
import { runNightCommand } from './commands/night.js';
import { runRideCommand } from './commands/ride.js';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
  readToken?: () => Promise<string | null>;
}

function version(): string {
  try {
    const here = dirname(fileURLToPath(import.meta.url));
    const file = join(here, '..', 'package.json');
    const data = JSON.parse(readFileSync(file, 'utf8')) as { version?: string };
    return data.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function usageFor(command: string | undefined): string {
  if (command === undefined) return USAGE;
  const prefix = `first-train ${command} `;
  const line = USAGE.split('\n').find((item) => item.trim().startsWith(prefix));
  return line === undefined ? USAGE : line.trim();
}

function asksForHelp(command: string | undefined, rest: readonly string[]): boolean {
  if (command === 'help' || command === '--help' || command === '-h') return true;
  return rest.some((arg) => arg === '--help' || arg === '-h');
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  const [command, ...rest] = argv;
  try {
    if (command === undefined) {
      io.stderr(`${USAGE}\n`);
      return 2;
    }
    if (asksForHelp(command, rest)) {
      io.stdout(`${USAGE}\n`);
      return 0;
    }
    if (command === '--version' || command === '-v') {
      io.stdout(`${version()}\n`);
      return 0;
    }
    if (command === 'scan') {
      return await runScanCommand(rest, io);
    }
    if (command === 'init') {
      return await runInitCommand(rest, io);
    }
    if (command === 'repair') {
      return await runRepairCommand(rest, io);
    }
    if (command === 'night') {
      return await runNightCommand(rest, io);
    }
    if (command === 'ride') {
      return await runRideCommand(rest, io);
    }
    if (command === 'report') {
      return await runReportCommand(rest, io);
    }
    if (command === 'drill') {
      return await runDrillCommand(rest, io);
    }
    throw new UsageError(`unknown command "${command}". Run first-train help.`);
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`${error.message}\n${usageFor(command)}\n`);
      return 2;
    }
    const debug = (io.env ?? process.env).FIRST_TRAIN_DEBUG;
    const message = error instanceof Error ? error.message : String(error);
    io.stderr(debug && error instanceof Error && error.stack ? `${error.stack}\n` : `${message}\n`);
    return 1;
  }
}

function isDirect(argv1: string | undefined): boolean {
  if (argv1 === undefined) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

const direct = isDirect(process.argv[1]);
if (direct) {
  void runCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    isTTY: process.stderr.isTTY === true,
  }).then((code) => {
    process.exitCode = code;
  });
}
