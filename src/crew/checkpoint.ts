import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { AgentWorkflowCheckpoint } from '@future-agi/omega-core';

export interface StoredCheckpoint {
  version: string;
  savedAt: string;
  checkpoint: AgentWorkflowCheckpoint;
}

function checkpointFile(runDir: string): string {
  return join(runDir, 'checkpoint.json');
}

function isCheckpoint(value: unknown): value is AgentWorkflowCheckpoint {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (typeof record.id !== 'string' || typeof record.phase !== 'string') return false;
  if (typeof record.superstep !== 'number') return false;
  if (!Array.isArray(record.nextNodeIds) || !Array.isArray(record.completedNodeIds)) return false;
  return typeof record.state === 'object' && record.state !== null && !Array.isArray(record.state);
}

export async function saveCheckpoint(
  runDir: string,
  version: string,
  checkpoint: AgentWorkflowCheckpoint,
): Promise<void> {
  await mkdir(runDir, { recursive: true });
  const stored: StoredCheckpoint = {
    version,
    savedAt: new Date().toISOString(),
    checkpoint,
  };
  const file = checkpointFile(runDir);
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(`${JSON.stringify(stored)}\n`, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(tmp, file);
  } catch (error) {
    await unlink(tmp).catch(() => undefined);
    throw error;
  }
}

export async function readCheckpoint(
  runDir: string,
  version: string,
): Promise<AgentWorkflowCheckpoint | null> {
  const file = checkpointFile(runDir);
  if (!existsSync(file)) return null;
  try {
    const text = await readFile(file, 'utf8');
    const value: unknown = JSON.parse(text);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const stored = value as Record<string, unknown>;
    if (stored.version !== version) return null;
    const checkpoint = stored.checkpoint;
    if (!isCheckpoint(checkpoint)) return null;
    if (checkpoint.phase === 'finished') return null;
    return checkpoint;
  } catch {
    return null;
  }
}

export async function clearCheckpoint(runDir: string): Promise<void> {
  await unlink(checkpointFile(runDir)).catch(() => undefined);
}
