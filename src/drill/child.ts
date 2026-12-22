import { openSession, runDrillRound } from './session.js';

function waitForKill(): Promise<never> {
  return new Promise<never>(() => {
    setInterval(() => undefined, 60_000);
  });
}

async function main(): Promise<void> {
  const [sideDir, stopArg, brokenArg] = process.argv.slice(2);
  if (sideDir === undefined) throw new Error('The drill child needs a side folder.');
  const stopPoint = stopArg === undefined || stopArg === '-' ? '' : stopArg;
  const hook = async (point: string): Promise<void> => {
    if (stopPoint !== '' && point === stopPoint) {
      process.stdout.write(`STOP ${point}\n`);
      await waitForKill();
    }
  };
  const session = await openSession({
    sideDir,
    hook,
    brokenEffects: brokenArg === 'broken',
  });
  try {
    const result = await runDrillRound(session, hook, (step) => {
      process.stdout.write(`STEP ${step}\n`);
    });
    process.stdout.write(`DONE ${result.outcome}\n`);
  } finally {
    await session.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
