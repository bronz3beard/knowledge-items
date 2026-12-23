// Most users have no store folder and no items, and may never have any. Every call must work then, say so plainly
// where a person reads it, and create nothing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, strayHomeEntries, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

function run(home: string, args: string[]): { code: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const noStoreText = (home: string): string => `No knowledge items yet. The store folder ${home} does not exist; the first create makes it, if that folder can be made.`;
const noStoreLine = (home: string): string => `${noStoreText(home)}\n`;
const NOT_FOUND = 'Knowledge item "x" was not found (the store folder does not exist yet).';

/** The first text of an empty list over MCP. */
const EMPTY_PAGE = '{\n  "items": [],\n  "total": 0,\n  "nextOffset": null\n}';

describe('the command with no store folder', () => {
  it('list prints nothing, says why on stderr, exits 0 and creates nothing', () => {
    const home = path.join(tempDir('none'), 'store');
    for (const args of [['list'], ['list', '--project', 'example-project']]) {
      assert.deepEqual(run(home, args), { code: 0, out: '', err: noStoreLine(home) });
    }
    assert.deepEqual(run(home, ['list', '--json']), { code: 0, out: '{\n  "items": [],\n  "total": 0,\n  "nextOffset": null\n}\n', err: noStoreLine(home) });
    assert.equal(existsSync(home), false);
  });

  it('validate of every item prints nothing, says why on stderr, exits 0 and creates nothing', () => {
    const home = path.join(tempDir('none'), 'store');
    assert.deepEqual(run(home, ['validate']), { code: 0, out: '', err: noStoreLine(home) });
    assert.deepEqual(run(home, ['validate', '--json']), { code: 0, out: '[]\n', err: noStoreLine(home) });
    assert.equal(existsSync(home), false);
  });

  it('an empty store folder lists nothing and says nothing', () => {
    const home = tempDir('empty');
    assert.deepEqual(run(home, ['list']), { code: 0, out: '', err: '' });
    assert.deepEqual(run(home, ['validate']), { code: 0, out: '', err: '' });
  });
});

describe('every call with no store folder', () => {
  it('the library reads nothing, refuses approve and validate of an item as "not found" with no store folder, and creates nothing', async () => {
    const home = path.join(tempDir('none'), 'store');
    const service = new KiService({ home });
    assert.deepEqual(await service.listKnowledgeItemsReport(), { items: [], skipped: [], total: 0, nextOffset: null });
    assert.equal(await service.readKnowledgeItem('x'), null);
    assert.deepEqual(await service.validateAll(), []);
    await assert.rejects(service.validateKnowledgeItem('x'), { name: 'KiError', message: NOT_FOUND });
    await assert.rejects(service.setApproval('x', 'human-approved', 'a-person'), { name: 'KiError', message: NOT_FOUND });
    assert.equal(existsSync(home), false);
  });

  it('the command exits 1 with "not found" and no store folder for read, approve and validate of an item, and creates nothing', () => {
    const home = path.join(tempDir('none'), 'store');
    const notFound = { code: 1, out: '', err: `${NOT_FOUND}\n` };
    assert.deepEqual(run(home, ['read', 'x']), notFound);
    // approve refuses first, without a terminal, before it looks at the store (approve-gate.test.ts).
    assert.deepEqual(run(home, ['validate', 'x']), notFound);
    assert.equal(existsSync(home), false);
  });

  it('the first create makes the store folder', () => {
    const home = path.join(tempDir('none'), 'store');
    assert.equal(run(home, ['create', 'first-item', '--summary', 'First']).code, 0);
    assert.deepEqual(readdirSync(home), ['first-item']);
  });
});

describe('the MCP server with no store folder', () => {
  it('lists no items as JSON, says why in a second text, with no error, and creates nothing', async () => {
    const home = path.join(tempDir('none'), 'store');
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd: tempDir('project') }));
    try {
      const listed = await client.callTool({ name: 'list_knowledge_items', arguments: {} });
      assert.deepEqual(listed, {
        content: [
          { type: 'text', text: EMPTY_PAGE },
          // The MCP text names KI_HOME, not the path (mcp-no-path.test.ts).
          { type: 'text', text: noStoreText('(KI_HOME)') },
        ],
        isError: false,
      });
      const read = await client.callTool({ name: 'read_knowledge_item', arguments: { slug: 'x' } });
      assert.deepEqual(read, { content: [{ type: 'text', text: NOT_FOUND }], isError: true });
      // An empty store folder: the list alone.
      mkdirSync(home);
      const empty = await client.callTool({ name: 'list_knowledge_items', arguments: {} });
      assert.deepEqual(empty, { content: [{ type: 'text', text: EMPTY_PAGE }], isError: false });
      rmdirSync(home);
    } finally {
      await client.close();
    }
    assert.equal(existsSync(home), false);
  });

  it('touched nothing in the home folder but the temp folders of these tests', () => {
    assert.deepEqual(strayHomeEntries(), []);
  });
});
