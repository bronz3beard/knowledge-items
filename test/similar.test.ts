// Near-duplicates: a create still succeeds, but names the items whose words (slug and summary) overlap with the new
// one's by at least SIMILAR_THRESHOLD (Jaccard). validate lists such pairs, as advice.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_MCP_SERVER, FIXED_NOW, childEnv, tempDir } from './helpers.js';
import { KiService, SIMILAR_THRESHOLD } from '../src/index.js';

describe('near-duplicates', () => {
  it('the threshold is 0.5', () => {
    assert.equal(SIMILAR_THRESHOLD, 0.5);
  });

  it('a create succeeds and lists the similar slugs; an unlike item and an update list none', async () => {
    const service = new KiService({ home: tempDir('store'), now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'release-checklist', summary: 'Steps to run before every release', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'database-choice', summary: 'Which database we use, and why', projectName: 'p', artifacts: [] });
    // Words: deploy, checklist, steps, to, run, before, every; shared with release-checklist: 6 of 8.
    const created = await service.upsertKnowledgeItem({ slug: 'deploy-checklist', summary: 'Steps to run before every deploy', projectName: 'p', artifacts: [] });
    assert.deepEqual(created.similar, ['release-checklist']);
    assert.equal((await service.readKnowledgeItem('deploy-checklist'))?.metadata.summary, 'Steps to run before every deploy');
    const unlike = await service.upsertKnowledgeItem({ slug: 'coffee', summary: 'Where the good coffee is', projectName: 'p', artifacts: [] });
    assert.equal(unlike.similar, undefined);
    const updated = await service.upsertKnowledgeItem({ slug: 'deploy-checklist', summary: 'Steps to run before every deploy', artifacts: [] });
    assert.equal(updated.similar, undefined);
  });

  it('validate lists similar pairs', async () => {
    const service = new KiService({ home: tempDir('store'), now: FIXED_NOW });
    await service.upsertKnowledgeItem({ slug: 'release-checklist', summary: 'Steps to run before every release', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'deploy-checklist', summary: 'Steps to run before every deploy', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'coffee', summary: 'Where the good coffee is', projectName: 'p', artifacts: [] });
    const results = await service.validateAll();
    const similarLines = results.flatMap((r) => r.advice.filter((w) => w.startsWith('similar to')).map((w) => `${r.slug}: ${w}`));
    assert.deepEqual(similarLines, [
      'deploy-checklist: similar to "release-checklist" (0.75 of their words are shared): consider merging them, or marking one as superseding the other',
      'release-checklist: similar to "deploy-checklist" (0.75 of their words are shared): consider merging them, or marking one as superseding the other',
    ]);
  });

  it('the MCP create text names them and says to consider updating, or supersedes', async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'release-checklist', summary: 'Steps to run before every release', projectName: 'p', artifacts: [] });
    const cwd = tempDir('project');
    writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ name: 'p' }));
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd }));
    try {
      const result = (await client.callTool({ name: 'create_knowledge_item', arguments: { slug: 'deploy-checklist', summary: 'Steps to run before every deploy', artifacts: [] } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      assert.ok(!result.isError);
      assert.deepEqual(
        result.content.map((c) => c.text),
        [
          'Successfully created/updated knowledge item: deploy-checklist (Project: p)',
          'Similar items already in the store: release-checklist. Consider updating one of them instead, or marking this item as superseding them (supersedes).',
        ]
      );
    } finally {
      await client.close();
    }
  });
});
