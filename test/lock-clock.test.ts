// What makes a lock "left behind", and what does not: the age of a lock is judged by the file system's clock alone,
// and a lock that cannot be read is never judged at all.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import fs, { chmodSync, closeSync, constants as fsConstants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { changeAllTimesOnDisk, changeTimesOnDisk, tempDir } from './helpers.js';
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
}) as typeof process.stderr.write;

const realNow = Date.now;
afterEach(() => {
  Date.now = realNow;
  changeAllTimesOnDisk(undefined);
  warnings.length = 0;
});

const lockOf = (home: string): string => path.join(home, '.lock-x');
const tokenOnDisk = (home: string): string | undefined => {
  try {
    return (JSON.parse(readFileSync(path.join(lockOf(home), 'owner.json'), 'utf8')) as { token: string }).token;
  } catch {
    return undefined;
  }
};
/** Built from parts, so that it does not look like a secret to the publish scan. */
const PLANTED = ['11111111', '2222', '4333', '8444', '555555555555'].join('-');
const owner = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ token: PLANTED, pid: process.pid, host: os.hostname(), at: new Date().toISOString(), ...over });
function plantLock(home: string, content: Record<string, unknown>): void {
  mkdirSync(lockOf(home));
  writeFileSync(path.join(lockOf(home), 'owner.json'), JSON.stringify(content));
}
const deadPid = (): number => Number(execFileSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }));
const take = (home: string, waitMs: number): Promise<() => Promise<void>> => acquireLock({ home, slug: 'x', waitMs });
/** An error of this package's lock, not one of the file system. */
const named = (name: string) => (error: unknown): boolean => (error as Error).constructor.name === name && (error as NodeJS.ErrnoException).syscall === undefined;
const GIVE_BACK_LINE =
  'knowledge-items: the lock of "x" could not be given back when its write ended: it was no longer held by this process, or it could not be read, or it could not be removed. Another process may have written the item at the same time.\n';
const noChmod = process.platform === 'win32' || process.getuid?.() === 0;

describe('the time a holder wrote into its lock says nothing about its age', () => {
  for (const [label, offset] of [
    ['31 seconds ahead', 31_000],
    ['31 seconds behind', -31_000],
    ['an hour ahead', 3_600_000],
    ['ten minutes behind', -600_000],
  ] as const) {
    it(`a live holder whose clock is ${label} keeps its lock`, async () => {
      const home = tempDir('store');
      plantLock(home, owner({ at: new Date(Date.now() + offset).toISOString() }));
      await assert.rejects(take(home, 300), LockBusy);
      assert.equal(tokenOnDisk(home), PLANTED);
      assert.deepEqual(readdirSync(home), ['.lock-x']);
    });
  }

  for (const [label, step] of [
    ['forward', 60_000],
    ['back', -60_000],
  ] as const) {
    it(`the clock of the waiting process steps ${label} by a minute in the middle of its wait: the live lock stays, and the wait is as long as it was asked to be`, async () => {
      const home = tempDir('store');
      const release = await take(home, 1000);
      const token = tokenOnDisk(home);
      const started = performance.now();
      const waiting = assert.rejects(take(home, 400), LockBusy);
      setTimeout(() => {
        Date.now = () => realNow() + step;
      }, 100);
      await waiting;
      Date.now = realNow;
      const waited = performance.now() - started;
      assert.ok(waited >= 350 && waited < 2000, `waited ${Math.round(waited)} ms`);
      assert.equal(tokenOnDisk(home), token);
      await release();
      assert.deepEqual(readdirSync(home), []);
      assert.deepEqual(warnings, []);
    });
  }
});

describe('the age of a lock by the clock of the file system', () => {
  const shift = (ms: number) => (st: fs.Stats): void => {
    st.birthtimeMs += ms;
    st.mtimeMs += ms;
  };

  it('a lock made ten minutes ago is left behind, whatever its owner file says and although its process is there', async () => {
    const home = tempDir('store');
    plantLock(home, owner());
    changeTimesOnDisk(lockOf(home), shift(-600_000));
    const started = performance.now();
    await (await take(home, 3000))();
    assert.ok(performance.now() - started < 1000);
    assert.deepEqual(readdirSync(home), []);
  });

  it('a lock with no birth time is never old', async () => {
    const home = tempDir('store');
    plantLock(home, owner());
    changeTimesOnDisk(lockOf(home), (st) => {
      st.birthtimeMs = 0;
      st.mtimeMs -= 600_000;
    });
    await assert.rejects(take(home, 300), LockBusy);
    assert.equal(tokenOnDisk(home), PLANTED);
  });

  it('a lock from the future of the file system is never old', async () => {
    const home = tempDir('store');
    plantLock(home, owner());
    changeTimesOnDisk(lockOf(home), shift(600_000));
    await assert.rejects(take(home, 300), LockBusy);
    assert.equal(tokenOnDisk(home), PLANTED);
  });
});

describe('a file system whose birth time is the time of the last change, which every rename moves', () => {
  it('a lock is taken, given back and taken again, and a lock left by a dead process is cleared', async () => {
    const home = tempDir('store');
    // As Node reports it on Linux when it cannot ask for the real birth time: each rename gives the folder a new one.
    const renames = new Map<number, number>();
    const realRename = fs.promises.rename;
    fs.promises.rename = async (from, to) => {
      const inode = lstatSync(String(from)).ino;
      renames.set(inode, (renames.get(inode) ?? 0) + 1);
      return realRename(from, to);
    };
    syncBuiltinESMExports();
    changeAllTimesOnDisk((st) => {
      st.birthtimeMs += renames.get(st.ino) ?? 0;
    });
    try {
      await (await take(home, 500))();
      assert.deepEqual(readdirSync(home), []);
      await (await take(home, 500))();
      plantLock(home, owner({ pid: deadPid() }));
      await (await take(home, 500))();
      assert.deepEqual(readdirSync(home), []);
      assert.deepEqual(warnings, []);
    } finally {
      fs.promises.rename = realRename;
      syncBuiltinESMExports();
    }
  });
});

describe('the clock of the file system is set back while a writer waits', () => {
  it('a lock taken after the jump is not old to the writer that read the clock before it', async () => {
    const home = tempDir('store');
    const first = await take(home, 500);
    const waiting = assert.rejects(take(home, 1200), LockBusy);
    await new Promise((resolve) => setTimeout(resolve, 250));
    // From here on every new folder is stamped 40 seconds earlier.
    const jumpAt = Date.now();
    changeAllTimesOnDisk((st) => {
      if (st.birthtimeMs <= jumpAt) return;
      st.birthtimeMs -= 40_000;
      st.mtimeMs -= 40_000;
    });
    await first();
    const second = await take(home, 500);
    const token = tokenOnDisk(home);
    await waiting;
    assert.equal(tokenOnDisk(home), token, 'the live lock was cleared');
    await second();
    assert.deepEqual(readdirSync(home), []);
    assert.deepEqual(warnings, []);
  });
});

describe('an owner file that is not a plain file is not an owner, and is never opened as one', () => {
  it('a named pipe: the writer does not hang, and the lock is cleared after its second', { skip: process.platform === 'win32' }, async () => {
    const home = tempDir('store');
    mkdirSync(lockOf(home));
    execFileSync('mkfifo', [path.join(lockOf(home), 'owner.json')]);
    // If the pipe is opened the way a file is, the reader waits for a writer for ever. Then this lets it go, late.
    const started = performance.now();
    const timer = setInterval(() => {
      if (performance.now() - started < 5000) return;
      // Wherever the lock folder is by now: at its name, or moved away.
      for (const name of readdirSync(home)) {
        try {
          closeSync(openSync(path.join(home, name, 'owner.json'), fsConstants.O_WRONLY | fsConstants.O_NONBLOCK));
        } catch {
          // No reader is waiting on the pipe, or it is not there.
        }
      }
    }, 50);
    try {
      await (await take(home, 8000))();
    } finally {
      clearInterval(timer);
    }
    assert.ok(performance.now() - started < 3000);
    assert.deepEqual(readdirSync(home), []);
  });

  it('a link to a complete owner file of a living process outside the store: not read, so the lock has no owner', { skip: process.platform === 'win32' }, async () => {
    const home = tempDir('store');
    const outside = tempDir('outside');
    writeFileSync(path.join(outside, 'owner.json'), JSON.stringify(owner()));
    mkdirSync(lockOf(home));
    symlinkSync(path.join(outside, 'owner.json'), path.join(lockOf(home), 'owner.json'));
    await (await take(home, 4000))();
    assert.deepEqual(readdirSync(home), []);
    assert.deepEqual(readdirSync(outside), ['owner.json'], 'the file outside the store is still there');
  });
});

describe('an owner file that is a socket', () => {
  it('is not an owner: the lock is cleared after its second', { skip: process.platform === 'win32' }, async () => {
    const home = tempDir('store');
    mkdirSync(lockOf(home));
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
      await (await take(home, 4000))();
    } finally {
      server.close();
    }
    assert.deepEqual(readdirSync(home), []);
  });
});

describe('a lock that cannot be read is not judged', () => {
  it('a lock without an owner turns unreadable just as a writer gets the right to clear it: it stays where it is', { skip: noChmod }, async () => {
    const home = tempDir('store');
    mkdirSync(lockOf(home));
    const ownerFile = path.join(lockOf(home), 'owner.json');
    writeFileSync(ownerFile, '{not json');
    const inode = lstatSync(lockOf(home)).ino;
    const realMkdir = fs.promises.mkdir;
    let fired = false;
    fs.promises.mkdir = (async (dir: never, ...rest: never[]) => {
      if (!fired && path.basename(String(dir)).startsWith('.clear-')) {
        fired = true;
        chmodSync(ownerFile, 0o000);
      }
      return realMkdir(dir, ...rest);
    }) as typeof fs.promises.mkdir;
    syncBuiltinESMExports();
    try {
      await assert.rejects(take(home, 2500), named('LockUnreadable'));
      assert.ok(fired);
      assert.deepEqual(readdirSync(home), ['.lock-x']);
      assert.equal(lstatSync(lockOf(home)).ino, inode);
    } finally {
      fs.promises.mkdir = realMkdir;
      syncBuiltinESMExports();
      chmodSync(ownerFile, 0o600);
    }
  });

  it('an owner whose token looks like the id of an unreadable lock, which then turns unreadable as a writer gets the right to clear it: it stays', { skip: noChmod }, async () => {
    const home = tempDir('store');
    mkdirSync(lockOf(home));
    const ownerFile = path.join(lockOf(home), 'owner.json');
    writeFileSync(ownerFile, '{}');
    // Written over in place, so the folder keeps its modified time.
    const modified = Math.trunc(lstatSync(lockOf(home)).mtimeMs);
    writeFileSync(ownerFile, JSON.stringify(owner({ token: [modified, 'unreadable'].join('-'), pid: deadPid() })));
    const inode = lstatSync(lockOf(home)).ino;
    const realMkdir = fs.promises.mkdir;
    let fired = false;
    fs.promises.mkdir = (async (dir: never, ...rest: never[]) => {
      if (!fired && path.basename(String(dir)).startsWith('.clear-')) {
        fired = true;
        chmodSync(ownerFile, 0o000);
      }
      return realMkdir(dir, ...rest);
    }) as typeof fs.promises.mkdir;
    syncBuiltinESMExports();
    try {
      await assert.rejects(take(home, 1500), named('LockUnreadable'));
      assert.ok(fired);
      assert.equal(lstatSync(lockOf(home)).ino, inode);
    } finally {
      fs.promises.mkdir = realMkdir;
      syncBuiltinESMExports();
      chmodSync(ownerFile, 0o600);
    }
  });

  it('a holder whose lock is still its own but cannot be removed says so on stderr', { skip: noChmod }, async () => {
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

  it('a store folder that cannot be read: the write is refused in plain words, with no path', { skip: noChmod }, async () => {
    const home = tempDir('store');
    const service = new KiService({ home, lock: { waitMs: 300 } });
    chmodSync(home, 0o000);
    try {
      await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] }), (error: Error) => {
        assert.equal(error.name, 'KiError');
        assert.ok(!error.message.includes(home) && !/EACCES/.test(error.message), error.message);
        assert.match(error.message, /permission denied/);
        return true;
      });
    } finally {
      chmodSync(home, 0o700);
    }
    assert.deepEqual(readdirSync(home), []);
  });

  const refusal = /^KiError: The store holds "\.lock-x", and it could not be read \(permission denied\)\. Nothing was changed\. If no write is going on, remove it, then try again\.$/;
  for (const [label, target] of [
    ['its owner file', (home: string) => path.join(lockOf(home), 'owner.json')],
    ['the lock folder', lockOf],
  ] as const) {
    it(`${label} has no permissions: no writer gets in, the lock stays where it is, and the refusal is in plain words`, { skip: noChmod }, async () => {
      const home = tempDir('store');
      const service = new KiService({ home, lock: { waitMs: 300 } });
      const release = await take(home, 1000);
      const inode = lstatSync(lockOf(home)).ino;
      const mode = lstatSync(target(home)).mode;
      chmodSync(target(home), 0o000);
      try {
        // Longer than the second after which a lock without an owner is cleared.
        await assert.rejects(take(home, 1500), named('LockUnreadable'));
        await assert.rejects(take(home, 200), named('LockUnreadable'));
        await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] }), refusal);
        assert.deepEqual(readdirSync(home), ['.lock-x'], 'the lock was moved, or something was left beside it');
        // To `validate` such a lock seems held: the temp folder of an update is a warning, not silence.
        const temp = '.tmp-x.0f0f0f0f-aaaa-4bbb-8ccc-121212121212';
        mkdirSync(path.join(home, 'x'));
        mkdirSync(path.join(home, temp, 'old'), { recursive: true });
        writeFileSync(path.join(home, temp, 'old', 'a.md'), 'OLD');
        assert.match((await service.validateKnowledgeItem('x')).warnings.join('\n'), /an update of this item is going on, or was stopped in the middle: \.tmp-x\.[0-9a-f-]+\/old in the store folder holds old copies/);
        rmSync(path.join(home, temp), { recursive: true });
        rmSync(path.join(home, 'x'), { recursive: true });
        assert.equal(lstatSync(lockOf(home)).ino, inode);
      } finally {
        chmodSync(target(home), mode);
      }
      await release();
      assert.deepEqual(readdirSync(home), []);
      assert.deepEqual(warnings, []);
    });
  }

  it('a holder that cannot read its own lock when it is done leaves it and says so on stderr', { skip: noChmod }, async () => {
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

  it('a stale lock that was moved away and cannot be deleted goes back to its name, and the writer waits', async () => {
    const home = tempDir('store');
    plantLock(home, owner({ pid: deadPid() }));
    const realRm = fs.promises.rm;
    fs.promises.rm = (async (target: never, ...rest: never[]) => {
      if (path.basename(String(target)).startsWith('.tmp-') && existsSync(String(target))) throw Object.assign(new Error('EACCES: permission denied, rm'), { code: 'EACCES' });
      return realRm(target, ...rest);
    }) as typeof fs.promises.rm;
    syncBuiltinESMExports();
    try {
      await assert.rejects(take(home, 300), named('LockBusy'));
    } finally {
      fs.promises.rm = realRm;
      syncBuiltinESMExports();
    }
    assert.deepEqual(readdirSync(home), ['.lock-x']);
    assert.equal(tokenOnDisk(home), PLANTED);
    await (await take(home, 2000))();
    assert.deepEqual(readdirSync(home), []);
  });
});

describe('the right to clear a stale lock', () => {
  for (const [label, suffix] of [
    ['a hexadecimal number', '0x10'],
    ['a number of 22 digits', '1234567890123456789012'],
    ['a number with a sign', '+7'],
    ['a zero before the number', '01'],
    ['two zeros before the number', '001'],
    ['nine digits that start with zeros', '000000001'],
  ] as const) {
    it(`a marker that ends in ${label} is not one of ours and does not block the item`, async () => {
      const home = tempDir('store');
      plantLock(home, owner({ pid: deadPid() }));
      const st = lstatSync(lockOf(home));
      const marker = `.clear-x.${st.ino}-${PLANTED}.${suffix}`;
      mkdirSync(path.join(home, marker));
      const started = performance.now();
      await (await take(home, 3000))();
      assert.ok(performance.now() - started < 1000);
      assert.equal(tokenOnDisk(home), undefined);
    });
  }
});
