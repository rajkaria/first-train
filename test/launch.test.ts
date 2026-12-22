import { spawn } from 'node:child_process';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-launch-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function launcher(): string {
  return join(process.cwd(), 'src', 'repair', 'launch.ts');
}

interface RunResult {
  code: number | null;
  stderr: string;
}

function runLauncher(job: unknown): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ['--experimental-strip-types', '--disable-warning=ExperimentalWarning', launcher()],
      {
        env: { ...process.env, FIRST_TRAIN_LAUNCH_JOB: typeof job === 'string' ? job : JSON.stringify(job) },
        stdio: ['ignore', 'ignore', 'pipe'],
      },
    );
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += String(chunk);
    });
    child.on('exit', (code) => resolve({ code, stderr }));
  });
}

describe('launch', () => {
  it('refuses another program', async () => {
    const result = await runLauncher({ program: process.execPath, args: [] });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('named tirion');
  });

  it('refuses an unknown flag', async () => {
    const dir = await tempDir();
    const program = join(dir, 'tirion');
    await writeFile(program, '#!/usr/bin/env node\n');
    await chmod(program, 0o755);
    const result = await runLauncher({ program, args: ['--unknown', 'x'] });
    expect(result.code).toBe(2);
    expect(result.stderr).toContain('not allowed');
  });

  it('removes the job from the child environment', async () => {
    const dir = await tempDir();
    const program = join(dir, 'tirion');
    const out = join(dir, 'out.json');
    await writeFile(
      program,
      `#!/usr/bin/env node\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(out)}, JSON.stringify({ job: process.env.FIRST_TRAIN_LAUNCH_JOB ?? null, args: process.argv.slice(2) }));\n`,
    );
    await chmod(program, 0o755);
    const result = await runLauncher({ program, args: ['--prompt', '-'] });
    expect(result.code).toBe(0);
    const written = JSON.parse(await readFile(out, 'utf8')) as { job: string | null; args: string[] };
    expect(written.job).toBeNull();
    expect(written.args).toEqual(['--prompt', '-']);
  });
});
