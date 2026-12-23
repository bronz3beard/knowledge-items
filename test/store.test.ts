import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { FAKE_HOME, FIXED_NOW, FIXTURE_STORE, leftovers, readJson, tempDir } from './helpers.js';
import { KiError, KiService, resolveKiHome } from '../src/index.js';


describe('resolveKiHome', () => {
  it('uses KI_HOME when it is set', () => {
    const custom = path.join(FAKE_HOME, 'custom-store');
    assert.equal(resolveKiHome({ KI_HOME: custom }), custom);
  });

  it('defaults to .knowledge-items in the home folder', () => {
    assert.equal(resolveKiHome({}), path.join(FAKE_HOME, '.knowledge-items'));
    assert.equal(resolveKiHome({ KI_HOME: '' }), path.join(FAKE_HOME, '.knowledge-items'));
  });

  it('refuses a KI_HOME that is not an absolute path', () => {
    assert.throws(() => resolveKiHome({ KI_HOME: 'relative/store' }), /KI_HOME must be an absolute path/);
  });

  it('is what the service uses when no folder is given', async () => {
    const custom = tempDir('env-store');
    process.env.KI_HOME = custom;
    try {
      await new KiService().upsertKnowledgeItem({ slug: 'from-env', summary: 's', artifacts: [] });
    } finally {
      delete process.env.KI_HOME;
    }
    assert.ok(existsSync(path.join(custom, 'from-env', 'metadata.json')));
    assert.ok(!existsSync(path.join(FAKE_HOME, '.knowledge-items')));
  });
});

describe('format v1 on disk', () => {
  it('writes <slug>/metadata.json and <slug>/artifacts/*.md, byte for byte like the fixture', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    const artifact = readFileSync(path.join(FIXTURE_STORE, 'release-checklist', 'artifacts', 'checklist.md'), 'utf8');
    await service.upsertKnowledgeItem({
      slug: 'release-checklist',
      summary: 'Steps to run before every release',
      projectName: 'example-project',
      references: ['https://example.com/releases'],
      tags: ['release', 'checklist'],
      artifacts: [{ name: 'checklist.md', content: artifact }],
    });
    assert.deepEqual(readdirSync(home), ['release-checklist']);
    assert.deepEqual(readdirSync(path.join(home, 'release-checklist')).sort(), ['artifacts', 'metadata.json']);
    assert.equal(
      readFileSync(path.join(home, 'release-checklist', 'metadata.json'), 'utf8'),
      readFileSync(path.join(FIXTURE_STORE, 'release-checklist', 'metadata.json'), 'utf8')
    );
    assert.equal(readFileSync(path.join(home, 'release-checklist', 'artifacts', 'checklist.md'), 'utf8'), artifact);
  });

  it('leaves no temp file or folder behind', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'one', summary: 's', artifacts: [{ name: 'a.md', content: 'a' }] });
    await service.upsertKnowledgeItem({ slug: 'one', summary: 's2', artifacts: [{ name: 'b.md', content: 'b' }] });
    await service.setApproval('one', 'draft');
    assert.deepEqual(leftovers(home), []);
    assert.deepEqual(readdirSync(path.join(home, 'one', 'artifacts')).sort(), ['a.md', 'b.md']);
  });

  it('two creates of one new slug at once leave one complete item', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await Promise.all(
      ['a', 'b', 'c', 'd'].map((n) =>
        service.upsertKnowledgeItem({ slug: 'raced', summary: n, artifacts: [{ name: `${n}.md`, content: n }] })
      )
    );
    const item = await service.readKnowledgeItem('raced');
    assert.ok(item);
    assert.deepEqual(item.artifacts.map((a) => a.name).sort(), ['a.md', 'b.md', 'c.md', 'd.md']);
    assert.deepEqual(leftovers(home), []);
  });
});

describe('an update merges', () => {
  it('keeps decision and every other field it was not asked to change', async () => {
    const home = tempDir('store');
    let clock = new Date('2026-01-02T03:04:05.000Z');
    const service = new KiService({ home, now: () => clock });
    await service.upsertKnowledgeItem({
      slug: 'database-choice',
      summary: 'first',
      projectName: 'example-project',
      tags: ['architecture'],
      references: ['ref-1'],
      artifacts: [{ name: 'decision.md', content: 'v1' }],
    });
    await service.setApproval('database-choice', 'human-approved', 'project-lead');

    // Another writer adds fields this library does not know.
    const metadataPath = path.join(home, 'database-choice', 'metadata.json');
    const decision = { answer: 'Use PostgreSQL', by: 'owner', on: '2026-02-03' };
    writeFileSync(metadataPath, JSON.stringify({ ...readJson(metadataPath), decision, somethingElse: { n: 1 } }, null, 2));

    clock = new Date('2026-03-04T05:06:07.000Z');
    const updated = await service.upsertKnowledgeItem({
      slug: 'database-choice',
      summary: 'second',
      artifacts: [{ name: 'decision.md', content: 'v2' }],
    });

    const onDisk = readJson(metadataPath);
    assert.deepEqual(onDisk.decision, decision, 'metadata lost "decision" after upsert');
    assert.deepEqual(onDisk.somethingElse, { n: 1 });
    assert.equal(onDisk.summary, 'second');
    assert.equal(onDisk.createdAt, '2026-01-02T03:04:05.000Z');
    assert.equal(onDisk.updatedAt, '2026-03-04T05:06:07.000Z');
    assert.equal(onDisk.projectName, 'example-project');
    assert.deepEqual(onDisk.tags, ['architecture']);
    assert.deepEqual(onDisk.references, ['ref-1']);
    // The text changed, so the approval is a draft again (see approval-reset.test.ts).
    assert.equal((onDisk.approval as { status: string }).status, 'draft');
    assert.deepEqual(updated.metadata, onDisk);
    assert.equal(readFileSync(path.join(home, 'database-choice', 'artifacts', 'decision.md'), 'utf8'), 'v2');
  });

  it('changes a field when the update names it', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'one', tags: ['a'], artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'two', tags: [], artifacts: [] });
    const onDisk = readJson(path.join(home, 'x', 'metadata.json'));
    assert.equal(onDisk.projectName, 'two');
    assert.deepEqual(onDisk.tags, []);
  });

  it('approving keeps decision too, and replaces the approval record whole', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    const metadataPath = path.join(home, 'x', 'metadata.json');
    writeFileSync(metadataPath, JSON.stringify({ ...readJson(metadataPath), decision: { answer: 'yes' } }, null, 2));
    await service.setApproval('x', 'human-approved', 'first-reviewer');
    await service.setApproval('x', 'rejected');
    const onDisk = readJson(metadataPath);
    assert.deepEqual(onDisk.decision, { answer: 'yes' });
    assert.deepEqual(onDisk.approval, { status: 'rejected', timestamp: '2026-01-02T03:04:05.000Z' });
  });

  it('refuses to write over a metadata.json it cannot read', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    mkdirSync(path.join(home, 'broken'));
    writeFileSync(path.join(home, 'broken', 'metadata.json'), '{ not json');
    await assert.rejects(
      service.upsertKnowledgeItem({ slug: 'broken', summary: 's', artifacts: [] }),
      /metadata\.json of "broken" is not valid JSON/
    );
    assert.equal(readFileSync(path.join(home, 'broken', 'metadata.json'), 'utf8'), '{ not json');
  });
});

describe('slugs are checked', () => {
  const bad = ['../x', 'Bad_Slug', '', '-leading-hyphen', 'a/b', 'a'.repeat(101), '.hidden'];

  for (const slug of bad) {
    it(`refuses ${JSON.stringify(slug.slice(0, 20))} in every call, with a plain message`, async () => {
      const home = tempDir('store');
      const outside = path.join(home, '..', 'x');
      const service = new KiService({ home });
      const plain = (e: unknown): boolean => {
        assert.ok(e instanceof KiError);
        assert.match(e.message, /^Not a valid slug: .*Use lowercase letters, digits and hyphens/);
        return true;
      };
      await assert.rejects(service.upsertKnowledgeItem({ slug, summary: 's', artifacts: [] }), plain);
      await assert.rejects(service.readKnowledgeItem(slug), plain);
      await assert.rejects(service.setApproval(slug, 'draft'), plain);
      await assert.rejects(service.validateKnowledgeItem(slug), plain);
      assert.ok(!existsSync(home) || readdirSync(home).length === 0, 'nothing was written to the store');
      assert.ok(!existsSync(path.join(outside, 'metadata.json')), 'nothing was written outside the store');
    });
  }

  it('accepts the longest and the shortest slug', async () => {
    const service = new KiService({ home: tempDir('store') });
    await service.upsertKnowledgeItem({ slug: '0', summary: 's', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'a'.repeat(100), summary: 's', artifacts: [] });
    assert.equal((await service.listKnowledgeItems()).length, 2);
  });

  it('refuses an artifact name that leaves the artifacts folder', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    for (const name of ['../metadata.json', 'a/b.md', '..', '', 'a\\b.md', 'line\nbreak.md']) {
      await assert.rejects(
        service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name, content: 'c' }] }),
        /^KiError: Not a valid artifact name/
      );
    }
    assert.ok(!existsSync(path.join(home, 'x')));
  });
});

describe('reading', () => {
  it('returns null for an item that is not there, and lists nothing from a store that does not exist', async () => {
    const home = path.join(tempDir('parent'), 'not-made-yet');
    const service = new KiService({ home });
    assert.equal(await service.readKnowledgeItem('missing'), null);
    assert.deepEqual(await service.listKnowledgeItems(), []);
    assert.ok(!existsSync(home), 'reading does not create the store');
  });

  it('lists items sorted, filters by project, and passes over broken ones', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'b-item', summary: 'B', projectName: 'two', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'a-item', summary: 'A', projectName: 'one', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'c-item', summary: 'C', artifacts: [] });
    mkdirSync(path.join(home, 'broken'));
    writeFileSync(path.join(home, 'broken', 'metadata.json'), 'nope');
    writeFileSync(path.join(home, 'knowledge.lock'), '');
    assert.deepEqual(await service.listKnowledgeItems(), [
      { slug: 'a-item', summary: 'A', projectName: 'one' },
      { slug: 'b-item', summary: 'B', projectName: 'two' },
      { slug: 'c-item', summary: 'C', projectName: undefined },
    ]);
    assert.deepEqual(await service.listKnowledgeItems({ projectName: 'two' }), [{ slug: 'b-item', summary: 'B', projectName: 'two' }]);
  });

  it('reads the fixture store as it is', async () => {
    const service = new KiService({ home: FIXTURE_STORE });
    const item = await service.readKnowledgeItem('database-choice');
    assert.ok(item);
    assert.equal(item.metadata.summary, 'Which database the example project uses, and why');
    assert.deepEqual(item.metadata.decision, { answer: 'Use PostgreSQL', by: 'owner', on: '2026-02-03' });
    assert.deepEqual(
      item.artifacts.map((a) => a.name),
      ['decision.md']
    );
  });

  it('does not follow a link placed among the artifacts', async () => {
    const home = tempDir('store');
    const secret = path.join(tempDir('elsewhere'), 'secret.txt');
    writeFileSync(secret, 'outside the store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: 'real.md', content: 'ok' }] });
    symlinkSync(secret, path.join(home, 'x', 'artifacts', 'link.md'));
    const item = await service.readKnowledgeItem('x');
    assert.ok(item);
    assert.deepEqual(item.artifacts, [{ name: 'real.md', content: 'ok' }]);
  });
});

describe('an item folder with no metadata.json', () => {
  it('is reported as that, not as "not found", by read and approve; a create fills it in', async () => {
    const home = tempDir('store');
    mkdirSync(path.join(home, 'half', 'artifacts'), { recursive: true });
    writeFileSync(path.join(home, 'half', 'artifacts', 'notes.md'), 'kept');
    const service = new KiService({ home });
    const noMetadata = /^KiError: Knowledge item "half" has no metadata\.json, so it is not a complete item\. Create it again with the same slug to add one, or delete its folder\.$/;
    await assert.rejects(service.readKnowledgeItem('half'), noMetadata);
    await assert.rejects(service.setApproval('half', 'draft'), noMetadata);
    await service.upsertKnowledgeItem({ slug: 'half', summary: 's', artifacts: [] });
    assert.deepEqual((await service.readKnowledgeItem('half'))?.artifacts, [{ name: 'notes.md', content: 'kept' }]);
  });
});

describe('an item that is a link', () => {
  it('is not listed, read or written', async () => {
    const home = tempDir('store');
    const elsewhere = tempDir('elsewhere');
    await new KiService({ home: elsewhere }).upsertKnowledgeItem({ slug: 'linked', summary: 'outside', artifacts: [] });
    symlinkSync(path.join(elsewhere, 'linked'), path.join(home, 'linked'));
    const service = new KiService({ home });
    const refused = /"linked" is not a regular folder in the store/;
    assert.deepEqual(await service.listKnowledgeItems(), []);
    await assert.rejects(service.readKnowledgeItem('linked'), refused);
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'linked', summary: 'changed', artifacts: [] }), refused);
    await assert.rejects(service.setApproval('linked', 'draft'), refused);
    assert.equal(readJson(path.join(elsewhere, 'linked', 'metadata.json')).summary, 'outside');
    assert.deepEqual((await service.validateKnowledgeItem('linked')).errors, ['the item is a link, not a folder. Replace the link with the folder it points to, or delete the link']);
  });

  it('is counted as passed over by a list, and reported by validate of every item', async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'good', summary: 's', artifacts: [] });
    symlinkSync(tempDir('elsewhere'), path.join(home, 'linked'));
    const service = new KiService({ home });
    assert.deepEqual((await service.listKnowledgeItemsReport()).skipped, ['linked']);
    assert.deepEqual(
      (await service.validateAll()).map((r) => [r.slug, r.errors]),
      [
        ['good', []],
        ['linked', ['the item is a link, not a folder. Replace the link with the folder it points to, or delete the link']],
      ]
    );
  });
});

describe('approving', () => {
  it('sets the status, who and when', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    await service.setApproval('x', 'human-approved', 'project-lead');
    const metadata = readJson(path.join(home, 'x', 'metadata.json'));
    assert.deepEqual(metadata.approval, {
      status: 'human-approved',
      by: 'project-lead',
      timestamp: '2026-01-02T03:04:05.000Z',
      approvedHash: metadata.contentHash,
    });
  });

  it('treats an empty "by" as not given, so a reader that wants a name never sees ""', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    await service.setApproval('x', 'human-approved', '  ');
    const metadata = readJson(path.join(home, 'x', 'metadata.json'));
    assert.deepEqual(metadata.approval, {
      status: 'human-approved',
      timestamp: '2026-01-02T03:04:05.000Z',
      approvedHash: metadata.contentHash,
    });
  });

  it('fails plainly for a missing item or an unknown status', async () => {
    const service = new KiService({ home: tempDir('store') });
    await assert.rejects(service.setApproval('missing', 'draft'), /Knowledge item "missing" was not found/);
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    await assert.rejects(
      // @ts-expect-error: a status outside the three allowed ones
      service.setApproval('x', 'approved'),
      /Not a valid approval status: "approved". Use draft, human-approved or rejected/
    );
  });
});

describe('validating', () => {
  it('passes both fixture items', async () => {
    const service = new KiService({ home: FIXTURE_STORE });
    for (const slug of ['release-checklist', 'database-choice']) {
      const { advice, ...result } = await service.validateKnowledgeItem(slug);
      // database-choice was approved before content hashes: valid, with a warning that its approval is bound to no content.
      const warnings =
        slug === 'database-choice'
          ? ['approval.status is human-approved, but there is no contentHash or approvedHash: it was approved before content hashes, or the hashes were removed. Approve it again to bind the approval to its content']
          : [];
      assert.deepEqual(result, { slug, ok: true, errors: [], warnings });
      // Advice besides: the fixtures are old (due for review), and database-choice was written before content hashes.
      assert.ok(advice.every((line) => /^(not updated in|metadata\.json has no contentHash)/.test(line)), JSON.stringify(advice));
    }
    assert.deepEqual(
      (await service.validateAll()).map((r) => [r.slug, r.ok]),
      [
        ['database-choice', true],
        ['release-checklist', true],
      ]
    );
  });

  it('names what is wrong with a broken item', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    mkdirSync(path.join(home, 'no-metadata'));
    mkdirSync(path.join(home, 'wrong-types', 'artifacts'), { recursive: true });
    writeFileSync(
      path.join(home, 'wrong-types', 'metadata.json'),
      JSON.stringify({ summary: 1, createdAt: 'x', tags: 'a', approval: { status: 'approved' } })
    );
    writeFileSync(path.join(home, 'wrong-types', 'artifacts', 'notes.txt'), 'n');

    const none = await service.validateKnowledgeItem('no-metadata');
    assert.equal(none.ok, false);
    assert.deepEqual(none.errors, ['metadata.json is missing. Create the item again with the same slug to add one, or delete its folder']);

    const wrong = await service.validateKnowledgeItem('wrong-types');
    assert.equal(wrong.ok, false);
    assert.deepEqual(wrong.errors, [
      'summary must be a string',
      'updatedAt is missing',
      'tags must be a list of strings',
      'approval.status must be draft, human-approved or rejected',
    ]);
    assert.deepEqual(wrong.warnings, [
      'createdAt is not an ISO 8601 date and time: it is kept as it is',
      'projectName is not set: it is an optional tag, but a list filtered by project does not show this item and a strict reader may pass over it. Saving the item again from a project folder sets it',
      'artifacts/notes.txt does not end in .md: a reader that takes only .md files will skip it',
    ]);
  });
});
