import { describe, expect, it } from 'vitest';
import { createFakeGitHub } from '../src/github/fake.js';
import { onlyWriteTo } from '../src/github/guard.js';
import type { GitHub } from '../src/github/client.js';

describe('onlyWriteTo', () => {
  it('refuses a write to another repository before any request', async () => {
    const fake = createFakeGitHub({ writable: ['owner/repo'] });
    const guarded = onlyWriteTo(fake.github, 'owner/repo');
    await expect(
      guarded.createPull('other/repo', { head: 'feat', base: 'main', title: 't', body: 'b' }),
    ).rejects.toThrow('First Train may only write to owner/repo, not other/repo.');
    await expect(guarded.syncFork('other/repo', 'main')).rejects.toThrow(
      'First Train may only write to owner/repo, not other/repo.',
    );
    expect(fake.calls).toHaveLength(0);
  });

  it('allows reads and writes on the allowed repository, ignoring case', async () => {
    const fake = createFakeGitHub({ writable: ['OWNER/REPO'] });
    const guarded = onlyWriteTo(fake.github, 'owner/repo');
    const pull = await guarded.createPull('OWNER/REPO', { head: 'feat', base: 'main', title: 't', body: 'b' });
    expect(pull.headRef).toBe('feat');
    expect(await guarded.repoInfo('other/repo')).toEqual({ defaultBranch: 'main', private: false });
    expect(fake.calls.map((call) => call.method)).toEqual(['createPull', 'repoInfo']);
  });

  it('treats a method that is not a known read as a write', async () => {
    const fake = createFakeGitHub({ writable: ['owner/repo'] });
    let called = false;
    const extended = {
      ...fake.github,
      mergeUpstream: async (_repo: string, _branch: string) => {
        called = true;
      },
    } as unknown as GitHub;
    const guarded = onlyWriteTo(extended, 'owner/repo');
    await expect(
      (guarded as unknown as { mergeUpstream(repo: string, branch: string): Promise<void> }).mergeUpstream('other/repo', 'main'),
    ).rejects.toThrow('First Train may only write to owner/repo, not other/repo.');
    expect(called).toBe(false);
  });
});
