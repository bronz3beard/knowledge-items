// Size limits of the MCP server: what it refuses with a plain tool error, and what it says when the transport gives up.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_MCP_SERVER, PACKAGE_ROOT, childEnv, tempDir } from './helpers.js';

interface ToolResult {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
}

describe('the MCP server and size', () => {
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

  it('refuses an artifact over 256 KB with a plain error, and writes nothing', async () => {
    const result = await call('create_knowledge_item', { slug: 'big', summary: 's', artifacts: [{ name: 'big.md', content: 'x'.repeat(256 * 1024 + 1) }] });
    assert.equal(result.isError, true);
    assert.equal(result.content[0]?.text, 'The artifact "big.md" is larger than 256 KB. Split it into smaller files.');
    assert.ok(!existsSync(path.join(home, 'big')));
  });

  it('refuses a summary over 2,000 characters with a plain error', async () => {
    const result = await call('create_knowledge_item', { slug: 'wordy', summary: 'x'.repeat(2001), artifacts: [] });
    assert.equal(result.isError, true);
    assert.equal(result.content[0]?.text, 'The summary is longer than 2,000 characters. Keep it short and put the text in an artifact.');
  });

  it('counts the summary in characters: 1,001 emoji pass, 2,001 do not', async () => {
    const emoji = String.fromCodePoint(0x1f600);
    const fits = await call('create_knowledge_item', { slug: 'emoji', summary: emoji.repeat(1001), artifacts: [] });
    assert.ok(!fits.isError, fits.content[0]?.text);
    const tooLong = await call('create_knowledge_item', { slug: 'emoji', summary: emoji.repeat(2001), artifacts: [] });
    assert.equal(tooLong.isError, true);
  });

  it('accepts an artifact of exactly 256 KB', async () => {
    const result = await call('create_knowledge_item', { slug: 'fits', summary: 's', artifacts: [{ name: 'fits.md', content: 'x'.repeat(256 * 1024) }] });
    assert.ok(!result.isError, result.content[0]?.text);
  });

  it('stores an artifact whose name does not end in .md, as its description says', async () => {
    const { tools } = await client.listTools();
    const create = tools.find((t) => t.name === 'create_knowledge_item');
    const text = JSON.stringify(create);
    assert.match(text, /Other names are stored too, but a reader that takes only \.md files skips them/);
    const result = await call('create_knowledge_item', { slug: 'other-name', summary: 's', artifacts: [{ name: 'notes.txt', content: 'n' }] });
    assert.ok(!result.isError, result.content[0]?.text);
    assert.equal(readFileSync(path.join(home, 'other-name', 'artifacts', 'notes.txt'), 'utf8'), 'n');
  });

  it('states the limits in the tool descriptions and the README', async () => {
    const { tools } = await client.listTools();
    const create = JSON.stringify(tools.find((t) => t.name === 'create_knowledge_item'));
    assert.match(create, /at most 256 KB/);
    assert.match(create, /at most 2,000 characters/);
    assert.match(create, /under 10 MB/);
    const readme = readFileSync(path.join(PACKAGE_ROOT, 'README.md'), 'utf8');
    assert.match(readme, /256 KB/);
    assert.match(readme, /10 MB/);
  });
});

describe('a request line over 10 MB', () => {
  it('ends the server with one plain line on stderr and a non-zero exit code', async () => {
    const child = spawn(process.execPath, [BUILT_MCP_SERVER], { env: childEnv(tempDir('mcp')), stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdin.on('error', () => undefined);
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    const chunk = 'x'.repeat(1024 * 1024);
    for (let i = 0; i < 11 && child.stdin.writable; i++) child.stdin.write(chunk);
    const code = await Promise.race([exited, new Promise<string>((resolve) => setTimeout(() => resolve('still running'), 5000))]);
    child.kill();
    assert.notEqual(code, 'still running', 'the server did not exit');
    assert.notEqual(code, 0);
    assert.equal(stderr, 'knowledge-items: a request was larger than 10 MB, so the connection was closed. Send smaller artifacts.\n');
  });

  it('a normal end of input still exits with 0 and says nothing', async () => {
    const child = spawn(process.execPath, [BUILT_MCP_SERVER], { env: childEnv(tempDir('mcp')), stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
    child.stdin.end();
    assert.equal(await exited, 0);
    assert.equal(stderr, '');
  });
});
