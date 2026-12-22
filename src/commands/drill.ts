import { parseArgs } from 'node:util';
import { runDrill, type DrillOptions, type DrillResult } from '../drill/drill.js';
import { UsageError } from './scan.js';

export interface DrillCommandIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  isTTY: boolean;
  env?: NodeJS.ProcessEnv;
  cwd?: string;
}

export interface ParsedDrillArgs {
  keep: boolean;
  json: boolean;
}

export function parseDrillArgs(args: readonly string[]): ParsedDrillArgs {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...args],
      options: {
        keep: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
      allowPositionals: false,
      strict: true,
    });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : 'could not read the options.');
  }
  return {
    keep: parsed.values.keep === true,
    json: parsed.values.json === true,
  };
}

function jsonResult(result: DrillResult): Record<string, unknown> {
  return {
    ok: result.ok,
    offline: result.offline,
    kills: result.kills,
    comparisons: result.comparisons,
    verdict: result.verdict,
    ...(result.root === undefined ? {} : { kept: result.root }),
  };
}

export async function runDrillCommand(
  args: readonly string[],
  io: DrillCommandIo,
  injected: DrillOptions = {},
): Promise<number> {
  const parsed = parseDrillArgs(args);
  const result = await runDrill({ ...injected, keep: parsed.keep });
  if (parsed.json) {
    io.stdout(`${JSON.stringify(jsonResult(result), null, 2)}\n`);
  } else {
    io.stdout(result.output);
  }
  return result.exitCode;
}
