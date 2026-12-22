import { run } from '../util/run.js';

const tokenNames = ['FIRST_TRAIN_GITHUB_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN'] as const;

export async function findToken(
  env: NodeJS.ProcessEnv = process.env,
  readGhToken?: () => Promise<string | null>,
): Promise<string | null> {
  for (const name of tokenNames) {
    const value = env[name];
    if (value && value.trim().length > 0) {
      return value.trim();
    }
  }
  if (readGhToken) {
    return readGhToken();
  }
  try {
    const result = await run('gh', ['auth', 'token']);
    return result.stdout.trim() || null;
  } catch {
    return null;
  }
}
