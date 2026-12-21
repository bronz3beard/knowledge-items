// Items written by older tools: a write never loses or rewrites their creation date, never traps them, and says
// what to do about what it refuses.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { tempDir } from './helpers.js';
import { KiService, validateMetadata } from '../src/index.js';

const readJson = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, 'utf8'));

function oldItem(home: string, slug: string, metadata: Record<string, unknown>): string {
  mkdirSync(path.join(home, slug), { recursive: true });
  const file = path.join(home, slug, 'metadata.json');
  writeFileSync(file, JSON.stringify(metadata));
  return file;
}

const base = { summary: 'old', updatedAt: '2025-05-06T07:08:09.000Z', projectName: 'p' };

describe('createdAt of an older item', () => {
  for (const createdAt of ['2026-01-01', 'last tuesday', 1767225600000]) {
    it(`${JSON.stringify(createdAt)} is kept as it is by an update and by an approval`, async () => {
      const home = tempDir('store');
      const service = new KiService({ home });
      const file = oldItem(home, 'old-item', { ...base, createdAt });
      await service.upsertKnowledgeItem({ slug: 'old-item', summary: 'new', artifacts: [] });
      assert.equal(readJson(file).createdAt, createdAt);
      assert.equal(readJson(file).summary, 'new');
      await service.setApproval('old-item', 'draft');
      assert.equal(readJson(file).createdAt, createdAt);
      const check = await service.validateKnowledgeItem('old-item');
      assert.deepEqual(check.errors, []);
      assert.deepEqual(check.warnings, ['createdAt is not an ISO 8601 date and time: it is kept as it is']);
    });
  }

  it('is set once, to now, only when the item has none', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: () => new Date('2026-03-04T05:06:07.000Z') });
    const file = oldItem(home, 'old-item', { summary: 'old' });
    await service.upsertKnowledgeItem({ slug: 'old-item', summary: 'new', artifacts: [] });
    assert.equal(readJson(file).createdAt, '2026-03-04T05:06:07.000Z');
  });
});

describe('what an update still refuses, it explains', () => {
  it('names each field and the way out', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const file = oldItem(home, 'old-item', { ...base, createdAt: '2026-01-01', tags: 'a', references: null, projectName: null, approval: 'yes' });
    const before = readFileSync(file, 'utf8');
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'old-item', summary: 'new', artifacts: [] }), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.equal(
        e.message,
        '"old-item" was not changed, because its metadata.json holds values this call does not replace. ' +
          'projectName must be a string: give projectName in the update, or edit old-item/metadata.json. ' +
          'references must be a list of strings: give references in the update, or edit old-item/metadata.json. ' +
          'tags must be a list of strings: give tags in the update, or edit old-item/metadata.json. ' +
          'approval must be an object: run approve for this item first, or edit old-item/metadata.json.'
      );
      return true;
    });
    assert.equal(readFileSync(file, 'utf8'), before);
  });

  it('the way out works: give the fields, approve, then any update goes through', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const file = oldItem(home, 'old-item', { ...base, createdAt: '2026-01-01', tags: 'a', approval: 'yes' });
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'old-item', summary: 'new', tags: ['a'], artifacts: [] }), /approval must be an object: run approve for this item first/);
    await assert.rejects(service.setApproval('old-item', 'draft'), /tags must be a list of strings: give tags in an update first, or edit old-item\/metadata\.json/);
    writeFileSync(file, JSON.stringify({ ...base, createdAt: '2026-01-01', tags: 'a' }));
    await service.upsertKnowledgeItem({ slug: 'old-item', summary: 'new', tags: ['a'], artifacts: [] });
    await service.setApproval('old-item', 'human-approved', 'lead');
    assert.deepEqual(validateMetadata(readJson(file)).errors, []);
  });
});

describe('setApproval never writes what validate reports as an error', () => {
  it('refuses, with the way out, when another field is broken, and leaves the file alone', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const file = oldItem(home, 'old-item', { updatedAt: 'x', tags: 'a' });
    const before = readFileSync(file, 'utf8');
    await assert.rejects(service.setApproval('old-item', 'human-approved'), (e: unknown) => {
      assert.ok(e instanceof Error);
      assert.equal(
        e.message,
        '"old-item" was not changed, because its metadata.json holds values this call does not replace. ' +
          'summary is missing: update the item first (create with the same slug), or edit old-item/metadata.json. ' +
          'createdAt is missing: update the item first (create with the same slug), or edit old-item/metadata.json. ' +
          'tags must be a list of strings: give tags in an update first, or edit old-item/metadata.json.'
      );
      return true;
    });
    assert.equal(readFileSync(file, 'utf8'), before);
  });

  it('repairs a broken approval and a bad updatedAt itself, and the result passes validate', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const file = oldItem(home, 'old-item', { ...base, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: 'x', approval: { status: 'approved', by: '' } });
    await service.setApproval('old-item', 'human-approved', 'lead');
    assert.deepEqual(validateMetadata(readJson(file)), { errors: [], warnings: [] });
  });
});
