import type { OpenPull } from '../github/client.js';
import type { GitHub } from '../github/client.js';
import { resolveSha, type Repo } from '../git/repo.js';
import { effect } from '../ledger/effects.js';
import type { Ledger } from '../ledger/ledger.js';
import { quietForGitHub, repoFromAddress } from '../util/text.js';

export interface PublishDeps {
  ledger: Ledger;
  github: GitHub;
  git: Repo;
  repo: string;
  token: string;
  pushUrl?: string;
}

const BRANCH_PATTERN = /^first-train\/[a-z0-9-]+$/;
const NETWORK_PATTERN =
  /could not resolve host|unable to access|failed to connect|connection refused|connection reset|connection timed out|operation timed out|timed out|network is unreachable|remote end hung up|early eof|ssl|tls|temporary failure in name resolution/i;

function guardBranch(branch: string): void {
  if (!BRANCH_PATTERN.test(branch)) {
    throw new Error(
      `refusing branch "${branch}": a first-train branch must look like first-train/<lowercase letters, digits and dashes>`,
    );
  }
}

function guardPushUrl(deps: PublishDeps): string {
  const url = deps.pushUrl ?? `https://github.com/${deps.repo}.git`;
  const other = repoFromAddress(url);
  if (other !== null && other.toLowerCase() !== deps.repo.toLowerCase()) {
    throw new Error(`First Train may only write to ${deps.repo}, not ${other}.`);
  }
  return url;
}

function basicAuth(token: string): string {
  return Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
}

function hideSecrets(text: string, token: string): string {
  let out = text;
  if (token !== '') {
    out = out.split(token).join('[hidden]');
    const basic = basicAuth(token);
    if (basic !== '') out = out.split(basic).join('[hidden]');
  }
  return out;
}

function pushError(err: unknown, token: string, branch: string): Error {
  const raw = err instanceof Error ? err.message : String(err);
  const message = hideSecrets(raw, token);
  const wrapped = new Error(`push to ${branch} failed: ${message}. Check the repository access and run again.`) as Error & {
    retryable?: boolean;
  };
  if (NETWORK_PATTERN.test(message)) wrapped.retryable = true;
  return wrapped;
}

function gitAuthEnv(token: string): Record<string, string> {
  return {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
    GIT_CONFIG_VALUE_0: `Authorization: Basic ${basicAuth(token)}`,
    GIT_CONFIG_KEY_1: 'credential.helper',
    GIT_CONFIG_VALUE_1: '',
  };
}

export async function fetchBranch(deps: PublishDeps, branch: string): Promise<void> {
  guardBranch(branch);
  const spec = `refs/heads/${branch}`;
  try {
    await deps.git.git(['fetch', '--no-tags', '--force', 'origin', spec]);
  } catch {
    await deps.git.git(['fetch', '--no-tags', '--force', guardPushUrl(deps), spec], {
      env: gitAuthEnv(deps.token),
    });
  }
}

async function workflowTreeId(repo: Repo, commit: string): Promise<string> {
  const result = await repo.git(['rev-parse', '--verify', `${commit}:.github`], { okCodes: [0, 128] });
  return result.code === 0 ? result.stdout.trim() : 'missing';
}

async function assertWorkflowsUnchanged(deps: PublishDeps, input: { branch: string; sha: string; baseSha: string }): Promise<void> {
  let headTree: string;
  let baseTree: string;
  try {
    const head = await resolveSha(deps.git, input.sha);
    const base = await resolveSha(deps.git, input.baseSha);
    headTree = await workflowTreeId(deps.git, head);
    baseTree = await workflowTreeId(deps.git, base);
  } catch (err) {
    throw pushError(err, deps.token, input.branch);
  }
  if (headTree !== baseTree) {
    throw new Error(
      `refusing to push ${input.branch}: ${input.sha} changes .github/ from the base commit ${input.baseSha}. A person must merge workflow changes. Nothing was pushed.`,
    );
  }
}

export async function publishBranch(
  deps: PublishDeps,
  input: { branch: string; sha: string; baseSha: string; replace?: string },
): Promise<{ branch: string; sha: string }> {
  guardBranch(input.branch);
  const url = guardPushUrl(deps);
  const result = { branch: input.branch, sha: input.sha };

  return effect(deps.ledger, {
    key: `${deps.repo}:push:${input.branch}:${input.sha}`,
    what: `push ${input.sha} to ${input.branch}`,
    facts: { repo: deps.repo, branch: input.branch, sha: input.sha, baseSha: input.baseSha },
    find: async () => {
      const existing = await deps.github.branchSha(deps.repo, input.branch);
      if (existing === null) return null;
      if (existing === input.sha) return result;
      if (input.replace !== undefined && existing === input.replace) return null;
      if (existing !== input.sha) {
        throw new Error(
          `branch ${input.branch} already exists at ${existing}, not ${input.sha}. Branch names come from content, so this is unexpected. Use a new branch name.`,
        );
      }
      return result;
    },
    act: async () => {
      await assertWorkflowsUnchanged(deps, input);
      try {
        await deps.git.git(['push', url, `${input.sha}:refs/heads/${input.branch}`], {
          env: gitAuthEnv(deps.token),
        });
      } catch (err) {
        throw pushError(err, deps.token, input.branch);
      }
      return result;
    },
  });
}

export async function publishPull(
  deps: PublishDeps,
  input: { branch: string; base: string; title: string; body: string },
): Promise<OpenPull> {
  guardBranch(input.branch);
  const title = quietForGitHub(input.title);
  const body = quietForGitHub(input.body);

  return effect(deps.ledger, {
    key: `${deps.repo}:pull:${input.branch}`,
    what: `open a pull request from ${input.branch} into ${input.base}`,
    facts: { repo: deps.repo, branch: input.branch, base: input.base },
    find: () => deps.github.findPull(deps.repo, input.branch, input.base),
    act: () =>
      deps.github.createPull(deps.repo, {
        head: input.branch,
        base: input.base,
        title,
        body,
      }),
  });
}

export async function updatePublished(
  deps: PublishDeps,
  input: { number: number; branch: string; base: string; title: string },
): Promise<void> {
  guardBranch(input.branch);
  const title = quietForGitHub(input.title);

  await effect(deps.ledger, {
    key: `${deps.repo}:pull-title:${input.branch}:${title}`,
    what: `set the title of pull request ${input.number} for ${input.branch}`,
    facts: { repo: deps.repo, branch: input.branch, number: input.number, title },
    find: async () => {
      const pull = await deps.github.findPull(deps.repo, input.branch, input.base);
      if (pull === null) return null;
      if (pull.number !== input.number) {
        throw new Error(
          `branch ${input.branch} has open pull request ${pull.number}, not ${input.number}. Check the branch before updating.`,
        );
      }
      return pull.title === title ? { number: input.number } : null;
    },
    act: async () => {
      await deps.github.updatePull(deps.repo, input.number, { title });
      return { number: input.number };
    },
  });
}

export async function closePublished(
  deps: PublishDeps,
  input: { number: number; branch: string; why: string; base: string },
): Promise<void> {
  guardBranch(input.branch);
  const why = hideSecrets(input.why, deps.token);

  await effect(deps.ledger, {
    key: `${deps.repo}:close:${input.branch}`,
    what: `close pull request ${input.number} for ${input.branch}`,
    facts: { repo: deps.repo, branch: input.branch, number: input.number, why },
    find: async () => {
      const pull = await deps.github.findPull(deps.repo, input.branch, input.base);
      if (pull === null) return { number: input.number };
      if (pull.number !== input.number) {
        throw new Error(
          `branch ${input.branch} has open pull request ${pull.number}, not ${input.number}. Check the branch before closing.`,
        );
      }
      return null;
    },
    act: async () => {
      await deps.github.closePull(deps.repo, input.number);
      return { number: input.number };
    },
  });
}
