import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { FAKE_HOME, leftovers, snapshot, strayHomeEntries, tempDir } from './helpers.js';
import { KiService, copyItemsFromRoots, formatCopyReport } from '../src/index.js';

interface OldItem {
  metadata?: unknown;
  rawMetadata?: string;
  artifacts?: Record<string, string>;
}

function writeOldItem(root: string, slug: string, item: OldItem): void {
  mkdirSync(path.join(root, slug, 'artifacts'), { recursive: true });
  const text = item.rawMetadata ?? (item.metadata === undefined ? undefined : JSON.stringify(item.metadata, null, 2));
  if (text !== undefined) writeFileSync(path.join(root, slug, 'metadata.json'), text);
  for (const [name, content] of Object.entries(item.artifacts ?? {})) {
    writeFileSync(path.join(root, slug, 'artifacts', name), content);
  }
}

const complete = (summary: string): Record<string, unknown> => ({
  summary,
  createdAt: '2025-05-06T07:08:09.000Z',
  updatedAt: '2025-05-06T07:08:09.000Z',
  projectName: 'example-project',
});

/** Three old roots, shaped like an editor's own folders: two with items, one with only a lock file. */
function threeOldRoots(): { roots: string[]; first: string; second: string; third: string } {
  const base = tempDir('old');
  const first = path.join(base, 'editor-a', 'knowledge');
  const second = path.join(base, 'editor-b', 'knowledge');
  const third = path.join(base, 'editor-c', 'knowledge');
  for (const root of [first, second, third]) {
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(root, 'knowledge.lock'), 'lock');
  }
  writeOldItem(first, 'alpha', { metadata: complete('Alpha'), artifacts: { 'a.md': 'alpha text' } });
  writeOldItem(first, 'no-project', { metadata: { summary: 'No project', createdAt: '2025-05-06T07:08:09.000Z', updatedAt: '2025-05-06T07:08:09.000Z' } });
  writeOldItem(first, 'no-updated-at', { metadata: { summary: 'No date', createdAt: '2025-05-06T07:08:09.000Z', projectName: 'example-project' } });
  writeOldItem(first, 'broken-json', { rawMetadata: '{ not json' });
  writeOldItem(second, 'beta', { metadata: complete('Beta'), artifacts: { 'b.md': 'beta text', 'notes.md': 'more' } });
  return { roots: [first, second, third], first, second, third };
}

describe('copying items from old roots', () => {
  it('copies every item folder not yet in the store, from every root', async () => {
    const { roots, first, second } = threeOldRoots();
    const home = path.join(tempDir('new'), 'store');
    const report = await copyItemsFromRoots({ roots, home });

    assert.deepEqual(report.copied, ['alpha', 'broken-json', 'no-project', 'no-updated-at', 'beta']);
    assert.deepEqual(readdirSync(home).sort(), ['alpha', 'beta', 'broken-json', 'no-project', 'no-updated-at']);
    assert.ok(existsSync(path.join(home, 'beta', 'metadata.json')), 'an item of the second root was copied to the store');
    for (const [root, slug] of [[first, 'alpha'], [second, 'beta']] as const) {
      assert.deepEqual(
        Object.values(snapshot(path.join(home, slug))).map((v) => v.replace(/^[\d.]+:/, '')),
        Object.values(snapshot(path.join(root, slug))).map((v) => v.replace(/^[\d.]+:/, ''))
      );
    }
    assert.deepEqual(leftovers(home), []);
  });

  it('skips plain files such as a lock file', async () => {
    const { roots } = threeOldRoots();
    const home = tempDir('store');
    const report = await copyItemsFromRoots({ roots, home });
    assert.ok(!existsSync(path.join(home, 'knowledge.lock')));
    assert.deepEqual(report.skipped, []);
  });

  it('copies an incomplete item unchanged and counts it', async () => {
    const { roots, first } = threeOldRoots();
    const home = tempDir('store');
    const report = await copyItemsFromRoots({ roots, home });
    assert.deepEqual(
      report.incomplete.map((i) => i.slug),
      ['broken-json', 'no-project', 'no-updated-at']
    );
    assert.deepEqual(report.incomplete[2]?.problems, ['updatedAt is missing']);
    for (const slug of ['broken-json', 'no-project', 'no-updated-at']) {
      assert.equal(
        readFileSync(path.join(home, slug, 'metadata.json'), 'utf8'),
        readFileSync(path.join(first, slug, 'metadata.json'), 'utf8'),
        `${slug} was copied byte for byte`
      );
    }
  });

  it('never overwrites a store item changed after the copy, and reports it as newer, not as a conflict', async () => {
    const { roots } = threeOldRoots();
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'alpha', summary: 'Newer alpha', artifacts: [{ name: 'a.md', content: 'newer text' }] });
    const before = snapshot(path.join(home, 'alpha'));

    for (const run of ['first run', 'second run']) {
      const report = await copyItemsFromRoots({ roots, home });
      assert.deepEqual(report.storeNewer, ['alpha'], run);
      assert.deepEqual(report.conflicts, [], run);
      assert.ok(!report.copied.includes('alpha'), run);
    }
    assert.deepEqual(snapshot(path.join(home, 'alpha')), before, 'the item in the store is untouched');
  });

  it('names a conflict when the old copy is newer, as old with other files, or has no date to compare', async () => {
    const { roots } = threeOldRoots();
    const home = tempDir('store');
    const at = (iso: string): KiService => new KiService({ home, now: () => new Date(iso) });
    // The old items are dated 2025-05-06T07:08:09.000Z.
    await at('2024-01-01T00:00:00.000Z').upsertKnowledgeItem({ slug: 'alpha', summary: 'Older alpha', artifacts: [] });
    await at('2025-05-06T07:08:09.000Z').upsertKnowledgeItem({ slug: 'beta', summary: 'Beta, same age', artifacts: [] });
    await at('2030-01-01T00:00:00.000Z').upsertKnowledgeItem({ slug: 'broken-json', summary: 'Old one has no metadata', artifacts: [] });
    await at('2030-01-01T00:00:00.000Z').upsertKnowledgeItem({ slug: 'no-updated-at', summary: 'Old one has no date', artifacts: [] });
    const kept = ['alpha', 'beta', 'broken-json', 'no-updated-at'];
    const before = kept.map((slug) => snapshot(path.join(home, slug)));

    const report = await copyItemsFromRoots({ roots, home });
    assert.deepEqual(report.conflicts, ['alpha', 'broken-json', 'no-updated-at', 'beta']);
    assert.deepEqual(report.storeNewer, []);
    assert.deepEqual(report.copied, ['no-project']);
    assert.deepEqual(
      kept.map((slug) => snapshot(path.join(home, slug))),
      before,
      'the items in the store are untouched'
    );
  });

  it('a second run copies nothing and reports no conflict', async () => {
    const { roots } = threeOldRoots();
    const home = tempDir('store');
    await copyItemsFromRoots({ roots, home });
    const before = snapshot(home);
    const again = await copyItemsFromRoots({ roots, home });
    assert.deepEqual(again.copied, []);
    assert.deepEqual(again.conflicts, []);
    assert.deepEqual(again.present, ['alpha', 'broken-json', 'no-project', 'no-updated-at', 'beta']);
    assert.deepEqual(snapshot(home), before);
  });

  it("ignores Antigravity's timestamps.json, which records when an item was opened, not what it says", async () => {
    const base = tempDir('old');
    const [first, second] = [path.join(base, 'a', 'knowledge'), path.join(base, 'b', 'knowledge')];
    const opened = (at: string): string => JSON.stringify({ created: '2025-05-06T07:08:09Z', accessed: at });
    for (const root of [first, second]) {
      writeOldItem(root, 'alpha', { metadata: complete('Alpha'), artifacts: { 'a.md': 'alpha text' } });
      writeOldItem(root, 'gamma', { metadata: complete('Gamma'), artifacts: { 'g.md': 'gamma text' } });
    }
    writeFileSync(path.join(first, 'alpha', 'timestamps.json'), opened('2025-06-24T09:58:13Z'));
    writeFileSync(path.join(second, 'alpha', 'timestamps.json'), opened('2025-09-11T10:31:44Z'));
    writeFileSync(path.join(second, 'gamma', 'timestamps.json'), opened('2025-09-11T10:31:44Z'));
    // A real difference is still named.
    writeOldItem(second, 'delta', { metadata: complete('Delta'), artifacts: { 'd.md': 'new text' } });
    writeOldItem(first, 'delta', { metadata: complete('Delta'), artifacts: { 'd.md': 'old text' } });
    const home = tempDir('store');
    const report = await copyItemsFromRoots({ roots: [first, second], home });
    assert.deepEqual(report.copied, ['alpha', 'delta', 'gamma']);
    assert.deepEqual(report.present, ['alpha', 'gamma']);
    assert.deepEqual(report.conflicts, ['delta']);
  });

  it('two runs at once leave one complete copy of each item', async () => {
    const { roots, first } = threeOldRoots();
    for (let i = 0; i < 20; i++) {
      writeOldItem(first, `bulk-${i}`, { metadata: complete(`Bulk ${i}`), artifacts: { 'one.md': '1'.repeat(5000), 'two.md': '2'.repeat(5000) } });
    }
    const home = tempDir('store');
    const reports = await Promise.all([1, 2, 3].map(() => copyItemsFromRoots({ roots, home })));

    const expected = [...readdirSync(first), 'beta'].filter((n) => n !== 'knowledge.lock').sort();
    assert.deepEqual(readdirSync(home).sort(), expected);
    for (const slug of expected) {
      const timesCopied = reports.filter((r) => r.copied.includes(slug)).length;
      assert.equal(timesCopied, 1, `${slug} was copied by exactly one run`);
    }
    assert.deepEqual(reports.flatMap((r) => r.conflicts), [], 'a run that lost the race sees an identical item, not a conflict');
    for (let i = 0; i < 20; i++) {
      assert.deepEqual(readdirSync(path.join(home, `bulk-${i}`, 'artifacts')).sort(), ['one.md', 'two.md']);
      assert.equal(readFileSync(path.join(home, `bulk-${i}`, 'artifacts', 'two.md'), 'utf8').length, 5000);
    }
    assert.deepEqual(leftovers(home), []);
  });

  it('leaves the sources untouched', async () => {
    const { roots } = threeOldRoots();
    const before = roots.map((root) => snapshot(root));
    await copyItemsFromRoots({ roots, home: tempDir('store') });
    assert.deepEqual(
      roots.map((root) => snapshot(root)),
      before
    );
  });

  it('passes over a root that does not exist, and a root that is the store itself', async () => {
    const { roots } = threeOldRoots();
    const home = tempDir('store');
    const linkToStore = path.join(tempDir('linked'), 'knowledge');
    symlinkSync(home, linkToStore);
    const missing = path.join(FAKE_HOME, 'never-made', 'knowledge');
    const report = await copyItemsFromRoots({ roots: [missing, linkToStore, home, ...roots], home });
    assert.deepEqual(report.missingRoots, [missing]);
    assert.deepEqual(report.present, []);
    assert.equal(report.copied.length, 5);
  });

  it('creates no store folder when there is no item to copy', async () => {
    const home = path.join(tempDir('new'), 'store');
    const missing = path.join(FAKE_HOME, 'never-made', 'knowledge');
    assert.deepEqual((await copyItemsFromRoots({ roots: [missing], home })).missingRoots, [missing]);
    const noItems = path.join(tempDir('old'), 'knowledge');
    mkdirSync(path.join(noItems, 'Not_A_Slug'), { recursive: true });
    writeFileSync(path.join(noItems, 'knowledge.lock'), 'lock');
    assert.deepEqual((await copyItemsFromRoots({ roots: [noItems], home })).copied, []);
    assert.equal(existsSync(home), false);
  });

  it('does not follow links and does not copy a folder whose name is not a slug', async () => {
    const root = path.join(tempDir('old'), 'knowledge');
    const outside = tempDir('outside');
    writeFileSync(path.join(outside, 'secret.txt'), 'outside');
    writeOldItem(root, 'good', { metadata: complete('Good'), artifacts: { 'a.md': 'a' } });
    writeOldItem(root, 'Bad_Slug', { metadata: complete('Bad') });
    symlinkSync(outside, path.join(root, 'linked-item'));
    symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'good', 'artifacts', 'leak.md'));
    const home = tempDir('store');

    const report = await copyItemsFromRoots({ roots: [root], home });
    assert.deepEqual(report.copied, ['good']);
    assert.deepEqual(readdirSync(home), ['good']);
    assert.deepEqual(readdirSync(path.join(home, 'good', 'artifacts')), ['a.md']);
    assert.deepEqual(
      report.skipped.map((s) => [s.name, s.reason]),
      [
        ['Bad_Slug', 'its name is not a valid slug'],
        ['good/artifacts/leak.md', 'a link, not copied'],
        ['linked-item', 'a link, not followed'],
      ]
    );
    assert.deepEqual((await copyItemsFromRoots({ roots: [root], home })).present, ['good'], 'the skipped link is not a difference');
  });

  it('gives the counts as one line', async () => {
    const { roots } = threeOldRoots();
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'alpha', summary: 'Newer alpha', artifacts: [] });
    await new KiService({ home, now: () => new Date('2024-01-01T00:00:00.000Z') }).upsertKnowledgeItem({ slug: 'beta', summary: 'Older beta', artifacts: [] });
    const line = formatCopyReport(await copyItemsFromRoots({ roots, home }));
    assert.equal(line, 'knowledge-items: copied 3 (3 incomplete), already in the store 0, newer in the store 1, kept both for 1 that differ (beta), skipped 0, removed 0 temp folders');
    assert.ok(!line.includes('\n'));
  });

  it('touched nothing in the home folder but the temp folders of these tests', () => {
    assert.deepEqual(strayHomeEntries(), []);
  });
});
