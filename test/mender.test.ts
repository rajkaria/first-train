import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { mend, type MendResult } from '../src/repair/mender.js';

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  delete process.env.TIRION_BIN;
  delete process.env.GITHUB_TOKEN;
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-mender-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function fakeTirion(script: string): Promise<string> {
  const dir = await tempDir();
  const file = join(dir, 'tirion.mjs');
  await writeFile(file, `#!/usr/bin/env node\n${script}\n`);
  await chmod(file, 0o755);
  return file;
}

function fakeBody(options: { exit?: number; answer?: string } = {}): string {
  const exit = options.exit ?? 0;
  const answer = options.answer ?? 'the repair is done';
  return [
    "import { writeFileSync } from 'node:fs';",
    "const args = process.argv.slice(2);",
    "const c = args.indexOf('-C');",
    "const dir = c >= 0 ? args[c + 1] : '.';",
    "writeFileSync(dir + '/argv.json', JSON.stringify(args));",
    "writeFileSync(dir + '/env.json', JSON.stringify(process.env));",
    "writeFileSync(dir + '/edit.txt', 'edited by tirion\\n');",
    `const result = { message: ${JSON.stringify(answer)},`,
    "  usage: { session: { estimated_usd_micros: 1234, input_tokens: 10, output_tokens: 20 } },",
    "  tools: { calls: 3, successes: 3, errors: 0, denials: 0 } };",
    "process.stdout.write(JSON.stringify(result));",
    `process.exit(${exit});`,
  ].join('\n');
}

interface MendRun {
  result: MendResult;
  dir: string;
  env: Record<string, string>;
}

async function runMend(script: string, modelKeys: Record<string, string> = { deepseek: 'key-12345' }): Promise<MendRun> {
  const dir = await tempDir();
  const stateDir = await tempDir();
  const sessionFile = join(stateDir, 'session.jsonl');
  process.env.TIRION_BIN = await fakeTirion(script);
  const result = await mend({
    dir,
    prompt: 'repair this clash',
    model: 'deepseek:deepseek-v4-pro',
    capUsd: 1,
    timeoutMs: 30_000,
    stateDir,
    sessionFile,
    modelKeys,
  });
  const env = JSON.parse(await readFile(join(dir, 'env.json'), 'utf8')) as Record<string, string>;
  return { result, dir, env };
}

describe('mend', () => {
  it('runs the fake tirion in the folder with a clean environment', async () => {
    process.env.GITHUB_TOKEN = 'secret-github-token-12345';
    const { result, dir, env } = await runMend(fakeBody());

    expect(result.outcome).toBe('edited');
    expect(result.retryable).toBe(false);
    expect(result.answer).toBe('the repair is done');
    expect(result.usd).toBeCloseTo(0.001234, 6);
    expect(result.tools).toEqual({ calls: 3, successes: 3, errors: 0, denials: 0 });

    expect(await readFile(join(dir, 'edit.txt'), 'utf8')).toBe('edited by tirion\n');

    const argv = JSON.parse(await readFile(join(dir, 'argv.json'), 'utf8')) as string[];
    expect(argv).toContain('--prompt');
    expect(argv).toContain('--format');
    expect(argv).toContain('result-json');
    expect(argv).toContain('--deny-tool');
    expect(argv).toContain('shell');

    expect(env.GITHUB_TOKEN).toBeUndefined();
    expect(env.DEEPSEEK_API_KEY).toBe('key-12345');
    expect(env.TIRION_BUILD_PROVIDER_PROFILE).toBe('deepseek');
    expect(env.TIRION_BUILD_BASE_MODEL).toBe('deepseek-v4-pro');
    expect(env.TIRION_SESSION_COST_CAP_USD).toBe('1');
  });

  it('marks exit 75 as a retryable connection failure', async () => {
    const { result } = await runMend(fakeBody({ exit: 75 }));
    expect(result.outcome).toBe('failed');
    expect(result.retryable).toBe(true);
    expect(result.exit).toBe(75);
  });

  it('reads a needs-person answer', async () => {
    const { result } = await runMend(fakeBody({ answer: 'NEEDS A PERSON: they want opposite things' }));
    expect(result.outcome).toBe('needs-person');
    expect(result.answer).toContain('NEEDS A PERSON:');
  });

  it('gives a clear message when the program is missing', async () => {
    process.env.TIRION_BIN = join(tmpdir(), 'no-such-tirion');
    const dir = await tempDir();
    const stateDir = await tempDir();
    await expect(
      mend({
        dir,
        prompt: 'x',
        model: 'deepseek:deepseek-v4-pro',
        capUsd: 1,
        timeoutMs: 1000,
        stateDir,
        sessionFile: join(stateDir, 's.jsonl'),
        modelKeys: { deepseek: 'key' },
      }),
    ).rejects.toThrow(/install it from https:\/\/github\.com\/tirioncode\/tirion/);
  });
});
