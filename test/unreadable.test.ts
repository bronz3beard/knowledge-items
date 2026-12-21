// What cannot be read or written is reported in plain words, without absolute paths, and never stops the rest.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, FAKE_HOME, childEnv, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

const canTest = process.platform !== 'win32' && process.getuid?.() !== 0;

function run(home: string, args: string[]): { code: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const noRawError = (text: string): void => {
  assert.ok(!text.includes(FAKE_HOME), `an absolute path is shown: ${text}`);
  assert.doesNotMatch(text, /EACCES|ENOENT|EISDIR|ENOTDIR|scandir|errno/);
};

describe('one unreadable entry', () => {
  it('does not stop validate: the item is reported, the other four are checked, the exit code is 1', { skip: !canTest }, async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    for (const slug of ['a', 'b', 'c', 'd', 'e']) {
      await service.upsertKnowledgeItem({ slug, summary: 's', projectName: 'p', artifacts: [{ name: 'n.md', content: 'x' }] });
    }
    chmodSync(path.join(home, 'c', 'artifacts'), 0o000);
    try {
      const result = run(home, ['validate']);
      assert.equal(result.code, 1);
      assert.deepEqual(result.out.trimEnd().split('\n'), ['a: ok', 'b: ok', 'c: artifacts cannot be read (permission denied). Check the permissions of the folder, or remove the item', 'd: ok', 'e: ok']);
      assert.equal(result.err, '');
      noRawError(result.out);
      const all = await service.validateAll();
      assert.deepEqual(all.map((r) => r.ok), [true, true, false, true, true]);
    } finally {
      chmodSync(path.join(home, 'c', 'artifacts'), 0o755);
    }
  });

  it('a metadata.json without read permission "cannot be read", not "is not valid JSON"', { skip: !canTest }, async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'locked', summary: 's', projectName: 'p', artifacts: [] });
    chmodSync(path.join(home, 'locked', 'metadata.json'), 0o000);
    try {
      assert.deepEqual((await service.validateKnowledgeItem('locked')).errors, ['metadata.json cannot be read (permission denied). Check the permissions of the file, or remove the item']);
      await assert.rejects(service.readKnowledgeItem('locked'), /^KiError: metadata\.json of "locked" cannot be read \(permission denied\)\.$/);
      const read = run(home, ['read', 'locked']);
      assert.equal(read.err, 'metadata.json of "locked" cannot be read (permission denied).\n');
    } finally {
      chmodSync(path.join(home, 'locked', 'metadata.json'), 0o644);
    }
  });
});

describe('plain messages for file problems', () => {
  it('an artifact whose place is taken by a folder', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    mkdirSync(path.join(home, 'x', 'artifacts', 'notes.md'));
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: 'notes.md', content: 'c' }] }), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.equal(e.message, 'The artifact "notes.md" cannot be written: artifacts/notes.md in "x" is not a regular file.');
      return true;
    });
  });

  it('create --artifact with a file that is not there', () => {
    const home = tempDir('store');
    const missing = path.join(tempDir('files'), 'nope.md');
    const result = run(home, ['create', 'x', '--summary', 's', '--artifact', missing]);
    assert.equal(result.code, 1);
    assert.equal(result.err, 'The artifact file "nope.md" cannot be read (not found).\n');
    noRawError(result.err);
  });
});
