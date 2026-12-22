import type { Config } from '../config.js';
import type { Repo } from '../git/repo.js';
import type { PullRequest } from '../types.js';
import { pull } from './pull.js';

export const REPO = 'acme/app';
export const DRILL_NOW = '2026-01-01T22:00:00Z';

export interface SeedTarget {
  repo: Repo;
  write(path: string, content: string): Promise<void>;
  commitAll(message: string): Promise<string>;
  sync(): Promise<void>;
}

interface PullSpec {
  number: number;
  name: string;
  files: Record<string, string>;
  title: string;
}

export function configOf(overrides: Partial<Config> = {}): Config {
  return {
    repo: REPO,
    queue: REPO,
    base: 'main',
    syncBase: false,
    node: '24',
    setup: [],
    checks: [{ name: 'unit', run: 'npm test' }],
    checkMinutes: 1,
    maxCars: 12,
    limit: 100,
    maxRepairsPerRound: 4,
    rescanMinutes: 20,
    models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek:v4' },
    budgetUsd: { night: 20, repair: 1 },
    ...overrides,
  };
}

function baseFiles(scenario: 'full' | 'code'): Record<string, string> {
  const files: Record<string, string> = {
    'src/clash.ts': 'export function value() {\n  return 1;\n}\n',
  };
  if (scenario === 'full') {
    files['src/a.ts'] = 'export const a = 1;\n';
    files['src/b.ts'] = 'export const b = 1;\n';
    files['CHANGELOG.md'] = '# Changelog\n- base\n';
  }
  return files;
}

function pullSpecs(scenario: 'full' | 'code'): PullSpec[] {
  if (scenario === 'code') {
    return [
      { number: 1, name: 'one', files: { 'src/clash.ts': 'export function value() {\n  return 2;\n}\n' }, title: 'Value 2' },
      { number: 2, name: 'two', files: { 'src/clash.ts': 'export function value() {\n  return 3;\n}\n' }, title: 'Value 3' },
    ];
  }
  return [
    { number: 1, name: 'one', files: { 'src/a.ts': 'export const a = 2;\n' }, title: 'Change A' },
    { number: 2, name: 'two', files: { 'src/b.ts': 'export const b = 2;\n' }, title: 'Change B' },
    { number: 3, name: 'three', files: { 'CHANGELOG.md': '# Changelog\n- base\n- Added A\n' }, title: 'Changelog A' },
    { number: 4, name: 'four', files: { 'CHANGELOG.md': '# Changelog\n- base\n- Added B\n' }, title: 'Changelog B' },
    { number: 5, name: 'five', files: { 'src/clash.ts': 'export function value() {\n  return 2;\n}\n' }, title: 'Value 2' },
    { number: 6, name: 'six', files: { 'src/clash.ts': 'export function value() {\n  return 3;\n}\n' }, title: 'Value 3' },
  ];
}

async function commitPull(
  target: SeedTarget,
  base: string,
  spec: PullSpec,
): Promise<string> {
  await target.repo.git(['checkout', '--quiet', 'main']);
  await target.sync();
  await target.repo.git(['checkout', '--quiet', '-b', spec.name, base]);
  await target.sync();
  for (const [path, content] of Object.entries(spec.files)) {
    await target.write(path, content);
  }
  const sha = await target.commitAll(spec.name);
  await target.repo.git(['update-ref', `refs/pull/${spec.number}/head`, sha]);
  return sha;
}

export async function seedScenario(
  target: SeedTarget,
  scenario: 'full' | 'code' = 'full',
): Promise<{ base: string; pulls: PullRequest[] }> {
  for (const [path, content] of Object.entries(baseFiles(scenario))) {
    await target.write(path, content);
  }
  const base = await target.commitAll('base');
  const pulls: PullRequest[] = [];
  for (const spec of pullSpecs(scenario)) {
    const sha = await commitPull(target, base, spec);
    pulls.push(
      pull(spec.number, {
        title: spec.title,
        headSha: sha,
        createdAt: `2024-01-0${spec.number}T00:00:00Z`,
      }),
    );
  }
  return { base, pulls };
}
