export type CheckState = 'passed' | 'failed' | 'pending' | 'none';

export interface PullRequest {
  number: number;
  title: string;
  author: string;            // login, '' when the account is gone
  headSha: string;
  baseRef: string;
  createdAt: string;         // ISO
  updatedAt: string;         // ISO
  isDraft: boolean;
  mergeable: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  checks: CheckState;
  approved: boolean;
  additions: number;
  deletions: number;
  url: string;
}

export interface Clash { a: number; b: number; files: string[]; soft?: boolean }   // a < b

export interface ScanResult {
  repo: string;
  base: string;
  baseSha: string;
  scannedAt: string;
  open: number;              // open pull requests in the repo
  read: number;              // how many of them we read (limit)
  ready: PullRequest[];
  notReady: { number: number; reason: string }[];
  clashesWithBase: number[]; // ready by GitHub's word, but do not merge into base here
  pairsTested: number;
  clashes: Clash[];
  train: number[];           // a set with no clash between any two
}
