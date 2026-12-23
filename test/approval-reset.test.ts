// An approval is for the text that was approved. When the summary or an artifact changes, the item is a draft again.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FIXED_NOW, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

const A = (name: string, content: string): { name: string; content: string } => ({ name, content });
async function approved(): Promise<KiService> {
  const service = new KiService({ home: tempDir('store'), now: FIXED_NOW });
  await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', tags: ['t'], artifacts: [A('a.md', 'A'), A('b.md', 'B')] });
  await service.setApproval('x', 'human-approved', 'lead');
  return service;
}
const approvalOf = async (service: KiService): Promise<unknown> => (await service.readKnowledgeItem('x'))?.metadata.approval;
/** The approval record without its approvedHash, which approve-gate and content-hash tests check. */
const approvalWithoutHash = async (service: KiService): Promise<unknown> => {
  const { approvedHash, ...rest } = ((await approvalOf(service)) ?? {}) as Record<string, unknown>;
  assert.match(String(approvedHash), /^sha256:/);
  return rest;
};
const APPROVED = { status: 'human-approved', by: 'lead', timestamp: FIXED_NOW().toISOString() };
const DRAFT = { status: 'draft', timestamp: FIXED_NOW().toISOString() };

describe('an update of an approved item', () => {
  it('that changes nothing in the summary or the artifacts keeps the approval', async () => {
    const service = await approved();
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', artifacts: [A('a.md', 'A')] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', tags: ['other'], references: ['r'], projectName: 'q', artifacts: [A('b.md', 'B')] });
    assert.deepEqual(await approvalWithoutHash(service), APPROVED);
  });

  for (const [label, change] of [
    ['a new summary', { summary: 'two', artifacts: [] }],
    ['a new text for one artifact', { summary: 'one', artifacts: [A('a.md', 'A'), A('b.md', 'B2')] }],
    ['one more artifact', { summary: 'one', artifacts: [A('c.md', 'C')] }],
  ] as const) {
    it(`with ${label} makes it a draft again`, async () => {
      const service = await approved();
      await service.upsertKnowledgeItem({ slug: 'x', ...change, artifacts: [...change.artifacts] });
      assert.deepEqual(await approvalOf(service), DRAFT);
      assert.equal((await service.validateKnowledgeItem('x')).ok, true);
    });
  }

  it('an approval the caller gives with the update is the one that is stored', async () => {
    const service = await approved();
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'two', artifacts: [], approval: { status: 'human-approved', by: 'again' } });
    assert.equal(((await approvalOf(service)) as { by?: string }).by, 'again');
  });

  it('a rejected item and an item never approved keep their state when they change', async () => {
    const service = await approved();
    await service.setApproval('x', 'rejected', 'lead');
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'two', artifacts: [] });
    assert.equal(((await approvalOf(service)) as { status?: string }).status, 'rejected');
    await service.upsertKnowledgeItem({ slug: 'y', summary: 'one', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'y', summary: 'two', artifacts: [] });
    assert.equal((await service.readKnowledgeItem('y'))?.metadata.approval, undefined);
  });
});
