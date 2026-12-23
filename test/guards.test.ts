// Smaller rules: absolute store paths, never writing what validate rejects, invisible characters, reader limits.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, childEnv, PACKAGE_ROOT, parseJson, readJson, tempDir } from './helpers.js';
import { KiService, validateMetadata, type KiApproval } from '../src/index.js';


describe('the store folder', () => {
  it('must be an absolute path when given to the service', () => {
    assert.throws(() => new KiService({ home: 'relative/store' }), /The store folder must be an absolute path, but it is "relative\/store"/);
  });

  it('does not stop --help when KI_HOME is unusable', () => {
    const result = spawnSync(process.execPath, [BUILT_CLI, '--help'], { env: childEnv('relative/store'), encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Usage: knowledge-items <command>/);
    assert.match(result.stdout, /Store folder: not usable: KI_HOME must be an absolute path/);
  });
});

describe('a write never produces metadata that validate rejects', () => {
  it('refuses approval fields of the wrong type instead of storing them', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const bad = { status: 'draft', timestamp: 5, extra: { deep: true } } as unknown as KiApproval;
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [], approval: bad }), /approval\.timestamp must be a string/);
    assert.deepEqual(await service.listKnowledgeItems(), []);
  });

  it('stores only status, by and timestamp of an approval it is given', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const approval = { status: 'human-approved', by: 'lead', timestamp: '2026-01-02T03:04:05.000Z', extra: 1 } as unknown as KiApproval;
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [], approval });
    const onDisk = readJson(path.join(home, 'x', 'metadata.json'));
    // approvedHash is not taken from the caller: it is the hash of the content this write leaves.
    assert.deepEqual(onDisk.approval, { status: 'human-approved', by: 'lead', timestamp: '2026-01-02T03:04:05.000Z', approvedHash: onDisk.contentHash });
    assert.deepEqual(validateMetadata(onDisk), { errors: [], warnings: [] });
  });

  it('refuses to update an item whose other fields are broken, names them, and leaves the file alone', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    mkdirSync(path.join(home, 'old-item'));
    const before = JSON.stringify({ summary: 'old', createdAt: '2025-05-06T07:08:09.000Z', updatedAt: '2025-05-06T07:08:09.000Z', tags: 'a' });
    writeFileSync(path.join(home, 'old-item', 'metadata.json'), before);
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'old-item', summary: 'new', artifacts: [] }), /"old-item" was not changed, because .* tags must be a list of strings/);
    assert.equal(readFileSync(path.join(home, 'old-item', 'metadata.json'), 'utf8'), before);
  });

  it('an update that gives the broken field goes through, and still fills a missing date', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    mkdirSync(path.join(home, 'old-item'));
    writeFileSync(path.join(home, 'old-item', 'metadata.json'), JSON.stringify({ summary: 'old', tags: 'a', keep: 1 }));
    await service.upsertKnowledgeItem({ slug: 'old-item', summary: 'new', tags: ['a'], artifacts: [] });
    const onDisk = readJson(path.join(home, 'old-item', 'metadata.json'));
    assert.deepEqual(validateMetadata(onDisk).errors, []);
    assert.equal(onDisk.keep, 1);
  });
});

describe('artifact names', () => {
  it('refuse invisible and direction-changing characters', async () => {
    const service = new KiService({ home: tempDir('store') });
    for (const code of [0x202e, 0x200b, 0x2066, 0xfeff, 0x00ad, 0x2028, 0x2029]) {
      const name = `notes${String.fromCodePoint(code)}txt.md`;
      await assert.rejects(
        service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name, content: 'c' }] }),
        /Not a valid artifact name/,
        `U+${code.toString(16)} was accepted`
      );
    }
  });
});

describe('validate warns about what a strict reader refuses', () => {
  it('more than 50 .md artifacts', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const artifacts = Array.from({ length: 51 }, (_, i) => ({ name: `n${i}.md`, content: 'x' }));
    await service.upsertKnowledgeItem({ slug: 'many', summary: 's', projectName: 'p', artifacts });
    const result = await service.validateKnowledgeItem('many');
    assert.equal(result.ok, true);
    assert.deepEqual(result.warnings, ['artifacts holds 51 .md files: a strict reader refuses an item with more than 50']);
  });

  it('a metadata.json or an artifact over 256 KB', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'big', summary: 's', projectName: 'p', artifacts: [{ name: 'big.md', content: 'x'.repeat(256 * 1024 + 1) }] });
    const metadataPath = path.join(home, 'big', 'metadata.json');
    writeFileSync(metadataPath, JSON.stringify({ ...readJson(metadataPath), padding: 'x'.repeat(256 * 1024) }));
    const result = await service.validateKnowledgeItem('big');
    assert.equal(result.ok, true);
    assert.deepEqual(result.warnings, [
      'metadata.json is larger than 256 KB: a strict reader refuses the item',
      'artifacts/big.md is larger than 256 KB: a strict reader refuses the item',
    ]);
  });

  it('is written down as reader guidance in the spec', () => {
    const spec = readFileSync(path.join(PACKAGE_ROOT, 'spec', 'format-v1.md'), 'utf8');
    assert.match(spec, /at most 50 `\.md` files/);
    assert.match(spec, /at most 256 KB/);
  });
});

describe('dates: schema and code say the same', () => {
  it('the schema does not promise a stricter format than the code checks', () => {
    const schema = parseJson<{ properties: Record<string, { format?: string; pattern?: string }> }>(readFileSync(path.join(PACKAGE_ROOT, 'spec', 'metadata.schema.json'), 'utf8'));
    for (const field of ['createdAt', 'updatedAt']) {
      assert.equal(schema.properties[field]?.format, undefined, `${field} has no "format"`);
      assert.equal(schema.properties[field]?.pattern, '^\\d{4}-\\d{2}-\\d{2}T');
    }
    // What the code has always accepted still passes: no time zone, no fraction.
    assert.deepEqual(validateMetadata({ summary: 's', createdAt: '2026-01-02T03:04:05', updatedAt: '2026-01-02T03:04', projectName: 'p' }).errors, []);
  });
});

describe('the documents', () => {
  it('say "one direct runtime dependency" and how many packages that installs', () => {
    for (const file of ['README.md', 'AUDIT.md']) {
      const text = readFileSync(path.join(PACKAGE_ROOT, file), 'utf8');
      assert.match(text, /one direct runtime dependency/i, file);
      assert.match(text, /\d+ packages/, file);
    }
  });
});
