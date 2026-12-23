// Compatibility with a strict outside reader: a local-model orchestrator that copies a project's items for its
// agents. `strictRead` below restates that reader's rules, so a change to format v1 that would hide items from it
// fails here. The rules:
//   - the store root is listed with readdirSync; each entry is checked with lstat and must be a real folder, not a link;
//   - metadata.json must be a regular file of at most 256 KB holding JSON;
//   - summary, projectName and updatedAt are required strings; tags is an optional list of strings;
//   - the folder name must match ^[a-z0-9][a-z0-9-]{0,99}$;
//   - artifacts must be a real folder; its *.md files must be regular files, at most 50, with no control character
//     in a name;
//   - an approval is kept only when approval.status is "human-approved" (and approval.by, when present, is not empty);
//   - a decision is kept only as { answer, by: "owner", on }.
// It reads nothing else in an item's folder, so `.history/` is invisible to it, and it ignores fields it does not
// know, such as contentHash, approval.approvedHash, approval.note and supersedes.
import assert from 'node:assert/strict';
import { lstatSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { FIXTURE_STORE, readJson, tempDir } from './helpers.js';
import { KiService, SLUG_PATTERN } from '../src/index.js';

const READER_SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_ARTIFACTS = 50;

interface Kept {
  slug: string;
  summary: string;
  projectName: string;
  updatedAt: string;
  tags: string[];
  decision?: { answer: string; by: 'owner'; on: string };
  approval?: { by?: string };
  artifacts: string[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';

function plainFileProblem(file: string, label: string): string | null {
  const st = lstatSync(file);
  if (st.isSymbolicLink()) return `${label} is a link`;
  if (!st.isFile()) return `${label} is not a regular file`;
  if (st.size > MAX_FILE_BYTES) return `${label} is too large`;
  return null;
}

function strictRead(sourceDir: string, project: string): { items: Kept[]; refused: string[] } {
  const items: Kept[] = [];
  const refused: string[] = [];
  for (const name of readdirSync(sourceDir).sort()) {
    const dir = `${sourceDir}/${name}`;
    const st = lstatSync(dir);
    if (st.isSymbolicLink()) {
      refused.push(`${name}: a link, not followed`);
      continue;
    }
    if (!st.isDirectory()) continue;
    const metaPath = `${dir}/metadata.json`;
    if (lstatSync(metaPath, { throwIfNoEntry: false }) === undefined) continue;
    const metaProblem = plainFileProblem(metaPath, `${name}/metadata.json`);
    if (metaProblem !== null) {
      refused.push(metaProblem);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(metaPath, 'utf8'));
    } catch {
      continue;
    }
    if (!isRecord(raw) || raw.projectName !== project) continue;
    const tagsOk = raw.tags === undefined || (Array.isArray(raw.tags) && raw.tags.every(isText));
    if (!isText(raw.summary) || !isText(raw.projectName) || !isText(raw.updatedAt) || !tagsOk) {
      refused.push(`${name}: its metadata.json lacks a field`);
      continue;
    }
    if (!READER_SLUG.test(name)) {
      refused.push(`${name}: not a slug`);
      continue;
    }
    const artDir = `${dir}/artifacts`;
    const art = lstatSync(artDir, { throwIfNoEntry: false });
    let problem: string | null = art === undefined || art.isDirectory() ? null : `${name}/artifacts is not a folder`;
    const mdNames = art?.isDirectory() === true ? readdirSync(artDir).filter((f) => f.endsWith('.md')).sort() : [];
    if (mdNames.length > MAX_ARTIFACTS) problem = `${name}/artifacts has too many .md files`;
    for (const file of problem === null ? mdNames : []) {
      problem = /\p{Cc}/u.test(file) ? `${name}/artifacts has a control character in a name` : plainFileProblem(`${artDir}/${file}`, `${name}/artifacts/${file}`);
      if (problem !== null) break;
    }
    if (problem !== null) {
      refused.push(problem);
      continue;
    }
    const d = raw.decision;
    const decisionOk =
      isRecord(d) && Object.keys(d).sort().join() === 'answer,by,on' && isText(d.answer) && d.answer !== '' && d.by === 'owner' && isText(d.on) && d.on !== '';
    const a = raw.approval;
    const approvalOk = isRecord(a) && isText(a.status) && (a.by === undefined || (isText(a.by) && a.by.length > 0));
    items.push({
      slug: name,
      summary: raw.summary,
      projectName: raw.projectName,
      updatedAt: raw.updatedAt,
      tags: (raw.tags as string[] | undefined) ?? [],
      ...(decisionOk ? { decision: d as Kept['decision'] } : {}),
      ...(approvalOk && a.status === 'human-approved' ? { approval: a.by === undefined ? {} : { by: a.by as string } } : {}),
      artifacts: mdNames,
    });
  }
  return { items, refused };
}

describe('a strict outside reader', () => {
  it('uses the same slug rule as this library', () => {
    assert.equal(SLUG_PATTERN.source, READER_SLUG.source);
  });

  it('keeps both fixture items whole', () => {
    const { items, refused } = strictRead(FIXTURE_STORE, 'example-project');
    assert.deepEqual(refused, []);
    assert.deepEqual(items, [
      {
        slug: 'database-choice',
        summary: 'Which database the example project uses, and why',
        projectName: 'example-project',
        updatedAt: '2026-02-03T04:05:06.000Z',
        tags: ['architecture'],
        decision: { answer: 'Use PostgreSQL', by: 'owner', on: '2026-02-03' },
        approval: { by: 'project-lead' },
        artifacts: ['decision.md'],
      },
      {
        slug: 'release-checklist',
        summary: 'Steps to run before every release',
        projectName: 'example-project',
        updatedAt: '2026-01-02T03:04:05.000Z',
        tags: ['release', 'checklist'],
        artifacts: ['checklist.md'],
      },
    ]);
  });

  it('keeps the approved fixture that has an approval.note, and this library reads it with its note', async () => {
    const approval = (readJson(path.join(FIXTURE_STORE, 'database-choice', 'metadata.json')).approval ?? {}) as Record<string, unknown>;
    assert.equal(approval.note, 'Checked against the load test results', 'the fixture carries a note');
    const kept = strictRead(FIXTURE_STORE, 'example-project').items.find((item) => item.slug === 'database-choice');
    assert.deepEqual(kept?.approval, { by: 'project-lead' });
    const item = await new KiService({ home: FIXTURE_STORE }).readKnowledgeItem('database-choice');
    assert.equal(item?.metadata.approval?.status, 'human-approved');
    assert.equal(item?.metadata.approval?.note, 'Checked against the load test results');
    assert.equal(item?.integrity, undefined);
  });

  it('sees regular folders and files in a store this library wrote, through every kind of write', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({
      slug: 'kept',
      summary: 'A decision',
      projectName: 'example-project',
      tags: ['t'],
      artifacts: [{ name: 'notes.md', content: 'v1' }],
    });
    await service.upsertKnowledgeItem({ slug: 'draft-only', summary: 'Not approved', projectName: 'example-project', artifacts: [] });
    await service.setApproval('draft-only', 'draft');
    await service.upsertKnowledgeItem({ slug: 'other', summary: 'Other project', projectName: 'another-project', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'no-project', summary: 'No project', artifacts: [] });

    // The owner's decision arrives from another writer, then this library updates and approves the item.
    const metadataPath = path.join(home, 'kept', 'metadata.json');
    const decision = { answer: 'Go ahead', by: 'owner', on: '2026-02-03' };
    writeFileSync(metadataPath, JSON.stringify({ ...JSON.parse(readFileSync(metadataPath, 'utf8')), decision }, null, 2));
    await service.upsertKnowledgeItem({ slug: 'kept', summary: 'A decision, revised', artifacts: [{ name: 'notes.md', content: 'v2' }] });
    await service.setApproval('kept', 'human-approved', 'project-lead');
    // Saved again with the same text, it stays approved.
    await service.upsertKnowledgeItem({ slug: 'kept', summary: 'A decision, revised', artifacts: [{ name: 'notes.md', content: 'v2' }] });

    for (const name of readdirSync(home)) {
      const st = lstatSync(path.join(home, name));
      assert.ok(st.isDirectory() && !st.isSymbolicLink(), `${name} is a regular folder`);
      const meta = lstatSync(path.join(home, name, 'metadata.json'));
      assert.ok(meta.isFile() && !meta.isSymbolicLink(), `${name}/metadata.json is a regular file`);
    }

    const { items, refused } = strictRead(home, 'example-project');
    assert.deepEqual(refused, []);
    assert.deepEqual(
      items.map((i) => i.slug),
      ['draft-only', 'kept']
    );
    const kept = items[1];
    assert.ok(kept);
    assert.equal(kept.summary, 'A decision, revised');
    assert.deepEqual(kept.decision, decision);
    assert.deepEqual(kept.approval, { by: 'project-lead' }, 'only "human-approved" is kept as an approval');
    assert.deepEqual(kept.tags, ['t']);
    assert.deepEqual(kept.artifacts, ['notes.md']);
    assert.equal(items[0]?.approval, undefined, 'a draft is not an approval');
  });

  it('sees the same items with every optional addition: contentHash, approvedHash, supersedes and .history', async () => {
    const home = tempDir('store');
    let t = Date.parse('2026-03-01T00:00:00.000Z');
    const service = new KiService({ home, now: () => new Date((t += 1000)) });
    await service.upsertKnowledgeItem({ slug: 'old-way', summary: 'Old', projectName: 'example-project', artifacts: [{ name: 'notes.md', content: 'v1' }] });
    await service.upsertKnowledgeItem({ slug: 'old-way', summary: 'Old, revised', artifacts: [{ name: 'notes.md', content: 'v2' }] });
    await service.setApproval('old-way', 'human-approved', 'project-lead');
    await service.upsertKnowledgeItem({ slug: 'new-way', summary: 'New', projectName: 'example-project', supersedes: ['old-way'], artifacts: [] });
    assert.ok(lstatSync(path.join(home, 'old-way', '.history')).isDirectory(), 'the update kept a version');

    const { items, refused } = strictRead(home, 'example-project');
    assert.deepEqual(refused, []);
    assert.deepEqual(
      items.map((i) => [i.slug, i.summary, i.artifacts, i.approval]),
      [
        ['new-way', 'New', [], undefined],
        ['old-way', 'Old, revised', ['notes.md'], { by: 'project-lead' }],
      ]
    );
  });

  it('reads the store through a link at the root, as readdirSync follows it', async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'kept', summary: 's', projectName: 'example-project', artifacts: [] });
    const link = path.join(tempDir('old-place'), 'knowledge');
    symlinkSync(home, link);
    assert.deepEqual(
      strictRead(link, 'example-project').items.map((i) => i.slug),
      ['kept']
    );
  });

  it('would refuse an item that is itself a link, which is why this library never writes one', async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'kept', summary: 's', projectName: 'example-project', artifacts: [] });
    const moved = path.join(tempDir('elsewhere'), 'kept');
    renameSync(path.join(home, 'kept'), moved);
    symlinkSync(moved, path.join(home, 'kept'));
    assert.deepEqual(strictRead(home, 'example-project'), { items: [], refused: ['kept: a link, not followed'] });
  });
});
