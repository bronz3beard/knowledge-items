// Approval is for a person. The MCP server offers no approve tool unless it is started with --allow-approve, and the
// command line approves only at a terminal, after the person types the slug.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, metadataOf, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';
import { confirmBySlug } from '../src/confirm.js';

async function withServer<T>(home: string, args: string[], work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER, ...args], env: childEnv(home), cwd: tempDir('project') }));
  try {
    return await work(client);
  } finally {
    await client.close();
  }
}

async function storeWithItem(): Promise<string> {
  const home = tempDir('store');
  await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [] });
  return home;
}

const approvalOnDisk = (home: string): unknown => metadataOf(home, 'x').approval;

describe('the MCP approve tool', () => {
  it('is not offered, and a call to it is refused, unless the server is started with --allow-approve', async () => {
    const home = await storeWithItem();
    await withServer(home, [], async (client) => {
      const names = (await client.listTools()).tools.map((t) => t.name);
      assert.deepEqual(names, ['list_knowledge_items', 'read_knowledge_item', 'create_knowledge_item']);
      const result = (await client.callTool({ name: 'approve_knowledge_item', arguments: { slug: 'x', status: 'human-approved' } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      assert.equal(result.isError, true);
      assert.match(result.content[0]?.text ?? '', /^approve_knowledge_item is not offered by this server: approval is for a person\./);
    });
    assert.equal(approvalOnDisk(home), undefined);
  });

  it('is offered and works with --allow-approve', async () => {
    const home = await storeWithItem();
    await withServer(home, ['--allow-approve'], async (client) => {
      assert.ok((await client.listTools()).tools.some((t) => t.name === 'approve_knowledge_item'));
      const result = (await client.callTool({ name: 'approve_knowledge_item', arguments: { slug: 'x', status: 'human-approved' } })) as { isError?: boolean };
      assert.ok(!result.isError);
    });
    assert.equal((approvalOnDisk(home) as { status: string }).status, 'human-approved');
  });
});

describe('the approve command', () => {
  it('refuses when stdin or stdout is not a terminal, with no flag to get round it, and changes nothing', async () => {
    const home = await storeWithItem();
    for (const extra of [[], ['--yes'], ['--force']]) {
      const result = spawnSync(process.execPath, [BUILT_CLI, 'approve', 'x', '--status', 'human-approved', ...extra], { env: childEnv(home), encoding: 'utf8', input: 'x\n' });
      assert.notEqual(result.status, 0, extra.join(' '));
      if (extra.length === 0) {
        assert.equal(result.status, 1);
        assert.match(result.stderr, /^approve needs a person at a terminal: stdin and stdout must both be a terminal\./);
      }
    }
    assert.equal(approvalOnDisk(home), undefined);
  });

  it('asks for the slug, and goes on only when the person types it', async () => {
    for (const [typed, expected] of [
      ['x\n', true],
      ['  x  \n', true],
      ['y\n', false],
      ['\n', false],
    ] as const) {
      const input = new PassThrough();
      const output = new PassThrough();
      let shown = '';
      output.on('data', (chunk: Buffer) => (shown += chunk.toString()));
      const answer = confirmBySlug({ slug: 'x', status: 'human-approved', input, output });
      input.end(typed);
      assert.equal(await answer, expected, JSON.stringify(typed));
      assert.match(shown, /Type the slug "x" to set its approval to human-approved: /);
    }
  });
});
