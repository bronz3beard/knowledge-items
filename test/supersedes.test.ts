// supersedes: an item names the items it replaces. A list hides those unless asked; a read of one says what replaced
// it. validate names items that have not been updated for a long time.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, childEnv, FIXED_NOW, type ListPage, parseJson, readJson, tempDir } from './helpers.js';
import { KiService, formatKnowledgeItem, type KnowledgeItem } from '../src/index.js';

describe('supersedes', () => {
  it('a list hides superseded items unless includeSuperseded is set; a read says which item replaced it', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'old-way', summary: 'Old', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'new-way', summary: 'New', projectName: 'p', supersedes: ['old-way'], artifacts: [] });
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['new-way']);
    assert.deepEqual(await service.listKnowledgeItems({ includeSuperseded: true }), [
      { slug: 'new-way', summary: 'New', projectName: 'p' },
      { slug: 'old-way', summary: 'Old', projectName: 'p', supersededBy: ['new-way'] },
    ]);
    const old = await service.readKnowledgeItem('old-way');
    assert.deepEqual(old?.supersededBy, ['new-way']);
    assert.match(formatKnowledgeItem(old), /\nSuperseded by: new-way\n/);
    assert.equal((await service.readKnowledgeItem('new-way'))?.metadata.supersedes?.[0], 'old-way');

    const cli = spawnSync(process.execPath, [BUILT_CLI, 'list', '--include-superseded', '--json'], { env: childEnv(home), encoding: 'utf8' });
    assert.deepEqual(parseJson<ListPage>(cli.stdout).items.map((e) => e.slug), ['new-way', 'old-way']);
  });

  it('refuses supersedes that is not a list of slugs, or that names the item itself', async () => {
    const service = new KiService({ home: tempDir('store') });
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', supersedes: ['Bad Slug'], artifacts: [] }), /^KiError: supersedes must be a list of slugs\.$/);
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', supersedes: ['x'], artifacts: [] }), /^KiError: An item cannot supersede itself\.$/);
  });

  it('a write keeps each slug of supersedes once', async () => {
    const service = new KiService({ home: tempDir('store') });
    const made = await service.upsertKnowledgeItem({ slug: 'b', summary: 'B', projectName: 'p', supersedes: ['a', 'a', 'c'], artifacts: [] });
    assert.deepEqual(made.metadata.supersedes, ['a', 'c']);
  });

  it('validate warns about a target that is not in the store, a cycle and a slug named twice', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'a', summary: 'A', projectName: 'p', supersedes: ['b'], artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'b', summary: 'B', projectName: 'p', supersedes: ['a'], artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'c', summary: 'C', projectName: 'p', supersedes: ['gone'], artifacts: [] });
    const file = path.join(home, 'c', 'metadata.json');
    writeFileSync(file, JSON.stringify({ ...readJson(file), supersedes: ['gone', 'gone'] }, null, 2));
    const warnings = Object.fromEntries((await service.validateAll()).map((r) => [r.slug, r.warnings]));
    const CYCLE = 'supersedes forms a cycle (a, b): none of these items hides another in a list. Remove one supersedes link of the cycle';
    assert.deepEqual(warnings.a, [CYCLE]);
    assert.deepEqual(warnings.b, [CYCLE]);
    assert.deepEqual(warnings.c, [
      'supersedes names "gone" more than once. Save the item again to keep each slug once',
      'supersedes names "gone", which is not in the store. Remove it from supersedes, or bring that item back',
    ]);
  });

  it("a cycle hides neither item, and a superseder outside the list's filters hides nothing", async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'a', summary: 'A', projectName: 'p', supersedes: ['b'], artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'b', summary: 'B', projectName: 'p', supersedes: ['a'], artifacts: [] });
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['a', 'b']);
    await service.upsertKnowledgeItem({ slug: 'old', summary: 'Old', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'new', summary: 'New', projectName: 'q', supersedes: ['old'], artifacts: [] });
    assert.deepEqual((await service.listKnowledgeItems({ projectName: 'p' })).map((e) => [e.slug, e.supersededBy]), [['a', ['b']], ['b', ['a']], ['old', ['new']]]);
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['a', 'b', 'new']);
  });

  it('an approved item is hidden only by a superseder that is approved and unchanged; else both show, with a note', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'old', summary: 'Old', projectName: 'p', artifacts: [] });
    await service.setApproval('old', 'human-approved', 'lead');
    await service.upsertKnowledgeItem({ slug: 'new', summary: 'New', projectName: 'p', supersedes: ['old'], artifacts: [{ name: 'a.md', content: 'A' }] });
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['new', 'old']);
    const NOTE =
      'Listed although superseded: old (by new). A superseder hides an item only when it is in the same list, is not in a supersedes cycle, and, for an approved item, is approved and unchanged itself.';
    const cli = spawnSync(process.execPath, [BUILT_CLI, 'list'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(cli.stderr, `${NOTE}\n`);
    await service.setApproval('new', 'human-approved', 'lead');
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['new']);
    writeFileSync(path.join(home, 'new', 'artifacts', 'a.md'), 'changed by hand');
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['new', 'old']);
  });

  it('the command line create takes --supersedes', () => {
    const home = tempDir('store');
    spawnSync(process.execPath, [BUILT_CLI, 'create', 'a', '--summary', 'A', '--project', 'p'], { env: childEnv(home), encoding: 'utf8' });
    const made = spawnSync(process.execPath, [BUILT_CLI, 'create', 'b', '--summary', 'B', '--project', 'p', '--supersedes', 'a', '--json'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    assert.deepEqual(parseJson<KnowledgeItem>(made.stdout).metadata.supersedes, ['a']);
  });
});

describe('items due for review', () => {
  it('validate warns about an item not updated in 180 days; --stale-days changes it', async () => {
    const home = tempDir('store');
    await new KiService({ home, now: () => new Date('2026-01-01T00:00:00.000Z') }).upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [] });
    const at = (iso: string): KiService => new KiService({ home, now: () => new Date(iso) });
    const due = (advice: string[]): string[] => advice.filter((w) => w.startsWith('not updated in'));
    assert.deepEqual(due((await at('2026-06-29T00:00:00.000Z').validateKnowledgeItem('x')).advice), []);
    assert.deepEqual(due((await at('2026-07-01T00:00:00.000Z').validateKnowledgeItem('x')).advice), [
      'not updated in 181 days (since 2026-01-01): due for review. Update it, or create a newer item that supersedes it',
    ]);
    assert.deepEqual(due((await at('2026-01-31T00:00:00.000Z').validateAll({ staleDays: 10 }))[0]!.advice).length, 1);
    await assert.rejects(at('2026-01-31T00:00:00.000Z').validateAll({ staleDays: 0 }), { name: 'KiError', message: 'staleDays must be a whole number of 1 or more.' });
    const cli = spawnSync(process.execPath, [BUILT_CLI, 'validate', 'x', '--stale-days', '1'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /^x: advice: not updated in \d+ days \(since 2026-01-01\): due for review/m);
  });
});
