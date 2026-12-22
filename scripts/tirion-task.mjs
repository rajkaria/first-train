// Runs one Tirion task headless and keeps the evidence.
//   node --env-file=$HOME/.config/first-train/env scripts/tirion-task.mjs <task> [folder]
// Reads evidence/tirion/prompts/<task>.md, writes evidence/tirion/<task>.result.json and the session export.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const [task, folder = '.'] = process.argv.slice(2);
const root = resolve(import.meta.dirname, '..');
const evidence = join(root, 'evidence/tirion');
mkdirSync(evidence, { recursive: true });
const exportFile = join(evidence, `${task}.session.jsonl`);
const pass = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'USER', 'SHELL', 'DEEPSEEK_API_KEY'];
const env = Object.fromEntries(pass.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
Object.assign(env, {
  TIRION_BUILD_PROVIDER_PROFILE: 'deepseek',
  TIRION_BUILD_BASE_MODEL: process.env.FT_MODEL ?? 'deepseek-v4-pro',
  TIRION_SESSION_EXPORT_FILE: exportFile,
  TIRION_SESSION_COST_CAP_USD: process.env.FT_CAP ?? '2',
});
// Settings of our own, so a run never depends on what is configured on this machine.
const home = join(homedir(), '.config/first-train/tirion-home');
mkdirSync(join(home, 'config'), { recursive: true });
writeFileSync(join(home, 'config/user-settings.toml'), `[provider_profiles.deepseek]
[provider_profiles.deepseek.authentication.primary]
source = "environment"
name = "DEEPSEEK_API_KEY"
`, { mode: 0o600 });
env.TIRION_HOME = home;
const tirion = process.env.TIRION_BIN ?? join(homedir(), '.local/bin/tirion');
if (!existsSync(tirion)) {
  console.error(`Tirion was not found at ${tirion}. Set TIRION_BIN to the full path of the tirion program.`);
  process.exit(1);
}
const started = Date.now();
const run = spawnSync(tirion, [
  '--prompt', '@' + join(evidence, 'prompts', `${task}.md`),
  '--format', 'result-json', '--timeout', process.env.FT_TIMEOUT ?? '1500',
  '--reasoning-effort', process.env.FT_EFFORT ?? 'low', '--no-memory-auto-save', '--access', 'workspace', '--in-process', '-C', resolve(folder),
], { env, encoding: 'utf8', maxBuffer: 1 << 28 });
let result;
try { result = JSON.parse(run.stdout); } catch { result = { unparsed: run.stdout?.slice(-2000) }; }
// Evidence is public. Take out the home folder, and refuse to keep a file that holds a key.
const secrets = Object.entries(process.env).filter(([k, v]) => /KEY|TOKEN|SECRET/.test(k) && v && v.length > 12).map(([, v]) => v);
const clean = (text) => {
  if (secrets.some((s) => text.includes(s))) throw new Error(`a key appears in the evidence for ${task}, nothing was saved`);
  return text.replaceAll(homedir(), '~').replaceAll(userInfo().username, 'user');
};
const usage = result.usage?.session ?? {};
const summary = {
  task, model: env.TIRION_BUILD_BASE_MODEL, exit: run.status, startedAt: new Date(started).toISOString(),
  seconds: Math.round((Date.now() - started) / 1000), usd: (usage.estimated_usd_micros ?? 0) / 1e6,
  inputTokens: usage.input_tokens, outputTokens: usage.output_tokens, tools: result.tools, error: result.error,
};
writeFileSync(join(evidence, `${task}.result.json`), JSON.stringify(summary, null, 2) + '\n');
if (existsSync(exportFile)) {
  const text = clean(readFileSync(exportFile, 'utf8'));
  writeFileSync(`${exportFile}.gz`, gzipSync(text));
}
for (const extra of [exportFile, `${exportFile}.atif`]) rmSync(extra, { recursive: true, force: true });
console.log(JSON.stringify(summary));
const answer = Object.entries(result).find(([k, v]) => typeof v === 'string' && /message|answer|text|output/.test(k));
console.log(String(answer?.[1] ?? '').slice(0, 1800));
if (run.status !== 0) console.log(run.stderr.slice(-2000));
process.exitCode = run.status ?? 1;
