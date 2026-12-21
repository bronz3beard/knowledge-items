// The copy must finish whatever it meets: one bad entry is reported and the rest is still copied.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { leftovers, tempDir } from './helpers.js';
import { copyItemsFromRoots } from '../src/index.js';

function writeItem(root: string, slug: string): void {
  mkdirSync(path.join(root, slug, 'artifacts'), { recursive: true });
  writeFileSync(
    path.join(root, slug, 'metadata.json'),
    JSON.stringify({ summary: slug, createdAt: '2025-05-06T07:08:09.000Z', updatedAt: '2025-05-06T07:08:09.000Z', projectName: 'example-project' })
  );
  writeFileSync(path.join(root, slug, 'artifacts', 'a.md'), slug);
}

const posix = process.platform !== 'win32';
const notRoot = posix && process.getuid?.() !== 0;

describe('the copy carries on past a bad entry', () => {
  it('skips a FIFO inside an item, reports it, and copies the rest', { skip: !posix }, async () => {
    const root = path.join(tempDir('old'), 'knowledge');
    writeItem(root, 'alpha');
    writeItem(root, 'beta');
    execFileSync('mkfifo', [path.join(root, 'alpha', 'artifacts', 'pipe.md')]);
    const home = tempDir('store');
    const report = await copyItemsFromRoots({ roots: [root], home });
    assert.deepEqual(report.copied, ['alpha', 'beta']);
    assert.deepEqual(readdirSync(path.join(home, 'alpha', 'artifacts')), ['a.md']);
    assert.deepEqual(report.skipped, [{ root, name: path.join('alpha', 'artifacts', 'pipe.md'), reason: 'not a regular file, not copied' }]);
    assert.deepEqual((await copyItemsFromRoots({ roots: [root], home })).present, ['alpha', 'beta']);
  });

  it('skips an item it cannot read, reports it, and copies the rest', { skip: !notRoot }, async () => {
    const root = path.join(tempDir('old'), 'knowledge');
    writeItem(root, 'alpha');
    writeItem(root, 'beta');
    chmodSync(path.join(root, 'alpha', 'metadata.json'), 0o000);
    const home = tempDir('store');
    try {
      const report = await copyItemsFromRoots({ roots: [root], home });
      assert.deepEqual(report.copied, ['beta']);
      assert.equal(report.skipped.length, 1);
      assert.equal(report.skipped[0]?.name, 'alpha');
      assert.match(report.skipped[0]?.reason ?? '', /^could not be copied \(permission denied\)$/);
      assert.deepEqual(readdirSync(home), ['beta']);
      assert.deepEqual(leftovers(home), []);
    } finally {
      chmodSync(path.join(root, 'alpha', 'metadata.json'), 0o644);
    }
  });

  it('skips a root that is a plain file, reports it, and reads the other roots', async () => {
    const base = tempDir('old');
    const fileRoot = path.join(base, 'not-a-folder');
    writeFileSync(fileRoot, 'x');
    const root = path.join(base, 'knowledge');
    writeItem(root, 'alpha');
    const report = await copyItemsFromRoots({ roots: [fileRoot, root], home: tempDir('store') });
    assert.deepEqual(report.copied, ['alpha']);
    assert.deepEqual(report.skipped, [{ root: fileRoot, name: '.', reason: 'the root is not a folder' }]);
    assert.deepEqual(report.missingRoots, []);
  });

  it('skips a source entry that holds the store, and a root inside the store', async () => {
    const root = path.join(tempDir('old'), 'knowledge');
    writeItem(root, 'alpha');
    writeItem(root, 'beta');
    const home = path.join(root, 'alpha', 'inner-store');
    const report = await copyItemsFromRoots({ roots: [root], home });
    assert.deepEqual(report.copied, ['beta']);
    assert.deepEqual(report.skipped, [{ root, name: 'alpha', reason: 'it holds the store, not copied' }]);

    const inside = await copyItemsFromRoots({ roots: [path.join(home, 'beta')], home });
    assert.deepEqual(inside.copied, []);
    assert.deepEqual(inside.skipped, [{ root: path.join(home, 'beta'), name: '.', reason: 'the root is inside the store' }]);
  });

  it('an empty item folder is copied by exactly one of three runs at once', async () => {
    const root = path.join(tempDir('old'), 'knowledge');
    mkdirSync(path.join(root, 'empty-item'), { recursive: true });
    for (let round = 0; round < 5; round++) {
      const home = tempDir('store');
      const reports = await Promise.all([1, 2, 3].map(() => copyItemsFromRoots({ roots: [root], home })));
      assert.equal(reports.filter((r) => r.copied.includes('empty-item')).length, 1, 'copied by exactly one run');
      assert.equal(reports.filter((r) => r.present.includes('empty-item')).length, 2);
      assert.deepEqual(readdirSync(home), ['empty-item']);
    }
  });

  it('refuses a store folder that is not an absolute path', async () => {
    await assert.rejects(copyItemsFromRoots({ roots: [], home: 'relative/store' }), /The store folder must be an absolute path/);
  });
});

describe('a store the copy cannot make stops the run', () => {
  const twoItems = (): string => {
    const root = path.join(tempDir('old'), 'knowledge');
    writeItem(root, 'alpha');
    writeItem(root, 'beta');
    return root;
  };

  it('a file at the store path: one plain error, not one skipped entry per item', async () => {
    const home = path.join(tempDir('odd'), 'store');
    writeFileSync(home, 'not a folder');
    await assert.rejects(copyItemsFromRoots({ roots: [twoItems()], home }), {
      name: 'KiError',
      message: `The store folder ${home} is not a folder. Move what is there, or use another store folder (KI_HOME).`,
    });
  });

  it('a file above the store path: a plain error, not a raw ENOTDIR', async () => {
    const parent = path.join(tempDir('odd'), 'file');
    writeFileSync(parent, 'not a folder');
    const home = path.join(parent, 'store');
    await assert.rejects(copyItemsFromRoots({ roots: [twoItems()], home }), {
      name: 'KiError',
      message: `The store folder ${home} cannot be made (a part of its path is not a folder). Use another store folder (KI_HOME), or fix that path.`,
    });
  });
});
