import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openMemory, pairKey } from '../src/crew/memory.js';
import { tempSetup } from './helpers/repo.js';

const { tempDir } = tempSetup();

async function tempFile(): Promise<string> {
  const dir = await tempDir('first-train-memory-');
  return join(dir, 'memory.jsonl');
}

describe('memory', () => {
  it('gives the same pair key in either order', () => {
    expect(pairKey('aaaa', 'bbbb')).toBe(pairKey('bbbb', 'aaaa'));
    expect(pairKey('aaaa', 'bbbb')).not.toBe(pairKey('aaaa', 'cccc'));
  });

  it('keeps the last verdict for a key and survives reopening', async () => {
    const file = await tempFile();
    const memory = openMemory(file);
    memory.put({
      key: 'k1',
      run: 'night-1',
      kind: 'pair',
      outcome: 'red',
      facts: { files: ['a.ts'] },
    });
    memory.put({
      key: 'k2',
      run: 'night-1',
      kind: 'solo',
      outcome: 'green',
      facts: {},
    });
    memory.put({
      key: 'k1',
      run: 'night-2',
      kind: 'pair',
      outcome: 'green',
      facts: { files: ['a.ts'], probes: 3 },
    });

    expect(memory.get('k1')?.outcome).toBe('green');
    expect(memory.get('k1')?.run).toBe('night-2');
    expect(memory.get('k1')?.facts).toEqual({ files: ['a.ts'], probes: 3 });
    expect(memory.get('missing')).toBeNull();
    expect(memory.all()).toHaveLength(2);
    expect(typeof memory.all()[0]?.at).toBe('string');

    const reopened = openMemory(file);
    expect(reopened.get('k1')?.outcome).toBe('green');
    expect(reopened.get('k2')?.outcome).toBe('green');
    expect(reopened.all()).toHaveLength(2);
    const lines = (await readFile(file, 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(3);
    for (const line of lines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it('ignores a half written last line and cuts it off before the next append', async () => {
    const file = await tempFile();
    const good = JSON.stringify({
      key: 'k1',
      at: '2024-01-01T00:00:00.000Z',
      run: 'night-1',
      kind: 'train',
      outcome: 'red',
      facts: { cars: 12 },
    });
    await writeFile(file, `${good}\n{"key":"k2","at":"2024`);

    const memory = openMemory(file);
    expect(memory.get('k1')?.facts).toEqual({ cars: 12 });
    expect(memory.get('k2')).toBeNull();
    expect(memory.all()).toHaveLength(1);

    memory.put({
      key: 'k3',
      run: 'night-2',
      kind: 'cross',
      outcome: 'green',
      facts: { code: 1845, tests: 1704 },
    });

    const raw = await readFile(file, 'utf8');
    expect(raw.endsWith('\n')).toBe(true);
    const lines = raw.trim().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(good);
    const last = JSON.parse(lines[1]!) as { key: string; facts: Record<string, unknown> };
    expect(last.key).toBe('k3');
    expect(last.facts).toEqual({ code: 1845, tests: 1704 });
    expect(openMemory(file).all()).toHaveLength(2);
  });
});
