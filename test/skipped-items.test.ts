// A list passes over folders that are not complete items. It must say how many, and point to validate.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, strayHomeEntries, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

/** A store with one good item and three folders that are not items, plus entries that are never items. */
async function storeWithBrokenFolders(): Promise<string> {
  const home = tempDir('store');
  await new KiService({ home }).upsertKnowledgeItem({ slug: 'good', summary: 'Good', projectName: 'example-project', artifacts: [] });
  mkdirSync(path.join(home, 'broken'));
  writeFileSync(path.join(home, 'broken', 'metadata.json'), 'not json');
  mkdirSync(path.join(home, 'half'));
  mkdirSync(path.join(home, 'Not_A_Slug'));
  mkdirSync(path.join(home, '.tmp-left'));
  writeFileSync(path.join(home, 'knowledge.lock'), '');
  return home;
}

const notListed = '3 folders in the store are not complete items, so they are not listed.';
const skippedLine = `${notListed} Run the validate command of the knowledge-items command line to see why.`;
/** The MCP text: the package is not on PATH and MCP has no validate tool, so it says a person runs it. */
const skippedText = `${notListed} A person can see why by running the validate command of the knowledge-items command line.`;

describe('a list with folders that are not items', () => {
  it('the library names the folders it passed over', async () => {
    const report = await new KiService({ home: await storeWithBrokenFolders() }).listKnowledgeItemsReport();
    assert.deepEqual(report, { items: [{ slug: 'good', summary: 'Good', projectName: 'example-project' }], skipped: ['Not_A_Slug', 'broken', 'half'], total: 1, nextOffset: null });
  });

  it('the command lists the good item and says on stderr how many it passed over', async () => {
    const home = await storeWithBrokenFolders();
    const result = spawnSync(process.execPath, [BUILT_CLI, 'list'], { env: childEnv(home), encoding: 'utf8' });
    assert.deepEqual([result.status, result.stdout, result.stderr], [0, 'good\texample-project\tGood\n', `${skippedLine}\n`]);
  });

  it('the MCP tool gives the list, then the count as a second text that says a person runs validate', async () => {
    const home = await storeWithBrokenFolders();
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd: tempDir('project') }));
    try {
      const listed = (await client.callTool({ name: 'list_knowledge_items', arguments: {} })) as { content: Array<{ text: string }>; isError: boolean };
      assert.equal(listed.isError, false);
      assert.deepEqual(JSON.parse(listed.content[0]?.text ?? ''), { items: [{ slug: 'good', summary: 'Good', projectName: 'example-project' }], total: 1, nextOffset: null });
      assert.equal(listed.content[1]?.text, skippedText);
    } finally {
      await client.close();
    }
  });

  it('one folder is named in the singular, and a store with none says nothing', () => {
    const home = tempDir('store');
    mkdirSync(path.join(home, 'half'));
    const one = spawnSync(process.execPath, [BUILT_CLI, 'list'], { env: childEnv(home), encoding: 'utf8' });
    assert.equal(one.stderr, '1 folder in the store is not a complete item, so it is not listed. Run the validate command of the knowledge-items command line to see why.\n');
    const none = spawnSync(process.execPath, [BUILT_CLI, 'list'], { env: childEnv(tempDir('store')), encoding: 'utf8' });
    assert.equal(none.stderr, '');
  });

  it('touched nothing in the home folder but the temp folders of these tests', () => {
    assert.deepEqual(strayHomeEntries(), []);
  });
});
