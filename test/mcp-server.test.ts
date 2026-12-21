import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_MCP_SERVER, childEnv, strayHomeEntries, tempDir } from './helpers.js';

interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
}

describe('the MCP server over stdio', () => {
  const home = path.join(tempDir('mcp'), 'store');
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> =>
    (await client.callTool({ name, arguments: args })) as ToolResult;

  before(async () => {
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home) }));
  });
  after(async () => {
    await client.close();
  });

  it('offers exactly the four tools, each with an input schema', async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name),
      ['list_knowledge_items', 'read_knowledge_item', 'create_knowledge_item', 'approve_knowledge_item']
    );
    const required = Object.fromEntries(tools.map((t) => [t.name, t.inputSchema.required ?? []]));
    assert.deepEqual(required, {
      list_knowledge_items: [],
      read_knowledge_item: ['slug'],
      create_knowledge_item: ['slug', 'summary', 'artifacts'],
      approve_knowledge_item: ['slug', 'status'],
    });
  });

  it('names itself and its version', () => {
    const pkg = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', '..', 'package.json'), 'utf8'));
    assert.deepEqual(client.getServerVersion(), { name: 'knowledge-items', version: pkg.version });
  });

  it('creates an item in the store, then lists, approves and reads it', async () => {
    const created = await call('create_knowledge_item', {
      slug: 'mcp-item',
      summary: 'Made over MCP',
      projectName: 'example-project',
      tags: ['t'],
      artifacts: [{ name: 'notes.md', content: 'hello' }],
    });
    assert.ok(!created.isError, created.content[0]?.text);
    assert.equal(created.content[0]?.text, 'Successfully created/updated knowledge item: mcp-item (Project: example-project)');
    assert.equal(readFileSync(path.join(home, 'mcp-item', 'artifacts', 'notes.md'), 'utf8'), 'hello');

    const listed = await call('list_knowledge_items', {});
    assert.deepEqual(JSON.parse(listed.content[0]?.text ?? ''), [{ slug: 'mcp-item', summary: 'Made over MCP', projectName: 'example-project' }]);
    assert.deepEqual(JSON.parse((await call('list_knowledge_items', { projectName: 'other' })).content[0]?.text ?? ''), []);

    const approved = await call('approve_knowledge_item', { slug: 'mcp-item', status: 'human-approved', by: 'project-lead' });
    assert.equal(approved.content[0]?.text, "Successfully updated approval status for 'mcp-item' to 'human-approved'.");
    const onDisk = JSON.parse(readFileSync(path.join(home, 'mcp-item', 'metadata.json'), 'utf8'));
    assert.equal(onDisk.approval.status, 'human-approved');
    assert.equal(onDisk.approval.by, 'project-lead');

    const read = await call('read_knowledge_item', { slug: 'mcp-item' });
    assert.ok(!read.isError);
    const text = read.content[0]?.text ?? '';
    assert.match(text, /^# mcp-item\n\nSummary: Made over MCP\nProject: example-project\nCreated: .+\nUpdated: .+\n/);
    assert.match(text, /Approval: human-approved by project-lead\n/);
    assert.match(text, /## Artifacts\n\n### notes\.md\n\n```\nhello\n```\n/);
  });

  it('answers a bad slug, a missing item and bad input with a plain error, and stays up', async () => {
    for (const slug of ['../x', 'Bad_Slug']) {
      for (const [tool, args] of [
        ['read_knowledge_item', { slug }],
        ['create_knowledge_item', { slug, summary: 's', artifacts: [] }],
        ['approve_knowledge_item', { slug, status: 'draft' }],
      ] as const) {
        const result = await call(tool, args);
        assert.equal(result.isError, true, `${tool} ${slug}`);
        assert.match(result.content[0]?.text ?? '', /Not a valid slug: /);
      }
    }
    const missing = await call('read_knowledge_item', { slug: 'missing' });
    assert.equal(missing.isError, true);
    assert.equal(missing.content[0]?.text, 'Knowledge item "missing" was not found.');

    const noArtifacts = await call('create_knowledge_item', { slug: 'x', summary: 's' });
    assert.equal(noArtifacts.isError, true);
    assert.match(noArtifacts.content[0]?.text ?? '', /artifacts must be a list/);

    const unknown = await call('delete_knowledge_item', { slug: 'mcp-item' });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content[0]?.text ?? '', /Unknown tool: delete_knowledge_item/);

    assert.ok(!(await call('list_knowledge_items', {})).isError, 'the server still answers');
  });

  it('touched nothing in the home folder but the temp folders of these tests', () => {
    assert.deepEqual(strayHomeEntries(), []);
  });
});
