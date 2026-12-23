// contentHash: a sha256 over the summary and the artifacts, in the byte format of spec/format-v1.md. An approval
// records the hash it approved; content that no longer matches it is not treated as approved.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { FIXED_NOW, metadataOf, tempDir } from './helpers.js';
import { KiService, formatKnowledgeItem } from '../src/index.js';

/** The byte format, written again here from the spec's words. */
function specHash(summary: string, artifacts: Array<[string, string]>): string {
  const parts: Buffer[] = [Buffer.from('ki-content-v1\n')];
  const record = (label: string, bytes: Buffer): void => {
    parts.push(Buffer.from(`${label} ${bytes.length}\n`), bytes, Buffer.from('\n'));
  };
  record('summary', Buffer.from(summary));
  for (const [name, content] of [...artifacts].sort((a, b) => Buffer.compare(Buffer.from(a[0]), Buffer.from(b[0])))) {
    record('name', Buffer.from(name));
    record('content', Buffer.from(content));
  }
  return `sha256:${createHash('sha256').update(Buffer.concat(parts)).digest('hex')}`;
}

const artifactPath = (home: string, slug: string, name: string): string => path.join(home, slug, 'artifacts', name);

describe('contentHash', () => {
  it('pins the byte format: two known values', () => {
    assert.equal(specHash('s', [['b.md', ''], ['a.md', 'A']]), 'sha256:25d48de55c353bde2efc02e1fa4aebbf4ce5d74e112641fd70eca21eeba76609');
    assert.equal(specHash('', []), 'sha256:30bc73b25c8b5abb9ea5af0b4dcdf230f2fc4c78c1d21fb716c55b55ac001c83');
  });

  it('is stored at every write, over the summary and every artifact the item has after the write', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', artifacts: [{ name: 'b.md', content: 'B' }, { name: 'a.md', content: 'A' }] });
    assert.equal(metadataOf(home, 'x').contentHash, specHash('one', [['a.md', 'A'], ['b.md', 'B']]));
    // An update that names one artifact: the hash still covers both.
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'two', artifacts: [{ name: 'a.md', content: 'A2' }] });
    assert.equal(metadataOf(home, 'x').contentHash, specHash('two', [['a.md', 'A2'], ['b.md', 'B']]));
  });

  it('an approval records approvedHash; content changed by hand afterwards is reported as approvalStale, and the file is not rewritten', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    await service.setApproval('x', 'human-approved', 'lead');
    const approved = metadataOf(home, 'x');
    assert.equal((approved.approval as Record<string, unknown>).approvedHash, approved.contentHash);
    assert.equal((await service.readKnowledgeItem('x'))?.approvalStale, undefined);

    // Someone who can write the folder changes the text and records a matching contentHash, but cannot approve.
    writeFileSync(artifactPath(home, 'x', 'a.md'), 'A, edited');
    const edited = { ...approved, contentHash: specHash('one', [['a.md', 'A, edited']]) };
    const text = JSON.stringify(edited, null, 2);
    writeFileSync(path.join(home, 'x', 'metadata.json'), text);

    const item = await service.readKnowledgeItem('x');
    assert.equal(item?.approvalStale, true);
    assert.match(formatKnowledgeItem(item), /\nApproval: human-approved by lead \(stale: the content changed after it was approved, so it is not approved\)\n/);
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => [e.slug, e.approvalStale]), [['x', true]]);
    assert.equal(readFileSync(path.join(home, 'x', 'metadata.json'), 'utf8'), text, 'read and list rewrite nothing');
    assert.ok((await service.validateKnowledgeItem('x')).advice.some((w) => /content changed after it was approved/.test(w)));
  });

  it('validate warns about a human-approved item with no contentHash or approvedHash', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [] });
    await service.setApproval('x', 'human-approved', 'lead');
    const file = path.join(home, 'x', 'metadata.json');
    const WARNING =
      'approval.status is human-approved, but there is no contentHash or approvedHash: it was approved before content hashes, or the hashes were removed. Approve it again to bind the approval to its content';
    const { contentHash, ...withoutContentHash } = metadataOf(home, 'x');
    assert.ok(typeof contentHash === 'string');
    const approval = { ...(withoutContentHash.approval as Record<string, unknown>) };
    delete approval.approvedHash;
    for (const [label, metadata] of [
      ['no contentHash', withoutContentHash],
      ['no approvedHash', { ...withoutContentHash, contentHash, approval }],
    ] as const) {
      writeFileSync(file, JSON.stringify(metadata, null, 2));
      assert.deepEqual((await service.validateKnowledgeItem('x')).warnings, [WARNING], label);
    }
  });

  it('validate reports content that does not match contentHash, with advice', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    writeFileSync(artifactPath(home, 'x', 'a.md'), 'changed by hand');
    const result = await service.validateKnowledgeItem('x');
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some((e) => /^the summary or artifacts do not match contentHash.*save the item again/.test(e)),
      JSON.stringify(result.errors)
    );
  });

  it('an item written before content hashes still reads, lists and updates; validate advises saving it again', async () => {
    const home = tempDir('store');
    mkdirSync(path.join(home, 'old', 'artifacts'), { recursive: true });
    writeFileSync(path.join(home, 'old', 'metadata.json'), JSON.stringify({ summary: 'old', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', projectName: 'p' }));
    writeFileSync(artifactPath(home, 'old', 'a.md'), 'A');
    const service = new KiService({ home, now: FIXED_NOW });
    assert.equal((await service.readKnowledgeItem('old'))?.artifacts[0]?.content, 'A');
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['old']);
    const result = await service.validateKnowledgeItem('old');
    assert.equal(result.ok, true);
    assert.ok(result.advice.some((w) => /^metadata\.json has no contentHash.*Save the item again/.test(w)), JSON.stringify(result.advice));
    await service.upsertKnowledgeItem({ slug: 'old', summary: 'old', artifacts: [] });
    assert.equal(metadataOf(home, 'old').contentHash, specHash('old', [['a.md', 'A']]));
  });
});
