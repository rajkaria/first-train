import { rm } from 'node:fs/promises';

const MAX_RETRIES = 5;
const RETRY_DELAY_MS = 200;

export async function removeTempDir(dir: string): Promise<void> {
  if (dir === '') return;
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: MAX_RETRIES, retryDelay: RETRY_DELAY_MS });
  } catch {
    // A temp folder left behind is housekeeping only and never fails the work that used it.
  }
}
