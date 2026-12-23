import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, childEnv, PACKAGE_ROOT, type PackageJson, parseJson, strayHomeEntries, tempDir } from './helpers.js';
import { KiService, type KnowledgeItem } from '../src/index.js';

function run(home: string, args: string[]): { code: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

describe('the knowledge-items command', () => {
  it('creates, lists, reads and validates an item, as JSON; approval comes from a person (approve-gate.test.ts)', async () => {
    const home = path.join(tempDir('cli'), 'store');
    const notes = path.join(tempDir('files'), 'notes.md');
    writeFileSync(notes, '# Notes\n');

    const created = run(home, ['create', 'cli-item', '--summary', 'Made by the CLI', '--project', 'example-project', '--tag', 'a', '--tag', 'b', '--artifact', notes, '--json']);
    assert.equal(created.code, 0, created.err);
    assert.equal(parseJson<KnowledgeItem>(created.out).slug, 'cli-item');
    assert.equal(readFileSync(path.join(home, 'cli-item', 'artifacts', 'notes.md'), 'utf8'), '# Notes\n');

    const listed = run(home, ['list', '--json']);
    assert.deepEqual(JSON.parse(listed.out), { items: [{ slug: 'cli-item', summary: 'Made by the CLI', projectName: 'example-project' }], total: 1, nextOffset: null });
    assert.deepEqual(JSON.parse(run(home, ['list', '--project', 'other', '--json']).out), { items: [], total: 0, nextOffset: null });

    // The approve command needs a terminal, which a test has not: the library sets the approval here.
    await new KiService({ home }).setApproval('cli-item', 'human-approved', 'project-lead');

    const read = parseJson<KnowledgeItem>(run(home, ['read', 'cli-item', '--json']).out);
    assert.equal(read.metadata.summary, 'Made by the CLI');
    assert.deepEqual(read.metadata.tags, ['a', 'b']);
    assert.equal(read.metadata.approval?.status, 'human-approved');
    assert.equal(read.metadata.approval.by, 'project-lead');
    assert.deepEqual(read.artifacts, [{ name: 'notes.md', content: '# Notes\n' }]);

    const validated = run(home, ['validate', '--json']);
    assert.equal(validated.code, 0, validated.err);
    assert.deepEqual(JSON.parse(validated.out), [{ slug: 'cli-item', ok: true, errors: [], warnings: [], advice: [] }]);
  });

  it('prints plain text without --json', () => {
    const home = tempDir('cli');
    run(home, ['create', 'plain-item', '--summary', 'Plain', '--project', 'example-project']);
    assert.match(run(home, ['list']).out, /^plain-item\s+example-project\s+Plain\n$/);
    const read = run(home, ['read', 'plain-item']);
    assert.match(read.out, /^# plain-item\n\nSummary: Plain\nProject: example-project\n/);
  });

  it('refuses a bad slug with a plain message and exit code 1', () => {
    const home = tempDir('cli');
    for (const slug of ['../x', 'Bad_Slug']) {
      const result = run(home, ['create', slug, '--summary', 's']);
      assert.equal(result.code, 1);
      assert.match(result.err, /^Not a valid slug: /);
      assert.equal(result.out, '');
      assert.doesNotMatch(result.err, /\n\s+at /, 'no stack trace');
    }
  });

  it('exits 1 when an item is missing or fails validation', () => {
    const home = tempDir('cli');
    const missing = run(home, ['read', 'missing']);
    assert.equal(missing.code, 1);
    assert.equal(missing.err, 'Knowledge item "missing" was not found.\n');

    mkdirSync(path.join(home, 'broken'));
    const validated = run(home, ['validate', 'broken']);
    assert.equal(validated.code, 1);
    assert.match(validated.out, /broken: metadata\.json is missing/);
    assert.deepEqual(run(home, ['read', 'broken']), {
      code: 1,
      out: '',
      err: 'Knowledge item "broken" has no metadata.json, so it is not a complete item. Create it again with the same slug to add one, or delete its folder.\n',
    });
  });

  it('exits 2 with the usage text for a command it does not know', () => {
    const result = run(tempDir('cli'), ['destroy']);
    assert.equal(result.code, 2);
    assert.match(result.err, /Unknown command "destroy"/);
    assert.match(result.err, /Usage: knowledge-items <command>/);
  });

  it('prints its version, and the store folder in its help', () => {
    const home = tempDir('cli');
    const pkg = parseJson<PackageJson>(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8'));
    assert.equal(run(home, ['--version']).out, `${pkg.version}\n`);
    assert.ok(run(home, ['--help']).out.includes(`Store folder: ${home}`));
  });

  it('touched nothing in the home folder but the temp folders of these tests', () => {
    assert.deepEqual(strayHomeEntries(), []);
  });
});
