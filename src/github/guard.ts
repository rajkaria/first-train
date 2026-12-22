import type { GitHub } from './client.js';

const READ_METHODS = new Set([
  'repoinfo',
  'openpullrequests',
  'pullrequest',
  'branchsha',
  'findpull',
  'checkruns',
  'workflowruns',
  'runsforcommit',
  'workflowjobs',
  'joblog',
  'artifacts',
  'downloadartifact',
]);

export function isReadMethod(name: string): boolean {
  return READ_METHODS.has(name.toLowerCase());
}

export function writeRefusal(allowed: string, other: string): string {
  return `First Train may only write to ${allowed}, not ${other}.`;
}

export function onlyWriteTo(github: GitHub, repo: string): GitHub {
  const allowed = repo.toLowerCase();
  return new Proxy(github, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof prop !== 'string' || typeof value !== 'function') return value;
      if (isReadMethod(prop)) return (value as (...args: unknown[]) => unknown).bind(target);
      return async (...args: unknown[]) => {
        const other = typeof args[0] === 'string' ? args[0] : '';
        if (other.toLowerCase() !== allowed) {
          throw new Error(writeRefusal(repo, other));
        }
        return (value as (...rest: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}
