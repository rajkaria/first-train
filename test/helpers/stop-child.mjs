import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [outDir, sideDir, stopArg = '-', ...nightArgs] = process.argv.slice(2);
const stopPrefix = stopArg === '-' ? '' : stopArg;

function load(relative) {
  return import(pathToFileURL(join(outDir, relative)).href);
}

function waitForever() {
  return new Promise(() => {
    setInterval(() => {}, 60_000);
  });
}

const { openSession } = await load('drill/session.js');
const { runNightCommand } = await load('commands/night.js');

const hook = async (point) => {
  if (stopPrefix !== '' && point.startsWith(stopPrefix)) {
    process.stdout.write(`STOP ${point}\n`);
    await waitForever();
  }
};

const session = await openSession({ sideDir, hook });
const code = await runNightCommand(nightArgs, {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  isTTY: false,
  cwd: sideDir,
  open: async () => session.ctx,
});
await session.close();
process.exitCode = code;
