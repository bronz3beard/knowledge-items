// Finding items: a query ranks items by where its words occur (slug above tags, tags above summary), ties going
// to the newest; tags filter (every one must match), with the project filter.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, type ListPage, parseJson, tempDir } from './helpers.js';
import { KiService, type UpsertKiInput } from '../src/index.js';

async function store(): Promise<{ home: string; service: KiService }> {
  const home = tempDir('store');
  let t = Date.parse('2026-03-01T00:00:00.000Z');
  const service = new KiService({ home, now: () => new Date((t += 1000)) });
  const items: Array<Omit<UpsertKiInput, 'artifacts'>> = [
    { slug: 'summary-only', summary: 'Notes that mention a Database once', tags: ['misc'], projectName: 'one' },
    { slug: 'tagged', summary: 'Storage notes', tags: ['database', 'ops'], projectName: 'one' },
    { slug: 'database-choice', summary: 'Which one we use', tags: ['architecture'], projectName: 'two' },
    { slug: 'older-database-note', summary: 'Old', tags: ['ops'], projectName: 'two' },
    { slug: 'newer-database-note', summary: 'New', tags: ['ops'], projectName: 'one' },
    { slug: 'unrelated', summary: 'Release steps', tags: ['ops', 'release'], projectName: 'one' },
  ];
  for (const item of items) await service.upsertKnowledgeItem({ ...item, artifacts: [] });
  return { home, service };
}

const slugs = (entries: Array<{ slug: string }>): string[] => entries.map((e) => e.slug);

describe('search and filters', () => {
  it('a query matches slug, tags and summary in any letter case, ranked by weight, ties by newest updatedAt', async () => {
    const { service } = await store();
    assert.deepEqual(slugs(await service.listKnowledgeItems({ query: 'DATABASE' })), ['newer-database-note', 'older-database-note', 'database-choice', 'tagged', 'summary-only']);
    // Two words: an item that holds both ranks above one that holds one.
    assert.deepEqual(slugs(await service.listKnowledgeItems({ query: 'release ops' })), ['unrelated', 'newer-database-note', 'older-database-note', 'tagged']);
    assert.deepEqual(await service.listKnowledgeItems({ query: 'nothing-like-this' }), []);
    const report = await service.listKnowledgeItemsReport({ query: 'database', limit: 2 });
    assert.deepEqual([report.total, report.nextOffset], [5, 2]);
  });

  it('tags: every tag given must be on the item; with a project and a query too', async () => {
    const { service } = await store();
    assert.deepEqual(slugs(await service.listKnowledgeItems({ tags: ['ops'] })), ['newer-database-note', 'older-database-note', 'tagged', 'unrelated']);
    assert.deepEqual(slugs(await service.listKnowledgeItems({ tags: ['ops', 'release'] })), ['unrelated']);
    assert.deepEqual(slugs(await service.listKnowledgeItems({ tags: ['ops'], projectName: 'one' })), ['newer-database-note', 'tagged', 'unrelated']);
    assert.deepEqual(slugs(await service.listKnowledgeItems({ tags: ['ops'], projectName: 'one', query: 'database' })), ['newer-database-note', 'tagged']);
  });

  it('the command line takes --query and --tag; the MCP tool takes query and tags', async () => {
    const { home } = await store();
    const cli = spawnSync(process.execPath, [BUILT_CLI, 'list', '--query', 'database', '--tag', 'ops', '--json'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(cli.status, 0, cli.stderr);
    assert.deepEqual(slugs(parseJson<ListPage>(cli.stdout).items), ['newer-database-note', 'older-database-note', 'tagged']);
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd: tempDir('project') }));
    try {
      const result = (await client.callTool({ name: 'list_knowledge_items', arguments: { query: 'database', tags: ['ops'], projectName: 'two' } })) as { content: Array<{ text: string }> };
      assert.deepEqual(slugs(parseJson<ListPage>(result.content[0]?.text ?? '').items), ['older-database-note']);
    } finally {
      await client.close();
    }
  });
});
