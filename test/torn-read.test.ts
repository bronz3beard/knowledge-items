// A read takes no lock, so it can land in the middle of an update, or on what a killed update left; and another
// writer may change an item without updating contentHash. A read checks the content against contentHash, tries again
// for a short while, then returns the item marked integrity "mismatch": readable, never approved, with a warning.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, parseJson, readJson, tempDir, toolTexts } from './helpers.js';
import { KiService, formatKnowledgeItem } from '../src/index.js';

function ticking(): () => Date {
  let t = Date.parse('2026-03-01T00:00:00.000Z');
  return () => new Date((t += 1000));
}

describe('a read that sees content not matching contentHash', () => {
  it('tries again, and returns the item once the writer has finished', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    const file = path.join(home, 'x', 'artifacts', 'a.md');
    // As a writer would mid-update: the artifact is new, metadata.json is not yet.
    writeFileSync(file, 'A, half-way');
    const reading = service.readKnowledgeItem('x');
    setTimeout(() => writeFileSync(file, 'A'), 30);
    assert.deepEqual((await reading)?.artifacts, [{ name: 'a.md', content: 'A' }]);
  });

  it('after a short bounded wait, returns the item marked integrity "mismatch", never as approved, and rewrites nothing', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, now: ticking() });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'two', artifacts: [{ name: 'a.md', content: 'B' }] });
    await service.setApproval('x', 'human-approved', 'lead');
    // What a killed update, or another writer that keeps the old contentHash, leaves: new text, old metadata.json.
    writeFileSync(path.join(home, 'x', 'artifacts', 'a.md'), 'C');
    const metadataText = readFileSync(path.join(home, 'x', 'metadata.json'), 'utf8');
    const started = Date.now();
    const item = await service.readKnowledgeItem('x');
    const waited = Date.now() - started;
    assert.ok(waited >= 300 && waited < 3000, `waited ${waited} ms`);
    assert.equal(item?.integrity, 'mismatch');
    assert.deepEqual(item?.artifacts, [{ name: 'a.md', content: 'C' }]);
    assert.equal(item?.approvalStale, true, 'not treated as approved');
    assert.equal(readFileSync(path.join(home, 'x', 'metadata.json'), 'utf8'), metadataText);
    assert.ok(item !== null);
    assert.ok(
      formatKnowledgeItem(item).includes(
        '\nWarning: changed outside knowledge-items, or an update was cut short; run validate; "knowledge-items restore x <version>" brings back the last good version (validate names it).\n'
      )
    );
  });

  it('an approval of such an item is refused; validate reports it; an update records the content again', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    const metadataFile = path.join(home, 'x', 'metadata.json');
    writeFileSync(metadataFile, JSON.stringify({ ...readJson(metadataFile), summary: 'changed' }, null, 2));
    await assert.rejects(service.setApproval('x', 'human-approved', 'lead'), /^KiError: "x" was not changed: its summary or artifacts do not match its contentHash/);
    const result = await service.validateKnowledgeItem('x');
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => /^the summary or artifacts do not match contentHash: an update was stopped half-way, or a file was changed by hand\. There is no saved version to restore\./.test(e)), JSON.stringify(result.errors));
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'changed', artifacts: [] });
    assert.equal((await service.readKnowledgeItem('x'))?.integrity, undefined);
    assert.equal((await service.validateKnowledgeItem('x')).ok, true);
  });

  it('a list looks again too, so an update that finishes within the wait is not marked', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    const file = path.join(home, 'x', 'artifacts', 'a.md');
    writeFileSync(file, 'half-way');
    const writerDone = setTimeout(() => writeFileSync(file, 'A'), 60);
    try {
      assert.deepEqual(await service.listKnowledgeItems(), [{ slug: 'x', summary: 'one', projectName: 'p' }]);
    } finally {
      clearTimeout(writerDone);
    }
  });

  it('list carries the marker; the command line and the MCP server each warn in one line', async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 'one', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    writeFileSync(path.join(home, 'x', 'artifacts', 'a.md'), 'edited by hand');
    assert.deepEqual(await new KiService({ home }).listKnowledgeItems(), [{ slug: 'x', summary: 'one', projectName: 'p', integrity: 'mismatch' }]);
    const WARNING = 'Warning: changed outside knowledge-items, or an update was cut short; run validate; "knowledge-items restore x <version>" brings back the last good version (validate names it).';
    const read = spawnSync(process.execPath, [BUILT_CLI, 'read', 'x'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(read.status, 0, read.stderr);
    assert.equal(read.stdout.split('\n').filter((l) => l.startsWith('Warning:')).length, 1);
    assert.ok(read.stdout.includes(`\n${WARNING}\n`));
    const list = spawnSync(process.execPath, [BUILT_CLI, 'list'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(list.stderr, '1 item was changed outside knowledge-items, or an update was cut short: x. Run validate.\n');
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd: tempDir('project') }));
    try {
      const text = toolTexts(await client.callTool({ name: 'read_knowledge_item', arguments: { slug: 'x' } }));
      assert.ok(text[0]?.includes(`\n${WARNING}\n`));
      const listed = toolTexts(await client.callTool({ name: 'list_knowledge_items', arguments: {} }));
      assert.equal(parseJson<{ items: Array<{ integrity?: string }> }>(listed[0] ?? '').items[0]?.integrity, 'mismatch');
      assert.equal(listed[1], '1 item was changed outside knowledge-items, or an update was cut short: x. A person can check it with the validate command of the knowledge-items command line.');
    } finally {
      await client.close();
    }
  });
});
