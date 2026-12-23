// The project name is worked out from a folder, never asked for: the nearest package.json with a name, going up
// from the folder, else the folder's own name.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ListRootsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { BUILT_CLI, BUILT_MCP_SERVER, FAKE_HOME, childEnv, tempDir } from './helpers.js';
import { deriveProjectName } from '../src/project.js';

/** A folder `work/app/src/deep` with a named package.json in `app`, and a folder `work/plain/inner` with none. */
function folders(): { deep: string; plainInner: string; unnamed: string } {
  const work = tempDir('work');
  const deep = path.join(work, 'app', 'src', 'deep');
  mkdirSync(deep, { recursive: true });
  writeFileSync(path.join(work, 'app', 'package.json'), JSON.stringify({ name: '@scope/app-name' }));
  const plainInner = path.join(work, 'plain', 'inner');
  mkdirSync(plainInner, { recursive: true });
  // A package.json without a name, and one that is not JSON, are passed over on the way up.
  const unnamed = path.join(work, 'app', 'tools', 'broken');
  mkdirSync(unnamed, { recursive: true });
  writeFileSync(path.join(work, 'app', 'tools', 'package.json'), JSON.stringify({ private: true }));
  writeFileSync(path.join(unnamed, 'package.json'), '{');
  return { deep, plainInner, unnamed };
}
const projectOf = (home: string, slug: string): unknown => (JSON.parse(readFileSync(path.join(home, slug, 'metadata.json'), 'utf8')) as { projectName?: unknown }).projectName;

describe('the project name of a folder', () => {
  it('is the name in the nearest package.json that has one, going up; else the name of the folder itself', async () => {
    const { deep, plainInner, unnamed } = folders();
    assert.equal(await deriveProjectName(deep), '@scope/app-name');
    assert.equal(await deriveProjectName(path.dirname(path.dirname(deep))), '@scope/app-name');
    assert.equal(await deriveProjectName(unnamed), '@scope/app-name');
    assert.equal(await deriveProjectName(plainInner), 'inner');
    assert.equal(await deriveProjectName(path.parse(plainInner).root), undefined);
  });

  it('none for the home folder, whose name is often the user name; a folder directly in it keeps its own name', async () => {
    assert.equal(await deriveProjectName(FAKE_HOME), undefined);
    const project = tempDir('project');
    assert.equal(await deriveProjectName(project), path.basename(project));
  });
});

describe('the command line', () => {
  const run = (home: string, cwd: string, args: string[]): { code: number | null; err: string } => {
    const result = spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), cwd, encoding: 'utf8' });
    return { code: result.status, err: result.stderr };
  };
  it('names the project after the folder it is run in; a --project that a person types wins', () => {
    const home = path.join(tempDir('cli'), 'store');
    const { deep, plainInner } = folders();
    assert.deepEqual(run(home, deep, ['create', 'a', '--summary', 's']), { code: 0, err: '' });
    assert.deepEqual(run(home, plainInner, ['create', 'b', '--summary', 's']), { code: 0, err: '' });
    assert.deepEqual(run(home, deep, ['create', 'c', '--summary', 's', '--project', 'typed']), { code: 0, err: '' });
    assert.deepEqual([projectOf(home, 'a'), projectOf(home, 'b'), projectOf(home, 'c')], ['@scope/app-name', 'inner', 'typed']);
  });

  it('in the home folder: no project, also when the home folder has a package.json (npm init names it after the user)', () => {
    const store = path.join(tempDir('cli'), 'store');
    const userHome = tempDir('home');
    writeFileSync(path.join(userHome, 'package.json'), JSON.stringify({ name: 'user-name' }));
    const project = path.join(userHome, 'project');
    mkdirSync(project);
    const env = { ...childEnv(store), HOME: userHome, USERPROFILE: userHome };
    const create = (cwd: string, slug: string): number | null => spawnSync(process.execPath, [BUILT_CLI, 'create', slug, '--summary', 's'], { env, cwd, encoding: 'utf8' }).status;
    assert.deepEqual([create(userHome, 'a'), create(project, 'b')], [0, 0]);
    assert.deepEqual([projectOf(store, 'a'), projectOf(store, 'b')], [undefined, 'project']);
  });
});

describe('the MCP server', () => {
  async function connect(home: string, cwd: string, roots?: string[]): Promise<Client> {
    const client = new Client({ name: 'test-client', version: '0.0.0' }, { capabilities: roots === undefined ? {} : { roots: {} } });
    if (roots !== undefined) client.setRequestHandler(ListRootsRequestSchema, () => ({ roots: roots.map((root) => ({ uri: pathToFileURL(root).href })) }));
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd }));
    return client;
  }
  const create = async (client: Client, slug: string, extra: Record<string, unknown> = {}): Promise<string | undefined> =>
    ((await client.callTool({ name: 'create_knowledge_item', arguments: { slug, summary: 's', artifacts: [], ...extra } })) as { content: Array<{ text: string }> }).content[0]?.text;

  it('does not ask the caller for a project name', async () => {
    const home = path.join(tempDir('mcp'), 'store');
    const client = await connect(home, tempDir('cwd'));
    try {
      const tool = (await client.listTools()).tools.find((t) => t.name === 'create_knowledge_item');
      assert.deepEqual(Object.keys(tool?.inputSchema.properties ?? {}).sort(), ['artifacts', 'references', 'slug', 'summary', 'supersedes', 'tags']);
      assert.doesNotMatch(JSON.stringify(tool?.inputSchema), /project/i);
    } finally {
      await client.close();
    }
  });

  it('with no folder from the client: the folder the server runs in; a name the caller sends is not used', async () => {
    const home = path.join(tempDir('mcp'), 'store');
    const { deep } = folders();
    const client = await connect(home, deep);
    try {
      assert.equal(await create(client, 'a', { projectName: 'sent-by-the-caller' }), 'Successfully created/updated knowledge item: a (Project: @scope/app-name)');
      assert.equal(projectOf(home, 'a'), '@scope/app-name');
    } finally {
      await client.close();
    }
  });

  it('with folders from the client: the first one, not the folder the server runs in', async () => {
    const home = path.join(tempDir('mcp'), 'store');
    const { deep, plainInner } = folders();
    const client = await connect(home, deep, [plainInner, deep]);
    try {
      assert.equal(await create(client, 'a'), 'Successfully created/updated knowledge item: a (Project: inner)');
      assert.equal(projectOf(home, 'a'), 'inner');
    } finally {
      await client.close();
    }
  });

  it('started in the home folder with no folder from the client: no project, so the home folder name is not stored', async () => {
    const home = path.join(tempDir('mcp'), 'store');
    const client = await connect(home, FAKE_HOME);
    try {
      assert.equal(await create(client, 'a'), 'Successfully created/updated knowledge item: a (Project: global)');
      assert.equal(projectOf(home, 'a'), undefined);
    } finally {
      await client.close();
    }
  });

  it('an update from another project folder keeps the item in its project; an item without a project gets one', async () => {
    const home = path.join(tempDir('mcp'), 'store');
    const { deep, plainInner } = folders();
    const first = await connect(home, deep);
    try {
      await create(first, 'a');
    } finally {
      await first.close();
    }
    // An item an older writer stored without a project.
    mkdirSync(path.join(home, 'old'));
    writeFileSync(path.join(home, 'old', 'metadata.json'), JSON.stringify({ summary: 's', createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-01-02T03:04:05.000Z' }));
    const second = await connect(home, plainInner);
    try {
      assert.equal(await create(second, 'a', { summary: 'changed' }), 'Successfully created/updated knowledge item: a (Project: @scope/app-name)');
      assert.equal(await create(second, 'old'), 'Successfully created/updated knowledge item: old (Project: inner)');
      assert.deepEqual([projectOf(home, 'a'), projectOf(home, 'old')], ['@scope/app-name', 'inner']);
      const listed = (await second.callTool({ name: 'list_knowledge_items', arguments: { projectName: '@scope/app-name' } })) as { content: Array<{ text: string }> };
      assert.deepEqual((JSON.parse(listed.content[0]?.text ?? '{}') as { items: Array<{ slug: string }> }).items.map((entry) => entry.slug), ['a']);
    } finally {
      await second.close();
    }
  });
});

describe('the command line and an item that has a project', () => {
  const run = (home: string, cwd: string, args: string[]): number | null => spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), cwd, encoding: 'utf8' }).status;
  it('an update from another folder keeps it; an item without one gets one; a typed --project replaces it', () => {
    const home = path.join(tempDir('cli'), 'store');
    const { deep, plainInner } = folders();
    assert.equal(run(home, deep, ['create', 'a', '--summary', 's']), 0);
    mkdirSync(path.join(home, 'old'));
    writeFileSync(path.join(home, 'old', 'metadata.json'), JSON.stringify({ summary: 's', createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-01-02T03:04:05.000Z' }));
    assert.equal(run(home, plainInner, ['create', 'a', '--summary', 'changed']), 0);
    assert.equal(run(home, plainInner, ['create', 'old', '--summary', 's']), 0);
    assert.deepEqual([projectOf(home, 'a'), projectOf(home, 'old')], ['@scope/app-name', 'inner']);
    assert.equal(run(home, plainInner, ['create', 'a', '--summary', 'changed', '--project', 'typed']), 0);
    assert.equal(projectOf(home, 'a'), 'typed');
  });
});
