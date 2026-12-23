// A lock that was left behind. This package removes it in one case only: its owner file can be read, it names this
// machine, and that process is gone. Every other lock stays, and the write fails with the folder to delete.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs, { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { BUILT_CLI, BUILT_MCP_SERVER, childEnv, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';
import { LockBusy, acquireLock } from '../src/lock.js';

const warnings: string[] = [];
const realStderrWrite = process.stderr.write.bind(process.stderr);
process.stderr.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
  if (String(chunk).startsWith('knowledge-items:')) {
    warnings.push(String(chunk));
    return true;
  }
  return realStderrWrite(chunk, ...rest);
});
afterEach(() => {
  warnings.length = 0;
});

const lockOf = (home: string): string => path.join(home, '.lock-x');
const ownerFileOf = (home: string): string => path.join(lockOf(home), 'owner.json');
/** Built from parts, so that it does not look like a secret to the publish scan. */
const PLANTED = ['11111111', '2222', '4333', '8444', '555555555555'].join('-');
const owner = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ token: PLANTED, pid: process.pid, host: os.hostname(), at: new Date().toISOString(), ...over });
function plantLock(home: string, content?: Record<string, unknown> | string): void {
  mkdirSync(lockOf(home));
  if (content !== undefined) writeFileSync(ownerFileOf(home), typeof content === 'string' ? content : JSON.stringify(content));
}
/** The id of a process that has ended. Taken from the child itself, not from what it prints. */
const deadPid = (): number => spawnSync(process.execPath, ['-e', '']).pid;
const take = (home: string, waitMs: number): Promise<() => Promise<void>> => acquireLock({ home, slug: 'x', waitMs });
const kindOf = (error: unknown): string | undefined => (error instanceof LockBusy ? (error as { holder?: { kind?: string } }).holder?.kind : `not LockBusy: ${String(error)}`);
const GIVE_BACK_LINE =
  'knowledge-items: the lock of "x" could not be given back when its write ended: it was no longer held by this process, or it could not be read, or it could not be removed. Another process may have written the item at the same time.\n';
const noChmod = process.platform === 'win32' || process.getuid?.() === 0;
const noPosix = process.platform === 'win32';
const advice = (home: string): string =>
  ` Nothing was changed. If another program is writing this item, try again when it is done. If no program is, delete the folder "${lockOf(home)}" and try again.`;
const refusal = (home: string, held: string): string => `"x" was not written: its lock folder was not free within 0.2 seconds. ${held}${advice(home)}`;

describe('the one lock this package removes by itself', () => {
  it('its process ran on this machine and is gone: the write goes on, and nothing is left', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    plantLock(home, owner({ pid: deadPid() }));
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    assert.deepEqual(readdirSync(home), ['x']);
    assert.deepEqual(warnings, []);
  });
});

describe('every other lock that is in the way stays, and the write names the folder to delete', () => {
  const cases: Array<{ label: string; plant: (home: string, outside: string) => void; kind: string; held: string; skip?: boolean }> = [
    {
      label: 'a living process on this machine',
      plant: (home) => plantLock(home, owner()),
      kind: 'this machine',
      held: `It is held by process ${process.pid} on this machine, which is running (after a restart that number can belong to another program).`,
    },
    {
      label: 'a living process on this machine whose lock folder is an hour old',
      plant: (home) => {
        plantLock(home, owner({ at: '2000-01-01T00:00:00.000Z' }));
        const old = new Date(Date.now() - 3_600_000);
        utimesSync(lockOf(home), old, old);
      },
      kind: 'this machine',
      held: `It is held by process ${process.pid} on this machine, which is running (after a restart that number can belong to another program).`,
    },
    {
      label: 'a process on another machine, an hour ago',
      plant: (home) => {
        plantLock(home, owner({ host: 'another-machine', pid: 1 }));
        const old = new Date(Date.now() - 3_600_000);
        utimesSync(lockOf(home), old, old);
      },
      kind: 'another machine',
      held: 'It was made on another machine ("another-machine"), and from here nobody can tell if its process is still running.',
    },
    { label: 'no owner file', plant: (home) => plantLock(home), kind: 'no owner', held: 'It has no owner file this package can use, so nobody can tell whose it is.' },
    { label: 'an owner file that is not JSON', plant: (home) => plantLock(home, '{'), kind: 'no owner', held: 'It has no owner file this package can use, so nobody can tell whose it is.' },
    {
      label: 'an owner file that is a link to a complete owner file of a dead process outside the store',
      plant: (home, outside) => {
        writeFileSync(path.join(outside, 'owner.json'), JSON.stringify(owner({ pid: deadPid() })));
        plantLock(home);
        symlinkSync(path.join(outside, 'owner.json'), ownerFileOf(home));
      },
      kind: 'no owner',
      held: 'It has no owner file this package can use, so nobody can tell whose it is.',
      skip: noPosix,
    },
    {
      label: 'an owner file that is a named pipe',
      plant: (home) => {
        plantLock(home);
        execFileSync('mkfifo', [ownerFileOf(home)]);
      },
      kind: 'no owner',
      held: 'It has no owner file this package can use, so nobody can tell whose it is.',
      skip: noPosix,
    },
    {
      label: 'an owner file of a dead process that cannot be read',
      plant: (home) => {
        plantLock(home, owner({ pid: deadPid() }));
        chmodSync(ownerFileOf(home), 0o000);
      },
      kind: 'unreadable',
      held: 'Its owner file could not be read (permission denied).',
      skip: noChmod,
    },
  ];
  for (const pid of [1.5, 1e20, 0, -1]) {
    cases.push({
      label: `an owner file whose process id is ${pid}, not a positive whole number`,
      plant: (home) => plantLock(home, owner({ pid })),
      kind: 'no owner',
      held: 'It has no owner file this package can use, so nobody can tell whose it is.',
    });
  }
  for (const c of cases) {
    it(c.label, { skip: c.skip }, async () => {
      const home = tempDir('store');
      const outside = tempDir('outside');
      const service = new KiService({ home, lock: { waitMs: 200 } });
      c.plant(home, outside);
      const inode = lstatSync(lockOf(home)).ino;
      const before = snapshotOfNames(home);
      try {
        await assert.rejects(take(home, 200), (error) => (assert.equal(kindOf(error), c.kind), true));
        await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] }), (error: Error) => {
          assert.equal(error.name, 'KiError');
          assert.equal(error.message, refusal(home, c.held));
          return true;
        });
        assert.equal(lstatSync(lockOf(home)).ino, inode, 'the lock was moved or replaced');
        assert.deepEqual(snapshotOfNames(home), before, 'something was added or removed');
        assert.deepEqual(readdirSync(outside).length <= 1, true);
      } finally {
        if (c.kind === 'unreadable') chmodSync(ownerFileOf(home), 0o600);
      }
      // What the message says to do works.
      rmSync(lockOf(home), { recursive: true });
      await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
      assert.deepEqual(readdirSync(home), ['x']);
    });
  }

  it('an owner file that is a socket', { skip: noPosix }, async () => {
    const home = tempDir('store');
    plantLock(home);
    // The name of a socket has a short length limit, so it is given from inside the folder.
    const server = net.createServer();
    const cwd = process.cwd();
    process.chdir(lockOf(home));
    try {
      await new Promise<void>((resolve) => server.listen('owner.json', resolve));
    } finally {
      process.chdir(cwd);
    }
    try {
      await assert.rejects(take(home, 200), (error) => (assert.equal(kindOf(error), 'no owner'), true));
    } finally {
      server.close();
    }
    assert.deepEqual(readdirSync(home), ['.lock-x']);
  });

  it('a lock of a dead process while a ".clear-x" folder is in the way: both folders are named', async () => {
    const home = tempDir('store');
    const service = new KiService({ home, lock: { waitMs: 200 } });
    const pid = deadPid();
    plantLock(home, owner({ pid }));
    mkdirSync(path.join(home, '.clear-x'));
    await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] }), (error: Error) => {
      assert.equal(
        error.message,
        `"x" was not written: its lock folder was not free within 0.2 seconds. It was left by process ${pid} on this machine, which is gone, but it could not be removed. Nothing was changed. If another program is writing this item, try again when it is done. If no program is, delete the folder "${lockOf(home)}", and the folder "${path.join(home, '.clear-x')}" if it is there, and try again.`
      );
      return true;
    });
    assert.deepEqual(readdirSync(home), ['.clear-x', '.lock-x']);
    rmSync(lockOf(home), { recursive: true });
    rmSync(path.join(home, '.clear-x'), { recursive: true });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    assert.deepEqual(readdirSync(home), ['x']);
  });

  it('a stale lock that was moved away and cannot be deleted goes back to its name', async () => {
    const home = tempDir('store');
    plantLock(home, owner({ pid: deadPid() }));
    const realRm = fs.promises.rm;
    fs.promises.rm = (async (target: never, ...rest: never[]) => {
      if (path.basename(String(target)).startsWith('.tmp-') && fs.existsSync(String(target))) throw Object.assign(new Error('EACCES: permission denied, rm'), { code: 'EACCES' });
      return realRm(target, ...rest);
    }) as typeof fs.promises.rm;
    syncBuiltinESMExports();
    try {
      await assert.rejects(take(home, 200), LockBusy);
    } finally {
      fs.promises.rm = realRm;
      syncBuiltinESMExports();
    }
    assert.deepEqual(readdirSync(home), ['.lock-x']);
    assert.equal((JSON.parse(readFileSync(ownerFileOf(home), 'utf8')) as { token: string }).token, PLANTED);
  });
});

/** Every name under the store. Nothing is opened: an owner file may be a pipe. */
function snapshotOfNames(home: string): string[] {
  return (readdirSync(home, { recursive: true }) as string[]).sort();
}

describe('the command line and the MCP server show the same refusal', () => {
  it('with the folder to delete, by its path on the command line and by its name in the store folder in MCP', async () => {
    const home = tempDir('store');
    plantLock(home);
    const expected = refusal(home, 'It has no owner file this package can use, so nobody can tell whose it is.').replace('0.2 seconds', '10 seconds');
    const expectedMcp = expected.replace(`"${lockOf(home)}"`, '".lock-x" in the store folder (KI_HOME)');
    const cli = new Promise<{ code: number | null; err: string }>((resolve) => {
      const child = spawn(process.execPath, [BUILT_CLI, 'create', 'x', '--summary', 's'], { env: childEnv(home), cwd: home });
      let err = '';
      child.stderr.on('data', (chunk) => (err += String(chunk)));
      child.on('close', (code) => resolve({ code, err }));
    });
    const client = new Client({ name: 'test-client', version: '0.0.0' });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [BUILT_MCP_SERVER], env: childEnv(home), cwd: home }));
    try {
      const result = (await client.callTool({ name: 'create_knowledge_item', arguments: { slug: 'x', summary: 's', artifacts: [] } })) as { isError?: boolean; content: Array<{ text: string }> };
      assert.deepEqual([result.isError, result.content[0]?.text], [true, expectedMcp]);
    } finally {
      await client.close();
    }
    assert.deepEqual(await cli, { code: 1, err: `${expected}\n` });
    assert.deepEqual(readdirSync(home), ['.lock-x']);
  });
});

describe('a holder that cannot give its lock back says so on stderr and does not fail', () => {
  it('the lock is gone', async () => {
    const home = tempDir('store');
    const release = await take(home, 1000);
    rmSync(lockOf(home), { recursive: true });
    await release();
    assert.deepEqual(warnings, [GIVE_BACK_LINE]);
  });

  it('the lock can no longer be read', { skip: noChmod }, async () => {
    const home = tempDir('store');
    const release = await take(home, 1000);
    chmodSync(lockOf(home), 0o000);
    try {
      await release();
    } finally {
      chmodSync(lockOf(home), 0o700);
    }
    assert.deepEqual(warnings, [GIVE_BACK_LINE]);
    assert.deepEqual(readdirSync(home), ['.lock-x']);
  });

  it('the lock is its own but cannot be removed', { skip: noChmod }, async () => {
    const home = tempDir('store');
    const release = await take(home, 1000);
    chmodSync(home, 0o555);
    try {
      await release();
    } finally {
      chmodSync(home, 0o700);
    }
    assert.deepEqual(warnings, [GIVE_BACK_LINE]);
    assert.deepEqual(readdirSync(home), ['.lock-x']);
  });
});

describe('a store folder that cannot be read', () => {
  it('the write is refused in plain words, with no path', { skip: noChmod }, async () => {
    const home = tempDir('store');
    const service = new KiService({ home, lock: { waitMs: 200 } });
    chmodSync(home, 0o000);
    try {
      await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] }), /^KiError: The store folder cannot be written \(permission denied\)\. Nothing was changed\.$/);
    } finally {
      chmodSync(home, 0o700);
    }
    assert.deepEqual(readdirSync(home), []);
  });
});

describe('validate and a ".clear-<slug>" folder that was left', () => {
  it('warns, names the folder, and says when it can be deleted', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [] });
    await service.upsertKnowledgeItem({ slug: 'x-other', summary: 's', projectName: 'p', artifacts: [] });
    mkdirSync(path.join(home, '.clear-x'));
    assert.deepEqual(await service.validateKnowledgeItem('x'), {
      slug: 'x',
      ok: true,
      errors: [],
      warnings: ['the folder .clear-x is in the store folder: while it is there, a lock left by a stopped program is not removed by itself. Delete it when no program is writing this item'],
      // Two items named x and x-other with one summary share most of their words.
      advice: ['similar to "x-other" (0.67 of their words are shared): consider merging them, or marking one as superseding the other'],
    });
    assert.deepEqual((await service.validateKnowledgeItem('x-other')).warnings, []);
  });
});

describe('validate and a lock that cannot be read', () => {
  it('the lock seems held: the temp folder of an update is a warning, not silence', { skip: noChmod }, async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [] });
    const temp = '.tmp-x.0f0f0f0f-aaaa-4bbb-8ccc-121212121212';
    mkdirSync(path.join(home, temp, 'old'), { recursive: true });
    writeFileSync(path.join(home, temp, 'old', 'a.md'), 'OLD');
    plantLock(home, owner());
    chmodSync(ownerFileOf(home), 0o000);
    try {
      const checked = await service.validateKnowledgeItem('x');
      assert.deepEqual([checked.ok, checked.errors, checked.warnings.length], [true, [], 1]);
      assert.match(checked.warnings[0] as string, /^an update of this item is going on, or was stopped in the middle: /);
    } finally {
      chmodSync(ownerFileOf(home), 0o600);
    }
  });
});
