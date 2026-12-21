// Most users have no store folder and no items, and may never have any. Every call must work then, say so plainly
// where a person reads it, and create nothing.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, tempDir } from './helpers.js';

function run(home: string, args: string[]): { code: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

const noStoreLine = (home: string): string => `No knowledge items yet. The store folder ${home} does not exist; it is made on the first create.\n`;

describe('the command with no store folder', () => {
  it('list prints nothing, says why on stderr, exits 0 and creates nothing', () => {
    const home = path.join(tempDir('none'), 'store');
    for (const args of [['list'], ['list', '--project', 'example-project']]) {
      assert.deepEqual(run(home, args), { code: 0, out: '', err: noStoreLine(home) });
    }
    assert.deepEqual(run(home, ['list', '--json']), { code: 0, out: '[]\n', err: noStoreLine(home) });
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

describe('the MCP server with no store folder', () => {
  it('lists no items, with no error, and creates nothing', async () => {
    const home = path.join(tempDir('none'), 'store');
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd: tempDir('project') }));
    try {
      const listed = await client.callTool({ name: 'list_knowledge_items', arguments: {} });
      assert.deepEqual(listed, { content: [{ type: 'text', text: '[]' }], isError: false });
    } finally {
      await client.close();
    }
    assert.equal(existsSync(home), false);
  });
});
