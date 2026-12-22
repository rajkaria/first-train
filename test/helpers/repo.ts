import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach } from 'vitest';
import { fetchRefs, openMirror, openRepo, resolveSha, type Repo } from '../../src/git/repo.js';

export interface TestRepo {
  dir: string;
  repo: Repo;
  source: Repo;
  write(path: string, content: string): Promise<void>;
  commitAll(message: string): Promise<string>;
  branch(name: string): Promise<void>;
  checkout(name: string): Promise<void>;
  sha(ref: string): Promise<string>;
  sync(): Promise<void>;
  cleanup(): Promise<void>;
}

async function initWorkingRepo(dir: string): Promise<Repo> {
  const repo = openRepo(dir);
  await repo.git(['init', '--quiet', '-b', 'main']);
  await repo.git(['config', 'user.email', 'test@example.com']);
  await repo.git(['config', 'user.name', 'Test User']);
  return repo;
}

function makeTestRepo(
  dir: string,
  source: Repo,
  repo: Repo,
  sync: () => Promise<void>,
  cleanup: () => Promise<void>,
): TestRepo {
  async function write(path: string, content: string): Promise<void> {
    const abs = join(dir, path);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }

  async function commitAll(message: string): Promise<string> {
    await source.git(['add', '-A']);
    await source.git(['commit', '--quiet', '-m', message]);
    await sync();
    return resolveSha(source, 'HEAD');
  }

  return {
    dir,
    repo,
    source,
    write,
    commitAll,
    branch: async (name) => {
      await source.git(['branch', name]);
      await sync();
    },
    checkout: async (name) => {
      await source.git(['checkout', '--quiet', name]);
      await sync();
    },
    sha: (ref) => resolveSha(repo, ref),
    sync,
    cleanup,
  };
}

export async function makeRepo(): Promise<TestRepo> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-test-'));
  const source = await initWorkingRepo(dir);
  return makeTestRepo(dir, source, source, async () => {}, () =>
    rm(dir, { recursive: true, force: true }),
  );
}

export async function makeMirrorRepo(): Promise<TestRepo> {
  const dir = await mkdtemp(join(tmpdir(), 'first-train-test-'));
  const source = await initWorkingRepo(dir);
  const mirrorRoot = await mkdtemp(join(tmpdir(), 'first-train-mirror-'));
  const mirror = await openMirror(source.dir, join(mirrorRoot, 'mirror.git'));

  async function sync(): Promise<void> {
    const head = await source.git(['symbolic-ref', '--quiet', '--short', 'HEAD'], { okCodes: [0, 1] });
    const branch = head.stdout.trim();
    if (branch !== '') {
      await mirror.git(['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);
    }
    const refs = await source.git(['for-each-ref', '--format=%(refname)', 'refs/heads']);
    if (refs.stdout.trim() !== '') {
      await fetchRefs(mirror, ['+refs/heads/*:refs/heads/*']);
    }
  }

  return makeTestRepo(dir, source, mirror, sync, async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(mirrorRoot, { recursive: true, force: true });
  });
}

export function tempSetup(): {
  repo(): Promise<TestRepo>;
  tempDir(prefix?: string): Promise<string>;
  track(cleanup: () => Promise<void>): void;
} {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });
  return {
    async repo() {
      const t = await makeRepo();
      cleanups.push(t.cleanup);
      return t;
    },
    async tempDir(prefix = 'first-train-test-') {
      const dir = await mkdtemp(join(tmpdir(), prefix));
      cleanups.push(() => rm(dir, { recursive: true, force: true }));
      return dir;
    },
    track(cleanup) {
      cleanups.push(cleanup);
    },
  };
}

export function mirrorSetup(): {
  repo(): Promise<TestRepo>;
  tempDir(prefix?: string): Promise<string>;
  track(cleanup: () => Promise<void>): void;
} {
  const cleanups: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });
  return {
    async repo() {
      const t = await makeMirrorRepo();
      cleanups.push(t.cleanup);
      return t;
    },
    async tempDir(prefix = 'first-train-test-') {
      const dir = await mkdtemp(join(tmpdir(), prefix));
      cleanups.push(() => rm(dir, { recursive: true, force: true }));
      return dir;
    },
    track(cleanup) {
      cleanups.push(cleanup);
    },
  };
}

export async function commitOnBranch(
  t: TestRepo,
  baseSha: string,
  name: string,
  files: Record<string, string> | null,
  remove: readonly string[] | null,
  message: string,
): Promise<string> {
  await t.checkout('main');
  await t.source.git(['checkout', '--quiet', '-b', name, baseSha]);
  await t.sync();
  if (files !== null) {
    for (const [path, content] of Object.entries(files)) {
      await t.write(path, content);
    }
  }
  if (remove !== null) {
    for (const path of remove) {
      await t.source.git(['rm', '--quiet', path]);
    }
  }
  return t.commitAll(message);
}
