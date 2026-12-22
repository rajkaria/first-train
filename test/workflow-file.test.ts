import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.js';
import { WORKFLOW, workflowFile } from '../src/train/workflow-file.js';

function makeConfig(overrides: Partial<Config> = {}): Config {
  return {
    repo: 'acme/app',
    queue: 'acme/app',
    base: 'main',
    syncBase: false,
    node: '24',
    setup: ['npm ci'],
    checks: [{ name: 'unit', run: 'npm test', report: 'reports/unit.json' }],
    checkMinutes: 15,
    maxCars: 12,
    limit: 100,
    models: { crew: 'deepseek:deepseek-flash', repair: 'deepseek-v4-pro' },
    budgetUsd: { night: 20, repair: 1 },
    ...overrides,
  };
}

describe('workflowFile', () => {
  it('has the expected name and trigger without secrets or concurrency', () => {
    expect(WORKFLOW).toBe('first-train-checks.yml');
    const yaml = workflowFile(makeConfig());
    expect(yaml).toContain('name: First Train checks');
    expect(yaml).toContain("branches: ['first-train/**']");
    expect(yaml).toContain('permissions:\n  contents: read');
    expect(yaml).not.toContain('secrets');
    expect(yaml).not.toContain('concurrency');
    expect(yaml).not.toContain('write');
  });

  it('writes one job per check with pinned actions', () => {
    const config = makeConfig({
      checks: [
        { name: 'unit', run: 'npm test', report: 'reports/unit.json' },
        { name: 'lint', run: 'npm run lint' },
      ],
    });
    const yaml = workflowFile(config);
    expect(yaml).toContain('  unit:\n    name: unit');
    expect(yaml).toContain('  lint:\n    name: lint');
    expect(yaml).toContain('timeout-minutes: 15');
    expect(yaml).toContain('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1');
    expect(yaml).toContain('persist-credentials: false');
    expect(yaml).toContain('actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0');
    expect(yaml).toContain("node-version: '24'");
    expect(yaml).toContain('package-manager-cache: false');
    expect(yaml).toContain('name: report-unit');
    expect(yaml).toContain("path: 'reports/unit.json'");
    expect(yaml).toContain('if-no-files-found: ignore');
    expect(yaml).toContain('retention-days: 14');
    expect(yaml).not.toContain('report-lint');
  });

  it('keeps a command with quotes and a colon inside its block', () => {
    const command = `node -e "console.log('hi: there')" && echo "a: b"`;
    const yaml = workflowFile(
      makeConfig({
        setup: ['npm ci --no-audit'],
        checks: [{ name: 'quotes', run: command }],
      }),
    );
    const lines = yaml.split('\n');
    const checkIndex = lines.findIndex((line) => line === '      - name: Check');
    expect(checkIndex).toBeGreaterThan(0);
    expect(lines[checkIndex + 1]).toBe('        run: |');
    expect(lines[checkIndex + 2]).toBe(`          ${command}`);
    const setupIndex = lines.findIndex((line) => line === '      - name: Setup');
    expect(lines[setupIndex + 2]).toBe('          npm ci --no-audit');
  });

  it('keeps multi-line commands indented', () => {
    const yaml = workflowFile(
      makeConfig({
        setup: [],
        checks: [{ name: 'multi', run: 'echo one\necho two' }],
      }),
    );
    expect(yaml).toContain('          echo one\n          echo two');
  });
});
