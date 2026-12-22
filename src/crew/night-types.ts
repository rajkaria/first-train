export interface NightOptions {
  until: Date;
  rescanMinutes: number;
  stopWhenDone?: boolean;
  signal?: AbortSignal;
  now?: () => Date;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface NightResult {
  rounds: number;
  stopped: 'time' | 'signal' | 'done';
  unfinished: boolean;
}
