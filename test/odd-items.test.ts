// Items and stores in odd states: closed pipes, no permission, missing fields, a byte order mark.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, childEnv, type ListPage, PACKAGE_ROOT, parseJson, readJson, tempDir } from './helpers.js';
import { KiService, formatKnowledgeItem } from '../src/index.js';

const canTest = process.platform !== 'win32' && process.getuid?.() !== 0;
const BOM = String.fromCodePoint(0xfeff);

function run(home: string, args: string[]): { code: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [BUILT_CLI, ...args], { env: childEnv(home), encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

describe('a reader that stops reading', () => {
  it('list into a closed pipe ends quietly with 0', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    for (let i = 0; i < 30; i++) await service.upsertKnowledgeItem({ slug: `item-${i}`, summary: 'x'.repeat(100_000), artifacts: [] });
    const child = spawn(process.execPath, [BUILT_CLI, 'list'], { env: childEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdout.once('data', () => child.stdout.destroy());
    const code = await new Promise<number | null>((resolve) => child.on('exit', (c) => resolve(c)));
    assert.equal(stderr, '');
    assert.equal(code, 0);
  });
});

describe('an error on standard output', () => {
  // The handler of the command itself, given the error directly: which code a closed pipe gives is up to the system.
  const withError = (code: string): { code: number | null; err: string } => {
    const script = `
      process.argv.splice(2, 0, 'list');
      import(${JSON.stringify(BUILT_CLI)});
      const wait = () => (process.stdout.listenerCount('error') > 0
        ? process.stdout.emit('error', Object.assign(new Error('write ' + ${JSON.stringify(code)}), { code: ${JSON.stringify(code)} }))
        : setImmediate(wait));
      wait();`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { env: childEnv(tempDir('store')), encoding: 'utf8' });
    return { code: result.status, err: result.stderr };
  };
  for (const code of ['EPIPE', 'ENOTCONN', 'ECONNRESET']) {
    it(`${code}: the reader is gone, so the command ends quietly with 0`, () => {
      assert.deepEqual(withError(code), { code: 0, err: '' });
    });
  }
  it('any other error is not swallowed', () => {
    const result = withError('EIO');
    assert.notEqual(result.code, 0);
    assert.match(result.err, /write EIO/);
  });
});

describe('no permission is not "missing"', () => {
  it('an item folder with mode 000 "cannot be read"', { skip: !canTest }, async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'locked', summary: 's', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'open', summary: 's', projectName: 'p', artifacts: [] });
    chmodSync(path.join(home, 'locked'), 0o000);
    try {
      assert.deepEqual((await service.validateKnowledgeItem('locked')).errors, ['the item cannot be read (permission denied). Check the permissions of its folder, or remove the item']);
      await assert.rejects(service.readKnowledgeItem('locked'), /^KiError: "locked" cannot be read \(permission denied\)\.$/);
      await assert.rejects(service.upsertKnowledgeItem({ slug: 'locked', summary: 'new', artifacts: [] }), /"locked" cannot be read \(permission denied\)/);
      assert.equal(run(home, ['read', 'locked']).err, '"locked" cannot be read (permission denied).\n');
      assert.deepEqual(run(home, ['validate']).out.trimEnd().split('\n'), ['locked: the item cannot be read (permission denied). Check the permissions of its folder, or remove the item', 'open: ok']);
    } finally {
      chmodSync(path.join(home, 'locked'), 0o755);
    }
  });

  it('a store with mode 000 "cannot be read"', { skip: !canTest }, async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    chmodSync(home, 0o000);
    try {
      // approve is left out: without a terminal it refuses before it looks at the store (approve-gate.test.ts).
      for (const args of [['list'], ['read', 'x'], ['validate'], ['validate', 'x']]) {
        const result = run(home, args);
        assert.equal(result.code, 1, args.join(' '));
        assert.equal(result.err, `The store folder ${home} cannot be read (permission denied). Check that path and its permissions, or use another store folder (KI_HOME).\n`, args.join(' '));
      }
    } finally {
      chmodSync(home, 0o755);
    }
  });
});

describe('fields that are not set', () => {
  it('read prints "-" for a missing summary or date, never the word undefined', () => {
    const text = formatKnowledgeItem({ slug: 'x', metadata: {} as never, artifacts: [] });
    assert.ok(!text.includes('undefined'), text);
    assert.ok(text.startsWith('# x\n\nSummary: -\nProject: global\nCreated: -\nUpdated: -\n'));
  });

  it('an item with no summary is listed, with "-" in the text form', async () => {
    const home = tempDir('store');
    mkdirSync(path.join(home, 'bare'));
    writeFileSync(path.join(home, 'bare', 'metadata.json'), JSON.stringify({ projectName: 'p' }));
    assert.deepEqual(await new KiService({ home }).listKnowledgeItems(), [{ slug: 'bare', summary: undefined, projectName: 'p' }]);
    assert.equal(run(home, ['list']).out, 'bare\tp\t-\n');
    assert.deepEqual(parseJson<ListPage>(run(home, ['list', '--json']).out).items, [{ slug: 'bare', projectName: 'p' }]);
  });
});

describe('a metadata.json that starts with a byte order mark', () => {
  it('is read, listed and validated, and is not rewritten by reading', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    mkdirSync(path.join(home, 'marked'));
    const file = path.join(home, 'marked', 'metadata.json');
    const text = BOM + JSON.stringify({ summary: 'With a mark', createdAt: '2026-01-02T03:04:05.000Z', updatedAt: '2026-01-02T03:04:05.000Z', projectName: 'p' });
    writeFileSync(file, text);
    assert.equal((await service.readKnowledgeItem('marked'))?.metadata.summary, 'With a mark');
    assert.equal((await service.listKnowledgeItems()).length, 1);
    const { advice, ...result } = await service.validateKnowledgeItem('marked');
    assert.deepEqual(result, { slug: 'marked', ok: true, errors: [], warnings: [] });
    assert.ok(advice.some((line) => line.startsWith('metadata.json has no contentHash')), 'written by hand, without a hash');
    assert.equal(readFileSync(file, 'utf8'), text);
    await service.upsertKnowledgeItem({ slug: 'marked', summary: 'Updated', artifacts: [] });
    assert.equal(readJson(file).summary, 'Updated');
  });
});

describe('the spec says where it is looser or stricter than the code', () => {
  it('names the schema as stricter for an older createdAt, and approve as replacing the whole record', () => {
    const spec = readFileSync(path.join(PACKAGE_ROOT, 'spec', 'format-v1.md'), 'utf8');
    assert.match(spec, /JSON Schema is stricter than `validate`/);
    assert.match(spec, /replaces the whole `approval` record/);
  });
});
