import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function ownerOf(file: string): Promise<number | null> {
  try {
    const text = await readFile(file, 'utf8');
    const pid = Number.parseInt(text.trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

export async function acquireNightLock(runDir: string): Promise<() => Promise<void>> {
  await mkdir(runDir, { recursive: true });
  const file = join(runDir, 'lock');
  for (;;) {
    try {
      await writeFile(file, String(process.pid), { encoding: 'utf8', flag: 'wx' });
      return async () => {
        const owner = await ownerOf(file);
        if (owner === process.pid) await unlink(file).catch(() => undefined);
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const owner = await ownerOf(file);
    if (owner !== null && isAlive(owner)) {
      throw new Error(
        `Another night is already running for this run (process ${owner}). Stop it, or choose another run folder.`,
      );
    }
    await unlink(file).catch(() => undefined);
  }
}
