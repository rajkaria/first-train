import type { Config } from '../config.js';

export const WORKFLOW = 'first-train-checks.yml';

const CHECKOUT = 'actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1';
const SETUP_NODE = 'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0';
const UPLOAD_ARTIFACT = 'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2';

function quote(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

function block(lines: string[]): string[] {
  if (lines.length === 0) return ['        run: |'];
  return ['        run: |', ...lines.map((line) => (line.length > 0 ? `          ${line}` : ''))];
}

function checkJob(config: Config, check: Config['checks'][number]): string[] {
  const lines: string[] = [];
  lines.push(`  ${check.name}:`);
  lines.push(`    name: ${check.name}`);
  lines.push('    runs-on: ubuntu-latest');
  lines.push(`    timeout-minutes: ${config.checkMinutes}`);
  lines.push('    steps:');
  lines.push(`      - uses: ${CHECKOUT}`);
  lines.push('        with:');
  lines.push('          persist-credentials: false');
  lines.push(`      - uses: ${SETUP_NODE}`);
  lines.push('        with:');
  lines.push(`          node-version: ${quote(config.node)}`);
  lines.push('          package-manager-cache: false');
  lines.push('      - name: Setup');
  lines.push(...block(config.setup));
  lines.push('      - name: Check');
  lines.push(...block(check.run.split(/\r?\n/)));
  if (check.report !== undefined) {
    lines.push('      - name: Keep the report');
    lines.push('        if: always()');
    lines.push(`        uses: ${UPLOAD_ARTIFACT}`);
    lines.push('        with:');
    lines.push(`          name: report-${check.name}`);
    lines.push(`          path: ${quote(check.report)}`);
    lines.push('          if-no-files-found: ignore');
    lines.push('          retention-days: 14');
  }
  return lines;
}

export function workflowFile(config: Config): string {
  const lines: string[] = [];
  lines.push('# Written by first-train init. Change first-train.config.json and run init again.');
  lines.push('name: First Train checks');
  lines.push('on:');
  lines.push('  push:');
  lines.push("    branches: ['first-train/**']");
  lines.push('permissions:');
  lines.push('  contents: read');
  lines.push('jobs:');
  for (const check of config.checks) {
    lines.push(...checkJob(config, check));
  }
  return `${lines.join('\n')}\n`;
}
