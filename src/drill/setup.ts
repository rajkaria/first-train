import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { resolveSha, type Repo } from '../git/repo.js';
import { run } from '../util/run.js';
import { seedScenario, type SeedTarget } from './scenario.js';
import type { PullRequest } from '../types.js';
import { drillEnv, openDrillRepo } from './world-git.js';
import { initialWorld, writeWorld } from './world.js';

export interface DrillSide {
  dir: string;
  origin: string;
  mirror: string;
  worldFile: string;
  runDir: string;
}

export interface DrillSetup {
  root: string;
  source: Repo;
  control: DrillSide;
  drill: DrillSide;
  base: string;
  pulls: PullRequest[];
}

async function initBare(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await run('git', ['-c', 'core.hooksPath=/dev/null', 'init', '--bare', '--quiet', dir], {
    env: drillEnv(),
  });
}

function seedTarget(dir: string, source: Repo): SeedTarget {
  return {
    repo: source,
    write: async (path, content) => {
      const abs = join(dir, path);
      await mkdir(dirname(abs), { recursive: true });
      await writeFile(abs, content);
    },
    commitAll: async (message) => {
      await source.git(['add', '-A']);
      await source.git(['commit', '--quiet', '-m', message]);
      return resolveSha(source, 'HEAD');
    },
    sync: async () => {},
  };
}

async function makeSide(
  dir: string,
  source: Repo,
  pulls: PullRequest[],
): Promise<DrillSide> {
  const runDir = join(dir, 'run');
  await mkdir(runDir, { recursive: true });
  const origin = join(dir, 'origin.git');
  await initBare(origin);
  await source.git(['push', '--mirror', origin]);

  const mirror = join(dir, 'mirror.git');
  await initBare(mirror);
  const mirrorRepo = openDrillRepo(mirror);
  await mirrorRepo.git(['remote', 'add', 'origin', origin]);

  const worldFile = join(dir, 'world.json');
  await writeWorld(worldFile, initialWorld(pulls));
  return { dir, origin, mirror, worldFile, runDir };
}

export async function setupDrill(root: string): Promise<DrillSetup> {
  const seedDir = join(root, 'seed');
  await mkdir(seedDir, { recursive: true });
  const source = openDrillRepo(seedDir);
  await source.git(['init', '--quiet', '-b', 'main']);
  const { base, pulls } = await seedScenario(seedTarget(seedDir, source), 'full');
  const control = await makeSide(join(root, 'control'), source, pulls);
  const drill = await makeSide(join(root, 'drill'), source, pulls);
  return { root, source, control, drill, base, pulls };
}
