// The MCP server shows its texts to a model. The store's path holds the user's home folder name, so no MCP text
// may hold it: the texts say "the store folder (KI_HOME)". The command line keeps the path (store-path.test.ts).
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_MCP_SERVER, FAKE_HOME, childEnv, tempDir } from './helpers.js';

const notRoot = process.platform !== 'win32' && process.getuid?.() !== 0;
const CALLS: Array<[string, Record<string, unknown>]> = [
  ['list_knowledge_items', {}],
  ['read_knowledge_item', { slug: 'x' }],
  ['approve_knowledge_item', { slug: 'x', status: 'draft' }],
  ['create_knowledge_item', { slug: 'x', summary: 's', artifacts: [] }],
];

/** Every text of every tool call on the store at `home`. The server offers approve, so that its texts are checked too. */
async function everyText(home: string): Promise<string[]> {
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER, '--allow-approve'], env: childEnv(home), cwd: tempDir('project') }));
  const texts: string[] = [];
  try {
    for (const [name, args] of CALLS) {
      const result = (await client.callTool({ name, arguments: args })) as { content: Array<{ text: string }> };
      texts.push(...result.content.map((c) => c.text));
    }
  } finally {
    await client.close();
  }
  return texts;
}

const noPathIn = (texts: string[]): void => {
  for (const text of texts) assert.ok(!text.includes(FAKE_HOME), `an MCP text holds the path: ${text}`);
};

describe('no MCP text holds the store path', () => {
  it('no store folder: the list says "the store folder (KI_HOME)"', async () => {
    const texts = await everyText(path.join(tempDir('none'), 'store'));
    noPathIn(texts);
    assert.ok(texts.includes('No knowledge items yet. The store folder (KI_HOME) does not exist; the first create makes it, if that folder can be made.'));
  });

  it('a file at the store path, and a link to nothing', async () => {
    const file = path.join(tempDir('odd'), 'store');
    writeFileSync(file, 'x');
    const link = path.join(tempDir('odd'), 'store');
    symlinkSync(path.join(path.dirname(link), 'nothing'), link);
    for (const home of [file, link]) {
      const texts = await everyText(home);
      noPathIn(texts);
      assert.equal(texts[0], 'The store folder (KI_HOME) is not a folder. Move what is there, or use another store folder (KI_HOME).');
    }
  });

  it('a file above the store path', async () => {
    const parent = path.join(tempDir('odd'), 'file');
    writeFileSync(parent, 'x');
    const texts = await everyText(path.join(parent, 'store'));
    noPathIn(texts);
    assert.deepEqual(new Set(texts), new Set(['The store folder (KI_HOME) cannot exist: a part of its path is a file. Move that file, or use another store folder (KI_HOME).']));
  });

  it('a relative KI_HOME: every call says it must be absolute, without the value, which may hold a folder name', async () => {
    const texts = await everyText(path.join('ki-relative-typo', 'store'));
    assert.ok(texts.every((text) => !text.includes('ki-relative-typo')), texts.join('\n'));
    assert.deepEqual(new Set(texts), new Set(['KI_HOME must be an absolute path.']));
  });

  it('a file at the name of the lock: the lock is named in the store folder, and removing it lets the create through', async () => {
    const home = tempDir('store');
    writeFileSync(path.join(home, '.lock-x'), 'x');
    const texts = await everyText(home);
    noPathIn(texts);
    assert.equal(texts.at(-1), '".lock-x" in the store folder (KI_HOME) is not a folder made by this package: it is a link or a file. Nothing was changed. Remove it, then try again.');
    rmSync(path.join(home, '.lock-x'));
    assert.match((await everyText(home)).at(-1) ?? '', /^Successfully created\/updated knowledge item: x /);
  });

  it('a store that cannot be made, a link to a folder that cannot be reached, and no permission on the store or above it', { skip: !notRoot }, async () => {
    const dir = tempDir('odd');
    mkdirSync(path.join(dir, 'locked', 'inner'), { recursive: true });
    mkdirSync(path.join(dir, 'own'));
    symlinkSync(path.join(dir, 'locked', 'inner'), path.join(dir, 'link'));
    chmodSync(path.join(dir, 'locked'), 0o555);
    try {
      const made = await everyText(path.join(dir, 'locked', 'store'));
      noPathIn(made);
      assert.equal(made.at(-1), 'The store folder (KI_HOME) cannot be made (permission denied). Use another store folder (KI_HOME), or fix that path.');
      chmodSync(path.join(dir, 'locked'), 0o000);
      chmodSync(path.join(dir, 'own'), 0o000);
      const cannotRead = 'The store folder (KI_HOME) cannot be read (permission denied). Check that path and its permissions, or use another store folder (KI_HOME).';
      // A link to a folder that cannot be reached, a store in a folder with no permission, a store with none: list, read, approve.
      for (const home of [path.join(dir, 'link'), path.join(dir, 'locked', 'inner'), path.join(dir, 'own')]) {
        const texts = await everyText(home);
        noPathIn(texts);
        assert.deepEqual(texts.slice(0, 3), [cannotRead, cannotRead, cannotRead], home);
      }
    } finally {
      chmodSync(path.join(dir, 'locked'), 0o755);
      chmodSync(path.join(dir, 'own'), 0o755);
    }
  });
});
