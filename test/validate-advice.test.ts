// Every validate message about a link, an entry of the wrong kind, or an entry it cannot read, says what to do. Each
// test follows that advice once, and the item is then valid.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

const LINK_TO_FOLDER = 'Replace the link with the folder it points to, or delete the link';
const LINK_TO_FILE = 'Replace the link with the file it points to, or delete the link';
const notRoot = process.platform !== 'win32' && process.getuid?.() !== 0;

/** A store with one good item `x` that has the artifact a.md, and a folder outside the store. */
async function storeWithItem(): Promise<{ service: KiService; item: string; outside: string }> {
  const home = tempDir('store');
  const service = new KiService({ home });
  await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: 'a.md', content: 'a' }] });
  return { service, item: path.join(home, 'x'), outside: tempDir('outside') };
}

const errorsOf = async (service: KiService): Promise<string[]> => (await service.validateKnowledgeItem('x')).errors;

describe('validate says how to fix a link or an entry of the wrong kind', () => {
  it('the item is a link: replacing it with its folder makes it valid', async () => {
    const { service, item, outside } = await storeWithItem();
    renameSync(item, path.join(outside, 'x'));
    symlinkSync(path.join(outside, 'x'), item);
    assert.deepEqual(await errorsOf(service), [`the item is a link, not a folder. ${LINK_TO_FOLDER}`]);
    unlinkSync(item);
    renameSync(path.join(outside, 'x'), item);
    assert.deepEqual(await errorsOf(service), []);
  });

  it('the item is a file: after it is moved out, there is no item', async () => {
    const { service, item } = await storeWithItem();
    rmSync(item, { recursive: true });
    writeFileSync(item, 'x');
    assert.deepEqual(await errorsOf(service), ['the item is not a folder. Move it out of the store folder, or delete it']);
    rmSync(item);
    await assert.rejects(service.validateKnowledgeItem('x'), /^KiError: Knowledge item "x" was not found\.$/);
  });

  it('metadata.json is a link, then a folder, then missing: each fix leads to a valid item', async () => {
    const { service, item, outside } = await storeWithItem();
    const meta = path.join(item, 'metadata.json');
    renameSync(meta, path.join(outside, 'metadata.json'));
    symlinkSync(path.join(outside, 'metadata.json'), meta);
    assert.deepEqual(await errorsOf(service), [`metadata.json is a link, not a regular file. ${LINK_TO_FILE}`]);
    unlinkSync(meta);
    mkdirSync(meta);
    assert.deepEqual(await errorsOf(service), ["metadata.json is not a regular file. Move it out of the item's folder, or delete it"]);
    rmSync(meta, { recursive: true });
    assert.deepEqual(await errorsOf(service), ['metadata.json is missing. Create the item again with the same slug to add one, or delete its folder']);
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    assert.deepEqual(await errorsOf(service), []);
  });

  it('artifacts is a link, then a file: each fix makes the item valid', async () => {
    const { service, item, outside } = await storeWithItem();
    const artifacts = path.join(item, 'artifacts');
    renameSync(artifacts, path.join(outside, 'artifacts'));
    symlinkSync(path.join(outside, 'artifacts'), artifacts);
    assert.deepEqual(await errorsOf(service), [`artifacts is a link, not a folder. ${LINK_TO_FOLDER}`]);
    unlinkSync(artifacts);
    renameSync(path.join(outside, 'artifacts'), artifacts);
    assert.deepEqual(await errorsOf(service), []);
    rmSync(artifacts, { recursive: true });
    writeFileSync(artifacts, 'x');
    assert.deepEqual(await errorsOf(service), ["artifacts is not a folder. Move it out of the item's folder, or delete it"]);
    rmSync(artifacts);
    // With the folder gone, a.md is gone too: the content no longer matches contentHash, and saving it again is the way out.
    assert.deepEqual(await errorsOf(service), [
      'the summary or artifacts do not match contentHash: an update was stopped half-way, or a file was changed by hand. There is no saved version to restore. If the files were changed on purpose, save the item again to record them',
    ]);
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    assert.deepEqual(await errorsOf(service), []);
  });

  it('an artifact is a link, then a folder: each fix makes the item valid', async () => {
    const { service, item, outside } = await storeWithItem();
    const artifact = path.join(item, 'artifacts', 'a.md');
    renameSync(artifact, path.join(outside, 'a.md'));
    symlinkSync(path.join(outside, 'a.md'), artifact);
    assert.deepEqual(await errorsOf(service), [`artifacts/a.md is a link, not a regular file. ${LINK_TO_FILE}`]);
    unlinkSync(artifact);
    renameSync(path.join(outside, 'a.md'), artifact);
    assert.deepEqual(await errorsOf(service), []);
    mkdirSync(path.join(item, 'artifacts', 'sub'));
    assert.deepEqual(await errorsOf(service), ['artifacts/sub is not a regular file. Move it out of the artifacts folder, or delete it']);
    rmSync(path.join(item, 'artifacts', 'sub'), { recursive: true });
    assert.deepEqual(await errorsOf(service), []);
  });
});

describe('validate says how to fix an item it cannot read', () => {
  it('metadata.json is not valid JSON: fixing the file makes the item valid', async () => {
    const { service, item } = await storeWithItem();
    writeFileSync(path.join(item, 'metadata.json'), '{no');
    assert.deepEqual(await errorsOf(service), ['metadata.json is not valid JSON. Fix the file, or remove the item']);
    writeFileSync(path.join(item, 'metadata.json'), JSON.stringify({ summary: 's', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }));
    assert.deepEqual(await errorsOf(service), []);
  });

  it('the item folder, metadata.json or artifacts has no permission: giving it back makes the item valid', { skip: !notRoot }, async () => {
    const { service, item } = await storeWithItem();
    const cases: Array<[string, string]> = [
      [item, 'the item cannot be read (permission denied). Check the permissions of its folder, or remove the item'],
      [path.join(item, 'metadata.json'), 'metadata.json cannot be read (permission denied). Check the permissions of the file, or remove the item'],
      [path.join(item, 'artifacts'), 'artifacts cannot be read (permission denied). Check the permissions of the folder, or remove the item'],
    ];
    for (const [entry, message] of cases) {
      const mode = statSync(entry).mode & 0o777;
      chmodSync(entry, 0o000);
      try {
        assert.deepEqual(await errorsOf(service), [message]);
      } finally {
        chmodSync(entry, mode);
      }
      assert.deepEqual(await errorsOf(service), []);
    }
  });
});
