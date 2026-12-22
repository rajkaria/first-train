import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, parseConfig } from '../src/config.js';

const minimal = {
  repo: 'acme/app',
  checks: [{ name: 'unit', run: 'npm test' }],
};

describe('parseConfig', () => {
  it('fills in defaults', () => {
    const config = parseConfig(minimal);
    expect(config).toEqual({
      repo: 'acme/app',
      queue: 'acme/app',
      base: 'main',
      syncBase: false,
      node: '24',
      setup: [],
      checks: [{ name: 'unit', run: 'npm test' }],
      checkMinutes: 20,
      maxCars: 12,
      limit: 100,
      maxRepairsPerRound: 4,
      rescanMinutes: 20,
      models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek-v4-pro' },
      budgetUsd: { night: 20, repair: 1 },
    });
  });

  it('reads every field', () => {
    const config = parseConfig({
      ...minimal,
      queue: 'acme/queue',
      base: 'develop',
      syncBase: true,
      node: '22',
      setup: ['npm ci', 'npm run build'],
      checks: [{ name: 'unit-test', run: 'npm test', report: 'reports/unit.json' }],
      checkMinutes: 15,
      maxCars: 4,
      limit: 50,
      until: '06:30',
      models: { crew: 'a', repair: 'b' },
      budgetUsd: { night: 5, repair: 0.5 },
      sonar: { projectKey: 'acme_app', host: 'https://sonar.example.com/' },
    });
    expect(config.queue).toBe('acme/queue');
    expect(config.syncBase).toBe(true);
    expect(config.checks[0]?.report).toBe('reports/unit.json');
    expect(config.until).toBe('06:30');
    expect(config.sonar).toEqual({ projectKey: 'acme_app', host: 'https://sonar.example.com' });
    expect(config.models).toEqual({ crew: 'a', repair: 'b' });
    expect(config.budgetUsd).toEqual({ night: 5, repair: 0.5 });
  });

  it('lists every problem at once', () => {
    let error: unknown;
    try {
      parseConfig({
        repo: 'not a repo',
        typo: true,
        checks: [
          { name: 'Bad Name', run: 'x' },
          { name: 'unit', run: 'x' },
          { name: 'unit', run: 'x' },
          { name: 'lint', run: '' },
        ],
        until: '25:99',
      });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const problems = (error as ConfigError).problems;
    expect(problems.length).toBeGreaterThanOrEqual(5);
    expect(problems.join(' ')).toContain('typo');
    expect(problems.join(' ')).toContain('checks[0].name');
    expect(problems.join(' ')).toContain('more than one check named "unit"');
    expect(problems.join(' ')).toContain('until');
  });

  it('requires at least one check', () => {
    expect(() => parseConfig({ repo: 'acme/app', checks: [] })).toThrow(ConfigError);
  });

  it('rejects report paths with .. or an absolute path', () => {
    expect(() =>
      parseConfig({ ...minimal, checks: [{ name: 'unit', run: 'x', report: '../out.json' }] }),
    ).toThrow(/\.\./);
    expect(() =>
      parseConfig({ ...minimal, checks: [{ name: 'unit', run: 'x', report: '/tmp/out.json' }] }),
    ).toThrow(/relative/);
  });

  it('only allows syncBase when queue differs from repo', () => {
    expect(() => parseConfig({ ...minimal, syncBase: true })).toThrow(/syncBase/);
    expect(parseConfig({ ...minimal, queue: 'acme/other', syncBase: true }).syncBase).toBe(true);
  });

  it('requires sonar.projectKey when sonar is set', () => {
    expect(() => parseConfig({ ...minimal, sonar: {} })).toThrow(/projectKey/);
  });
});

describe('loadConfig', () => {
  it('loads a config file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'first-train-config-'));
    try {
      const file = join(dir, 'first-train.config.json');
      await writeFile(file, JSON.stringify(minimal));
      expect((await loadConfig(file)).repo).toBe('acme/app');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('gives a plain error for a missing file', async () => {
    await expect(loadConfig('/definitely/not/here/first-train.config.json')).rejects.toThrow(/Cannot read/);
  });

  it('gives a plain error for bad JSON', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'first-train-config-'));
    try {
      const file = join(dir, 'first-train.config.json');
      await writeFile(file, '{ nope');
      await expect(loadConfig(file)).rejects.toThrow(/not valid JSON/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
