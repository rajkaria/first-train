import { trimTrailingSlashes } from '../util/text.js';
import { GitHubError } from './client.js';

export interface CreateGitHubOptions {
  token: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  apiUrl?: string;
}

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const MAX_RETRIES = 5;
const BACKOFF_MS = [1000, 2000, 4000, 8000] as const;
const MAX_WAIT_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 60 * 1000;

export interface Transport {
  readonly apiUrl: string;
  assertRepo(repo: string): void;
  splitRepo(repo: string): [string, string];
  withoutToken(text: string): string;
  request(method: string, url: string, opts?: { body?: unknown; canRetry?: boolean }): Promise<Response>;
  getJson(url: string): Promise<unknown>;
  ensureOk(response: Response, method: string, url: string): Promise<void>;
  graphql(query: string, variables: Record<string, unknown>): Promise<Record<string, any>>;
  allPaged(url: string): Promise<unknown[]>;
  nextPageUrl(response: Response): string | null;
}

export function createTransport(options: CreateGitHubOptions): Transport {
  const token = options.token;
  const fetchFn = options.fetch ?? fetch;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const apiUrl = trimTrailingSlashes(options.apiUrl ?? 'https://api.github.com');
  const apiHost = new URL(apiUrl).host;

  function assertRepo(repo: string): void {
    if (!REPO_PATTERN.test(repo)) {
      throw new GitHubError(`bad repository name "${repo}", expected "owner/repo"`, 0, false);
    }
  }

  function splitRepo(repo: string): [string, string] {
    const at = repo.indexOf('/');
    return [repo.slice(0, at), repo.slice(at + 1)];
  }

  function withoutToken(text: string): string {
    return text.split(token).join('');
  }

  async function fetchWithRedirects(url: string, init: RequestInit): Promise<Response> {
    let current = url;
    for (let hop = 0; hop < 10; hop += 1) {
      const headers = new Headers(init.headers);
      if (new URL(current).host === apiHost) {
        headers.set('Authorization', `Bearer ${token}`);
        headers.set('X-GitHub-Api-Version', '2022-11-28');
      }
      const response = await fetchFn(current, { ...init, headers, redirect: 'manual' });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return response;
        current = new URL(location, current).toString();
        continue;
      }
      return response;
    }
    throw new GitHubError('too many redirects', 0, false);
  }

  function backoffMs(attempt: number): number {
    return BACKOFF_MS[attempt] ?? 8000;
  }

  function retryAfterMs(response: Response, attempt: number): number {
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds)) return Math.min(seconds * 1000, MAX_WAIT_MS);
      const when = Date.parse(retryAfter);
      if (Number.isFinite(when)) return Math.max(0, Math.min(when - Date.now(), MAX_WAIT_MS));
    }
    const reset = response.headers.get('x-ratelimit-reset');
    if (reset) {
      const epoch = Number(reset);
      if (Number.isFinite(epoch)) {
        const until = epoch * 1000 - Date.now();
        if (until > 0) return Math.min(until, MAX_WAIT_MS);
      }
    }
    return backoffMs(attempt);
  }

  function retryableFor(response: Response): boolean {
    if (response.status === 500 || response.status === 502 || response.status === 503 || response.status === 504) return true;
    if (response.status === 429) return true;
    if (response.status === 403) {
      if (response.headers.get('x-ratelimit-remaining') === '0') return true;
      if (response.headers.get('retry-after')) return true;
    }
    return false;
  }

  async function request(method: string, url: string, opts: { body?: unknown; canRetry?: boolean } = {}): Promise<Response> {
    const canRetry = opts.canRetry ?? false;
    const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
    const init: RequestInit = { method, headers, redirect: 'manual' };
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    let response: Response;
    for (let attempt = 0; ; attempt += 1) {
      try {
        response = await fetchWithRedirects(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      } catch (error) {
        if (!canRetry || attempt >= MAX_RETRIES) {
          const message = error instanceof Error && error.message ? error.message : 'network request failed';
          throw new GitHubError(withoutToken(message), 0, true);
        }
        await sleep(backoffMs(attempt));
        continue;
      }
      if (canRetry && retryableFor(response) && attempt < MAX_RETRIES) {
        await sleep(retryAfterMs(response, attempt));
        continue;
      }
      return response;
    }
  }

  async function safeErrorMessage(response: Response, status: number): Promise<string> {
    let text: string;
    try {
      text = await response.text();
    } catch {
      return `GitHub answered ${status}`;
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        const message = (parsed as { message?: unknown }).message;
        if (typeof message === 'string' && message.length > 0) return withoutToken(message.slice(0, 500));
      }
    } catch {
      if (text.trim().length > 0) return withoutToken(text.slice(0, 500));
    }
    return `GitHub answered ${status}`;
  }

  async function ensureOk(response: Response, method: string, url: string): Promise<void> {
    if (response.ok) return;
    const status = response.status;
    let path = url;
    try {
      path = new URL(url).pathname;
    } catch {
      path = url;
    }
    let message: string;
    if (status === 401) {
      message = 'GitHub rejected the token. Set FIRST_TRAIN_GITHUB_TOKEN to a token with the right permissions, or run gh auth login.';
    } else if (status === 403) {
      const detail = await safeErrorMessage(response, status);
      message = `GitHub forbade ${withoutToken(method)} ${withoutToken(path)}: ${detail}. Check the token permissions, or run gh auth login.`;
    } else {
      message = await safeErrorMessage(response, status);
    }
    throw new GitHubError(message, status, retryableFor(response));
  }

  async function getJson(url: string): Promise<unknown> {
    const response = await request('GET', url, { canRetry: true });
    await ensureOk(response, 'GET', url);
    return response.json();
  }

  function nextPageUrl(response: Response): string | null {
    const link = response.headers.get('link');
    if (!link) return null;
    for (const part of link.split(',')) {
      if (!part.includes('rel="next"')) continue;
      const open = part.indexOf('<');
      const close = open === -1 ? -1 : part.indexOf('>', open + 1);
      if (open !== -1 && close > open + 1) return part.slice(open + 1, close);
    }
    return null;
  }

  function extractList(data: unknown): unknown[] {
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      for (const key of ['check_runs', 'jobs', 'artifacts', 'items']) {
        const value = obj[key];
        if (Array.isArray(value)) return value;
      }
    }
    return [];
  }

  async function allPaged(url: string): Promise<unknown[]> {
    const items: unknown[] = [];
    let next: string | null = url;
    while (next) {
      const response = await request('GET', next, { canRetry: true });
      await ensureOk(response, 'GET', next);
      const data = (await response.json()) as unknown;
      const list = extractList(data);
      items.push(...list);
      next = nextPageUrl(response);
    }
    return items;
  }

  async function graphql(query: string, variables: Record<string, unknown>): Promise<Record<string, any>> {
    for (let attempt = 0; ; attempt += 1) {
      const response = await request('POST', `${apiUrl}/graphql`, { body: { query, variables }, canRetry: true });
      await ensureOk(response, 'POST', `${apiUrl}/graphql`);
      const data = (await response.json()) as { data?: Record<string, any>; errors?: unknown[] };
      if (data.errors && data.errors.length > 0) {
        const first = data.errors[0];
        const error = first && typeof first === 'object' ? (first as { message?: unknown; type?: unknown }) : {};
        if (error.type === 'RATE_LIMITED' && attempt < MAX_RETRIES) {
          await sleep(retryAfterMs(response, attempt));
          continue;
        }
        const text = typeof error.message === 'string' ? error.message : 'GraphQL answered with an error';
        throw new GitHubError(withoutToken(text), 200, false);
      }
      return data.data ?? {};
    }
  }

  return {
    apiUrl,
    assertRepo,
    splitRepo,
    withoutToken,
    request,
    getJson,
    ensureOk,
    graphql,
    allPaged,
    nextPageUrl,
  };
}
