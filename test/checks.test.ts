import { deflateRawSync, crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { createFakeGitHub } from '../src/github/fake.js';
import type { WorkflowJob } from '../src/github/client.js';
import { readChecks, waitForChecks, type CheckDeps } from '../src/train/checks.js';
import { readZip } from '../src/util/zip.js';

interface ZipEntry {
  name: string;
  data: Uint8Array | string;
  deflate?: boolean;
}

function makeZip(entries: ZipEntry[], options: { badOffset?: boolean } = {}): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = typeof entry.data === 'string' ? Buffer.from(entry.data, 'utf8') : Buffer.from(entry.data);
    const compressed = entry.deflate ? deflateRawSync(raw) : raw;
    const method = entry.deflate ? 8 : 0;
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    chunks.push(local, name, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(name.length, 28);
    centralHeader.writeUInt32LE(options.badOffset ? 999_999 : offset, 42);
    central.push(centralHeader, name);
    offset += 30 + name.length + compressed.length;
  }
  const centralBytes = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBytes.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...chunks, centralBytes, end]));
}

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    repo: 'acme/app',
    queue: 'acme/app',
    base: 'main',
    syncBase: false,
    node: '24',
    setup: [],
    checks: [{ name: 'unit', run: 'npm test', report: 'report.json' }],
    checkMinutes: 20,
    maxCars: 12,
    limit: 100,
    models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek-v4-pro' },
    budgetUsd: { night: 20, repair: 1 },
    ...overrides,
  };
}

function job(name: string, conclusion: string | null, status = 'completed'): WorkflowJob {
  return { id: 1, name, status, conclusion, url: `https://github.com/acme/app/actions/jobs/${name}` };
}

function reportZip(data: unknown): Uint8Array {
  return makeZip([{ name: 'report.json', data: JSON.stringify(data), deflate: true }]);
}

const ROOT = '/home/runner/work/app/app/';

describe('readZip', () => {
  it('reads stored and deflated files', () => {
    const zip = makeZip([
      { name: 'a.txt', data: 'hello' },
      { name: 'dir/b.txt', data: 'world '.repeat(50), deflate: true },
    ]);
    const files = readZip(zip, { maxFiles: 10, maxBytes: 10_000 });
    expect(new TextDecoder().decode(files.get('a.txt'))).toBe('hello');
    expect(new TextDecoder().decode(files.get('dir/b.txt'))).toBe('world '.repeat(50));
  });

  it('rejects a zip bomb', () => {
    const zip = makeZip([{ name: 'big.txt', data: Buffer.alloc(200 * 1024), deflate: true }]);
    expect(zip.byteLength).toBeLessThan(1000);
    expect(() => readZip(zip, { maxFiles: 10, maxBytes: 1000 })).toThrow(/zip/i);
  });

  it('rejects a bad local header offset', () => {
    const zip = makeZip([{ name: 'a.txt', data: 'hello' }], { badOffset: true });
    expect(() => readZip(zip, { maxFiles: 10, maxBytes: 10_000 })).toThrow(/zip/i);
  });

  it('rejects too many files', () => {
    const zip = makeZip([
      { name: 'a.txt', data: 'a' },
      { name: 'b.txt', data: 'b' },
    ]);
    expect(() => readZip(zip, { maxFiles: 1, maxBytes: 100 })).toThrow(/files/i);
  });
});

describe('readChecks', () => {
  it('returns unfinished for every check when there is no run', async () => {
    const fake = createFakeGitHub();
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config: makeConfig() };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.finished).toBe(false);
    expect(checks.runUrl).toBeNull();
    expect(checks.results).toEqual([{ name: 'unit', state: 'unfinished', failures: null, url: '' }]);
  });

  it('reports passed checks from the newest run for the exact sha', async () => {
    const fake = createFakeGitHub();
    const old = fake.state.addRun('sha1', { createdAt: '2026-01-01T00:00:00Z' });
    fake.state.finishRun(old.id, { conclusion: 'success', jobs: [job('unit', 'success')] });
    const latest = fake.state.addRun('sha1', { createdAt: '2026-01-02T00:00:00Z' });
    fake.state.finishRun(latest.id, { conclusion: 'success', jobs: [job('unit', 'success')] });
    fake.state.addRun('other', { createdAt: '2026-01-03T00:00:00Z' });
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config: makeConfig() };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.finished).toBe(true);
    expect(checks.runUrl).toBe(latest.url);
    expect(checks.results[0]).toMatchObject({ name: 'unit', state: 'passed', failures: null });
  });

  it('treats cancelled, skipped, timed out and missing jobs as unfinished', async () => {
    const fake = createFakeGitHub();
    const config = makeConfig({
      checks: [
        { name: 'a', run: 'x' },
        { name: 'b', run: 'x' },
        { name: 'c', run: 'x' },
        { name: 'd', run: 'x' },
      ],
    });
    fake.state.addRun('sha1');
    const run = fake.state.addRun('sha1');
    fake.state.finishRun(run.id, {
      conclusion: 'failure',
      jobs: [job('a', 'cancelled'), job('b', 'skipped'), job('c', 'timed_out'), job('d', 'success')].slice(0, 3),
    });
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.finished).toBe(false);
    expect(checks.results.map((r) => r.state)).toEqual(['unfinished', 'unfinished', 'unfinished', 'unfinished']);
  });

  it('lists failing tests from a report relative to the checkout', async () => {
    const fake = createFakeGitHub();
    const config = makeConfig();
    const run = fake.state.addRun('sha1');
    const report = {
      testResults: [
        {
          name: `${ROOT}test/a.test.ts`,
          status: 'failed',
          assertionResults: [
            { fullName: 'math adds numbers', status: 'failed' },
            { fullName: 'math works', status: 'passed' },
          ],
        },
        { name: `${ROOT}test/b.test.ts`, status: 'failed', assertionResults: [] },
        { name: `${ROOT}test/c.test.ts`, status: 'passed', assertionResults: [{ fullName: 'fine', status: 'passed' }] },
      ],
    };
    fake.state.finishRun(run.id, {
      conclusion: 'failure',
      jobs: [job('unit', 'failure')],
      artifacts: [{ name: 'report-unit', data: reportZip(report) }],
    });
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.results[0]).toMatchObject({
      name: 'unit',
      state: 'failed',
      failures: ['test/a.test.ts > math adds numbers', 'test/b.test.ts > (did not run)'],
    });
  });

  it('lists failing tests from a JUnit XML report', async () => {
    const fake = createFakeGitHub();
    const config = makeConfig({ checks: [{ name: 'unit', run: 'npm test', report: 'junit.xml' }] });
    const run = fake.state.addRun('sha1');
    const xml = `<testsuite name="unit"><testcase classname="test/a.test.ts" name="adds numbers" file="${ROOT}test/a.test.ts"><failure /></testcase></testsuite>`;
    fake.state.finishRun(run.id, {
      conclusion: 'failure',
      jobs: [job('unit', 'failure')],
      artifacts: [{ name: 'report-unit', data: makeZip([{ name: 'junit.xml', data: xml }]) }],
    });
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.results[0]).toMatchObject({
      name: 'unit',
      state: 'failed',
      failures: ['test/a.test.ts > adds numbers'],
    });
  });

  it('reports failures null when the report is missing or hostile', async () => {
    const fake = createFakeGitHub();
    const config = makeConfig();
    const run = fake.state.addRun('sha1');
    fake.state.finishRun(run.id, {
      conclusion: 'failure',
      jobs: [job('unit', 'failure')],
      artifacts: [{ name: 'report-unit', data: makeZip([{ name: 'report.json', data: '{"testResults": 5}' }]) }],
    });
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.results[0]).toMatchObject({ name: 'unit', state: 'failed', failures: null });
  });

  it('reports failures null for a zip bomb report', async () => {
    const fake = createFakeGitHub();
    const config = makeConfig();
    const run = fake.state.addRun('sha1');
    const bomb = makeZip([{ name: 'report.json', data: Buffer.alloc(80 * 1024 * 1024), deflate: true }]);
    fake.state.finishRun(run.id, {
      conclusion: 'failure',
      jobs: [job('unit', 'failure')],
      artifacts: [{ name: 'report-unit', data: bomb }],
    });
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.results[0]).toMatchObject({ name: 'unit', state: 'failed', failures: null });
  });

  it('reports failures null when no report artifact was uploaded', async () => {
    const fake = createFakeGitHub();
    const config = makeConfig();
    const run = fake.state.addRun('sha1');
    fake.state.finishRun(run.id, { conclusion: 'failure', jobs: [job('unit', 'failure')] });
    const deps: CheckDeps = { github: fake.github, repo: 'acme/app', config };
    const checks = await readChecks(deps, 'sha1');
    expect(checks.results[0]).toMatchObject({ name: 'unit', state: 'failed', failures: null });
  });
});

describe('waitForChecks', () => {
  it('polls until the run finishes', async () => {
    const fake = createFakeGitHub();
    let time = 0;
    let polls = 0;
    const deps: CheckDeps = {
      github: fake.github,
      repo: 'acme/app',
      config: makeConfig(),
      now: () => time,
      sleep: async (ms) => {
        time += ms;
        polls += 1;
        if (polls === 1) {
          const run = fake.state.addRun('sha1');
          fake.state.finishRun(run.id, { conclusion: 'success', jobs: [job('unit', 'success')] });
        }
      },
    };
    const checks = await waitForChecks(deps, 'sha1', { timeoutMs: 60_000, pollMs: 1000 });
    expect(checks.finished).toBe(true);
    expect(checks.results[0]?.state).toBe('passed');
  });

  it('returns what it knows at the timeout', async () => {
    const fake = createFakeGitHub();
    let time = 0;
    const deps: CheckDeps = {
      github: fake.github,
      repo: 'acme/app',
      config: makeConfig(),
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
    };
    const checks = await waitForChecks(deps, 'sha1', { timeoutMs: 2500, pollMs: 1000 });
    expect(checks.finished).toBe(false);
    expect(time).toBeLessThanOrEqual(2500);
    expect(checks.results[0]?.state).toBe('unfinished');
  });
});
