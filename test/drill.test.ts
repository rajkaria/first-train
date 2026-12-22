import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { runDrillCommand } from '../src/commands/drill.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const tsc = join(root, 'node_modules', 'typescript', 'lib', 'tsc.js');

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
      isTTY: false,
    },
  };
}

function build(): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [tsc, '-p', join(root, 'tsconfig.build.json'), '--outDir', join(root, 'dist')],
      { cwd: root },
      (error, _stdout, stderr) => {
        if (error) reject(new Error(stderr || String(error)));
        else resolve();
      },
    );
  });
}

describe('drill', () => {
  beforeAll(async () => {
    await build();
  }, 120_000);

  it(
    'runs green: every kill resumes and nothing is done twice',
    async () => {
      const { io, out } = capture();
      const code = await runDrillCommand([], io);
      expect(code).toBe(0);
      const text = out.join('');
      const lines = text.split('\n');
      expect(lines[1]).toBe(
        'Offline: GitHub, the checks, SonarQube and the models are stand-ins. Git, the ledger, the workflow and the restarts are the real code.',
      );
      expect(text).not.toContain('NOT OK');
      expect(text).toContain('ok');
      expect(text).toContain('killed');
      expect(text).toContain('resumed at');
    },
    300_000,
  );

  it(
    'reports NOT OK and exits 1 with a broken effect store',
    async () => {
      const { io, out } = capture();
      const code = await runDrillCommand([], io, { brokenEffects: true });
      expect(code).toBe(1);
      expect(out.join('')).toContain('NOT OK');
    },
    300_000,
  );

});
