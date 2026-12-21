// The store path holds something that is not a folder, or the store cannot be made there. Every call must say that,
// in plain words, instead of "not found" or a raw error code.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, childEnv, strayHomeEntries, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';
import { plainFsReason } from '../src/text.js';

const notRoot = process.platform !== 'win32' && process.getuid?.() !== 0;
const notAFolder = (home: string): string => `The store folder ${home} is not a folder. Move what is there, or use another store folder (KI_HOME).`;

/** Every call of the library on `home`, each with what it threw. */
async function everyCall(home: string): Promise<Record<string, string>> {
  const service = new KiService({ home });
  const calls: Record<string, () => Promise<unknown>> = {
    list: () => service.listKnowledgeItemsReport(),
    validateAll: () => service.validateAll(),
    read: () => service.readKnowledgeItem('x'),
    approve: () => service.setApproval('x', 'draft'),
    validate: () => service.validateKnowledgeItem('x'),
    create: () => service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] }),
  };
  const out: Record<string, string> = {};
  for (const [name, call] of Object.entries(calls)) out[name] = await call().then(() => 'no error', (error: Error) => error.message);
  return out;
}

const allSay = (message: string): Record<string, string> => Object.fromEntries(['list', 'validateAll', 'read', 'approve', 'validate', 'create'].map((n) => [n, message]));

describe('a store path that is not a folder', () => {
  it('a file there: every call says the store is not a folder', async () => {
    const home = path.join(tempDir('odd'), 'store');
    writeFileSync(home, 'not a folder');
    assert.deepEqual(await everyCall(home), allSay(notAFolder(home)));
  });

  it('a link to nothing there: every call says the store is not a folder', async () => {
    const home = path.join(tempDir('odd'), 'store');
    symlinkSync(path.join(path.dirname(home), 'nothing'), home);
    assert.deepEqual(await everyCall(home), allSay(notAFolder(home)));
  });

  it('a link to a folder that cannot be reached: no call calls it "not a folder" or says to move it', { skip: !notRoot }, async () => {
    const dir = tempDir('odd');
    mkdirSync(path.join(dir, 'outer', 'inner'), { recursive: true });
    const home = path.join(dir, 'store');
    symlinkSync(path.join(dir, 'outer', 'inner'), home);
    chmodSync(path.join(dir, 'outer'), 0o000);
    try {
      const cannotRead = `The store folder ${home} cannot be read (permission denied). Check that path and its permissions, or use another store folder (KI_HOME).`;
      const itemCannotRead = 'The store folder cannot be read (permission denied).';
      assert.deepEqual(await everyCall(home), {
        ...allSay(cannotRead),
        ...Object.fromEntries(['read', 'approve', 'validate'].map((n) => [n, itemCannotRead])),
      });
    } finally {
      chmodSync(path.join(dir, 'outer'), 0o755);
    }
  });

  it('a file above it: every call names the store, says a part of its path is a file, and moving that file works', async () => {
    const parent = path.join(tempDir('odd'), 'file');
    writeFileSync(parent, 'not a folder');
    const home = path.join(parent, 'store');
    assert.deepEqual(
      await everyCall(home),
      allSay(`The store folder ${home} cannot exist: a part of its path is a file. Move that file, or use another store folder (KI_HOME).`)
    );
    renameSync(parent, `${parent}-moved`);
    assert.equal((await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] })).slug, 'x');
  });

  it('a link to nothing above it: create says the store cannot be made, does not call it a file, and fixing the link works', async () => {
    const dir = tempDir('odd');
    symlinkSync(path.join(dir, 'gone'), path.join(dir, 'link'));
    const home = path.join(dir, 'link', 'store');
    const { create } = await everyCall(home);
    assert.equal(create, `The store folder ${home} cannot be made (a part of its path is not a folder). Use another store folder (KI_HOME), or fix that path.`);
    mkdirSync(path.join(dir, 'gone'));
    assert.equal((await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] })).slug, 'x');
  });

  it('the command line gives the same message, and works with another store folder', () => {
    const dir = tempDir('odd');
    const home = path.join(dir, 'store');
    writeFileSync(home, 'not a folder');
    const create = (kiHome: string) => spawnSync(process.execPath, [BUILT_CLI, 'create', 'x', '--summary', 's'], { env: childEnv(kiHome), encoding: 'utf8', cwd: dir });
    assert.deepEqual([create(home).status, create(home).stderr], [1, `${notAFolder(home)}\n`]);
    assert.equal(create(path.join(dir, 'other')).status, 0);
  });

  it('"already there" is said in plain words', () => {
    assert.equal(plainFsReason(Object.assign(new Error('x'), { code: 'EEXIST' })), 'something is already there');
  });

  it('touched nothing in the home folder but the temp folders of these tests', () => {
    assert.deepEqual(strayHomeEntries(), []);
  });
});
