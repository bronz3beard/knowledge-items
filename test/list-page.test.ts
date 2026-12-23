// A list returns one page: limit (default 50, at most 200) and offset, with the total and the next offset.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, type ListPage, parseJson, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

async function storeOf(count: number): Promise<string> {
  const home = tempDir('store');
  const service = new KiService({ home });
  for (let n = 0; n < count; n++) await service.upsertKnowledgeItem({ slug: `item-${String(n).padStart(3, '0')}`, summary: `number ${n}`, projectName: 'p', artifacts: [] });
  return home;
}

describe('list pages', () => {
  it('the library: 50 by default, then the next page from nextOffset, null at the end', async () => {
    const service = new KiService({ home: await storeOf(60) });
    const first = await service.listKnowledgeItemsReport();
    assert.equal(first.items.length, 50);
    assert.equal(first.total, 60);
    assert.equal(first.nextOffset, 50);
    const second = await service.listKnowledgeItemsReport({ offset: first.nextOffset });
    assert.deepEqual(second.items.map((i) => i.slug), Array.from({ length: 10 }, (_, n) => `item-${String(50 + n).padStart(3, '0')}`));
    assert.equal(second.nextOffset, null);
    const small = await service.listKnowledgeItemsReport({ limit: 7, offset: 56 });
    assert.deepEqual([small.items.length, small.total, small.nextOffset], [4, 60, null]);
    assert.equal((await service.listKnowledgeItems({ limit: 200 })).length, 60);
  });

  it('refuses a limit that is not 1 to 200, and an offset that is not a whole number of 0 or more', async () => {
    const service = new KiService({ home: tempDir('store') });
    for (const limit of [0, 201, 1.5, -1]) await assert.rejects(service.listKnowledgeItemsReport({ limit }), { name: 'KiError', message: 'limit must be a whole number from 1 to 200.' });
    for (const offset of [-1, 0.5]) await assert.rejects(service.listKnowledgeItemsReport({ offset }), { name: 'KiError', message: 'offset must be a whole number of 0 or more.' });
  });

  it('the command line: --limit and --offset; --json carries total and nextOffset; the text form says how to get more', async () => {
    const home = await storeOf(3);
    const json = spawnSync(process.execPath, [BUILT_CLI, 'list', '--limit', '2', '--json'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(json.status, 0, json.stderr);
    const page = parseJson<ListPage>(json.stdout);
    assert.deepEqual([page.items.length, page.total, page.nextOffset], [2, 3, 2]);
    const text = spawnSync(process.execPath, [BUILT_CLI, 'list', '--limit', '2'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(text.stdout.trimEnd().split('\n').length, 2);
    assert.equal(text.stderr, 'Showing 1 to 2 of 3 items. For more, add --offset 2.\n');
    const bad = spawnSync(process.execPath, [BUILT_CLI, 'list', '--limit', 'ten'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(bad.status, 2);
  });

  it('the MCP list tool: limit and offset, and the result carries total and nextOffset', async () => {
    const home = await storeOf(3);
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd: tempDir('project') }));
    try {
      const result = (await client.callTool({ name: 'list_knowledge_items', arguments: { limit: 2, offset: 1 } })) as { content: Array<{ text: string }> };
      const page = parseJson<ListPage>(result.content[0]?.text ?? '');
      assert.deepEqual(page.items.map((i) => i.slug), ['item-001', 'item-002']);
      assert.deepEqual([page.total, page.nextOffset], [3, null]);
      const tooMany = (await client.callTool({ name: 'list_knowledge_items', arguments: { limit: 500 } })) as { isError?: boolean; content: Array<{ text: string }> };
      assert.equal(tooMany.isError, true);
      assert.equal(tooMany.content[0]?.text, 'limit must be a whole number from 1 to 200.');
    } finally {
      await client.close();
    }
  });
});
