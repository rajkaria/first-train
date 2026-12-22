import { access, chmod, lstat, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBlob } from '../src/repair/clash.js';
import { exportTree, readBack, writeTree } from '../src/repair/export.js';
import { mirrorSetup } from './helpers/repo.js';

const { repo, tempDir } = mirrorSetup();

describe('exportTree', () => {
  it('turns an outside symlink into a plain file and removes CLAUDE.md', async () => {
    const t = await repo();
    await t.write('keep.txt', 'keep\n');
    await t.write('CLAUDE.md', 'instructions\n');
    await t.write('nested/AGENTS.md', 'nested instructions\n');
    await symlink('/etc/passwd', join(t.dir, 'outside-link'));
    await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();

    const dir = await tempDir('first-train-export-');
    await exportTree(t.repo, tree, dir);

    const info = await lstat(join(dir, 'outside-link'));
    expect(info.isFile()).toBe(true);
    expect(info.isSymbolicLink()).toBe(false);
    expect(await readFile(join(dir, 'outside-link'), 'utf8')).toBe('/etc/passwd');
    await expect(access(join(dir, 'CLAUDE.md'))).rejects.toThrow();
    await expect(access(join(dir, 'nested/AGENTS.md'))).rejects.toThrow();
    expect(await readFile(join(dir, 'keep.txt'), 'utf8')).toBe('keep\n');
  });
});

describe('readBack and writeTree', () => {
  it('round trips an executable file and keeps its mode', async () => {
    const t = await repo();
    await t.write('run.sh', '#!/bin/sh\necho old\n');
    await t.write('plain.txt', 'plain\n');
    await chmod(join(t.dir, 'run.sh'), 0o755);
    await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();

    const dir = await tempDir('first-train-export-');
    await exportTree(t.repo, tree, dir);
    await writeFile(join(dir, 'run.sh'), '#!/bin/sh\necho new\n');

    const back = await readBack(t.repo, tree, dir);
    expect(back).toEqual({
      changed: [{ path: 'run.sh', text: '#!/bin/sh\necho new\n' }],
      added: [],
      deleted: [],
      odd: [],
    });

    const nextTree = await writeTree(t.repo, tree, back.changed);
    expect(nextTree).not.toBe(tree);
    expect(await readBlob(t.repo, nextTree, 'run.sh')).toBe('#!/bin/sh\necho new\n');
    expect(await readBlob(t.repo, nextTree, 'plain.txt')).toBe('plain\n');
    const listed = (await t.repo.git(['ls-tree', nextTree, 'run.sh'])).stdout.trim();
    expect(listed.startsWith('100755 blob ')).toBe(true);
  });

  it('reads back paths with spaces and a newline', async () => {
    const t = await repo();
    await t.write('with space.txt', 'same\n');
    await t.write('line\nbreak.txt', 'same\n');
    await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();

    const dir = await tempDir('first-train-export-');
    await writeFile(join(dir, 'with space.txt'), 'same\n');
    await writeFile(join(dir, 'line\nbreak.txt'), 'same\n');

    const back = await readBack(t.repo, tree, dir);
    expect(back).toEqual({ changed: [], added: [], deleted: [], odd: [] });
  });

  it('reports added and deleted files and refuses a path not in the tree', async () => {
    const t = await repo();
    await t.write('one.txt', 'one\n');
    await t.commitAll('base');
    const tree = (await t.repo.git(['rev-parse', 'HEAD^{tree}'])).stdout.trim();

    const dir = await tempDir('first-train-export-');
    await exportTree(t.repo, tree, dir);
    await rm(join(dir, 'one.txt'));
    await writeFile(join(dir, 'two.txt'), 'two\n');

    const back = await readBack(t.repo, tree, dir);
    expect(back.added).toEqual(['two.txt']);
    expect(back.deleted).toEqual(['one.txt']);
    expect(back.changed).toEqual([]);
    await expect(writeTree(t.repo, tree, [{ path: 'two.txt', text: 'two\n' }])).rejects.toThrow();
  });
});
