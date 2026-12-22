import type { Context } from '../context.js';
import { writeReportFromEntries } from '../report/write.js';

export function signalExitCode(signal: NodeJS.Signals): number {
  return signal === 'SIGINT' ? 130 : 143;
}

export interface StopOptions {
  abort: () => void;
  cleanup: () => Promise<void>;
}

export interface StopGuard {
  interrupted(): boolean;
  dispose(): void;
}

export function installStopGuard(options: StopOptions): StopGuard {
  let stopping = false;
  let stopped = false;
  const onSignal = (signal: NodeJS.Signals): void => {
    const code = signalExitCode(signal);
    if (stopping) {
      process.exit(code);
      return;
    }
    stopping = true;
    stopped = true;
    options.abort();
    const fallback = setTimeout(() => process.exit(code), 9_000);
    void Promise.resolve()
      .then(() => options.cleanup())
      .catch(() => undefined)
      .then(() => {
        clearTimeout(fallback);
        process.exit(code);
      });
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  return {
    interrupted: () => stopped,
    dispose: () => {
      process.removeListener('SIGINT', onSignal);
      process.removeListener('SIGTERM', onSignal);
    },
  };
}

export function parked(): Promise<never> {
  return new Promise<never>(() => undefined);
}

export async function writeFinalReport(ctx: Context): Promise<void> {
  try {
    await writeReportFromEntries({
      entries: ctx.ledger.entries(),
      config: ctx.config,
      runDir: ctx.runDir,
    });
  } catch {
    // A failing report must never stop the run from ending.
  }
}
