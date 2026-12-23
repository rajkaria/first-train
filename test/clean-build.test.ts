import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { run } from '../src/util/run.js';
import { tempSetup } from './helpers/repo.js';

const { tempDir } = tempSetup();
const cleanScript = resolve(import.meta.dirname, '..', 'scripts', 'clean-dist.mjs');

async function makePackage(): Promise<{ dir: string; script: string }> {
  const dir = await tempDir('first-train-clean-');
  await mkdir(join(dir, 'scripts'));
  const script = join(dir, 'scripts', 'clean-dist.mjs');
  await copyFile(cleanScript, script);
  return { dir, script };
}

describe('clean-dist', () => {
  it('removes a stale file in dist and leaves files outside dist untouched', async () => {
    const { dir, script } = await makePackage();
    await mkdir(join(dir, 'dist', 'repair'), { recursive: true });
    await writeFile(join(dir, 'dist', 'repair', 'launch-job.js'), 'stale');
    await writeFile(join(dir, 'keep.txt'), 'keep');
    await mkdir(join(dir, 'other', 'dist'), { recursive: true });
    await writeFile(join(dir, 'other', 'dist', 'keep.js'), 'keep');

    await run(process.execPath, [script], { cwd: join(dir, 'other') });

    expect(existsSync(join(dir, 'dist'))).toBe(false);
    expect(existsSync(join(dir, 'keep.txt'))).toBe(true);
    expect(existsSync(join(dir, 'other', 'dist', 'keep.js'))).toBe(true);
  });

  it('does not fail when dist is missing', async () => {
    const { dir, script } = await makePackage();
    const result = await run(process.execPath, [script], { cwd: dir });
    expect(result.code).toBe(0);
  });
});
