// History: before an update replaces an item, the previous version is kept in <slug>/.history/<version>/, the last
// five of them. A restore puts one back as a draft, under the item's lock.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, childEnv, leftovers, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';
import { acquireLock } from '../src/lock.js';

/** A clock that moves on one second at each call. */
function ticking(): () => Date {
  let t = Date.parse('2026-03-01T00:00:00.000Z');
  return () => new Date((t += 1000));
}

const run = (home: string, args: string[]): { code: number | null; out: string; err: string } => {
  const result = spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
};

describe('history', () => {
  it('keeps the previous version of each update, the last five, and readers and lists ignore it', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: ticking() });
    for (let n = 1; n <= 8; n++) await service.upsertKnowledgeItem({ slug: 'x', summary: `v${n}`, projectName: 'p', artifacts: [{ name: 'a.md', content: `A${n}` }] });
    const versions = await service.listHistory('x');
    assert.equal(versions.length, 5);
    // Newest first: the version before v8 is v7.
    assert.deepEqual(versions.map((v) => v.summary), ['v7', 'v6', 'v5', 'v4', 'v3']);
    const newest = versions[0]!.version;
    assert.equal(readFileSync(path.join(home, 'x', '.history', newest, 'artifacts', 'a.md'), 'utf8'), 'A7');
    assert.equal(readdirSync(path.join(home, 'x', '.history')).length, 5);

    const item = await service.readKnowledgeItem('x');
    assert.deepEqual(item?.artifacts, [{ name: 'a.md', content: 'A8' }]);
    assert.deepEqual((await service.listKnowledgeItems()).map((e) => e.slug), ['x']);
    assert.equal((await service.validateKnowledgeItem('x')).ok, true);
    assert.deepEqual(leftovers(home), []);
  });

  it('a restore puts the version back as a draft, removes artifacts the version did not have, and keeps the replaced one', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: ticking() });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'first', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A1' }] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'second', artifacts: [{ name: 'a.md', content: 'A2' }, { name: 'b.md', content: 'B2' }] });
    await service.setApproval('x', 'human-approved', 'lead');
    const [first] = await service.listHistory('x');
    assert.equal(first?.summary, 'first');

    await service.restoreKnowledgeItem('x', first.version);
    const item = await service.readKnowledgeItem('x');
    assert.equal(item?.metadata.summary, 'first');
    assert.deepEqual(item?.artifacts, [{ name: 'a.md', content: 'A1' }]);
    assert.equal(item?.metadata.approval?.status, 'draft');
    assert.equal((await service.validateKnowledgeItem('x')).ok, true);
    assert.deepEqual((await service.listHistory('x')).map((v) => v.summary), ['second', 'first']);
  });

  it('a restore refuses a version that is not there, and waits for the item lock like any write', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: ticking(), lock: { waitMs: 200 } });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'first', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'second', artifacts: [] });
    await assert.rejects(service.restoreKnowledgeItem('x', '../y'), { name: 'KiError', message: /^"x" has no saved version "\.\.\/y"\./ });
    const [version] = await service.listHistory('x');
    const release = await acquireLock({ home, slug: 'x' });
    try {
      await assert.rejects(service.restoreKnowledgeItem('x', version!.version), /"x" was not written: its lock folder was not free/);
    } finally {
      await release();
    }
    assert.equal((await service.readKnowledgeItem('x'))?.metadata.summary, 'second');
  });

  it('a restore refuses a saved metadata.json that is a link, as a read does', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: ticking() });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'first', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'second', artifacts: [] });
    const [first] = await service.listHistory('x');
    assert.ok(first !== undefined);
    const saved = path.join(home, 'x', '.history', first.version, 'metadata.json');
    const elsewhere = path.join(tempDir('elsewhere'), 'metadata.json');
    writeFileSync(elsewhere, readFileSync(saved, 'utf8').replace('first', 'from outside'));
    rmSync(saved);
    symlinkSync(elsewhere, saved);
    await assert.rejects(service.restoreKnowledgeItem('x', first.version), {
      name: 'KiError',
      message: `Version "${first.version}" of "x" cannot be restored: its metadata.json is not a regular file (a link is not followed).`,
    });
    assert.equal((await service.readKnowledgeItem('x'))?.metadata.summary, 'second');
  });

  it('the command line lists the versions and restores one', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: ticking() });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'first', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'second', artifacts: [] });
    const listed = run(home, ['history', 'x', '--json']);
    assert.equal(listed.code, 0, listed.err);
    const versions = JSON.parse(listed.out) as Array<{ version: string; summary: string }>;
    assert.deepEqual(versions.map((v) => v.summary), ['first']);
    assert.match(run(home, ['history', 'x']).out, new RegExp(`^${versions[0]!.version}\\t.+\\tfirst\\n$`));
    const restored = run(home, ['restore', 'x', versions[0]!.version]);
    assert.equal(restored.code, 0, restored.err);
    assert.match(restored.out, /^Restored x to version .+\. Its approval is now draft\.\n$/);
    assert.equal((await service.readKnowledgeItem('x'))?.metadata.summary, 'first');
    assert.equal(run(home, ['history', 'missing']).code, 1);
    assert.ok(!existsSync(path.join(home, 'x', '.history', '.tmp')));
  });
});
