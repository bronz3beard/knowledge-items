// The lock, step by step. One caller ("B") is stopped at chosen file calls, and the test changes the lock under it
// there. Also: things at the lock's name that are not a lock of this package.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import fs, { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { changeTimesOnDisk, snapshot, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';
import { LockBusy, acquireLock } from '../src/lock.js';

type Kind = 'read the owner' | 'make a marker' | 'move the lock away' | 'rename onto the lock';
const caller = new AsyncLocalStorage<string>();
let atPause: ((kind: Kind) => Promise<void>) | undefined;
const real = { open: fs.promises.open, rename: fs.promises.rename, mkdir: fs.promises.mkdir };

/** Caller B stops here; the test's step runs as nobody, so its own file calls are not stopped. */
async function pause(kind: Kind): Promise<void> {
  if (caller.getStore() !== 'B' || atPause === undefined) return;
  const step = atPause;
  await caller.exit(() => step(kind));
}
const isLock = (file: unknown): boolean => path.basename(String(file)).startsWith('.lock-');
fs.promises.open = (async (file: never, ...rest: never[]) => {
  if (path.basename(String(file)) === 'owner.json') await pause('read the owner');
  return real.open(file, ...rest);
}) as typeof fs.promises.open;
fs.promises.mkdir = (async (dir: never, ...rest: never[]) => {
  if (path.basename(String(dir)) === 'clearing' || path.basename(String(dir)).startsWith('.clear-')) await pause('make a marker');
  return real.mkdir(dir, ...rest);
}) as typeof fs.promises.mkdir;
fs.promises.rename = async (from, to) => {
  if (isLock(from)) await pause('move the lock away');
  else if (isLock(to)) await pause('rename onto the lock');
  return real.rename(from, to);
};
syncBuiltinESMExports();

const warnings: string[] = [];
const realStderrWrite = process.stderr.write.bind(process.stderr);
process.stderr.write = ((chunk: string | Uint8Array, ...rest: never[]) => {
  if (String(chunk).startsWith('knowledge-items:')) {
    warnings.push(String(chunk));
    return true;
  }
  return realStderrWrite(chunk, ...rest);
}) as typeof process.stderr.write;

let inside: string[] = [];
afterEach(() => {
  atPause = undefined;
  inside = [];
  warnings.length = 0;
});

interface Held {
  who: string;
  token: string;
  release: () => Promise<void>;
}
const lockOf = (home: string): string => path.join(home, '.lock-x');
const tokenOnDisk = (home: string): string | undefined => {
  try {
    return (JSON.parse(readFileSync(path.join(lockOf(home), 'owner.json'), 'utf8')) as { token: string }).token;
  } catch {
    return undefined;
  }
};

/** Takes the lock as `who`. Fails the test when someone else is inside at that moment. */
async function take(home: string, who: string, options: { waitMs?: number; staleMs?: number } = {}): Promise<Held> {
  const release = await acquireLock({ home, slug: 'x', waitMs: 5000, ...options });
  inside.push(who);
  assert.deepEqual(inside, [who], `${inside.join(' and ')} hold the lock together`);
  return {
    who,
    token: tokenOnDisk(home) as string,
    release: async () => {
      inside = inside.filter((name) => name !== who);
      await release();
    },
  };
}

/** B tries for the lock and gives it back at once. The result says how it went. */
const bTries = (home: string, options: { waitMs: number; staleMs?: number }): Promise<'took it' | 'busy'> =>
  caller.run('B', () =>
    take(home, 'B', options).then(
      async (held) => {
        await held.release();
        return 'took it' as const;
      },
      (error: unknown) => {
        if (error instanceof LockBusy) return 'busy' as const;
        throw error;
      }
    )
  );

/** A lock as a process that is gone would have left it, or with any other owner. */
function plantLock(home: string, owner: Record<string, unknown> | string | undefined): void {
  mkdirSync(lockOf(home), { recursive: true });
  if (owner !== undefined) writeFileSync(path.join(lockOf(home), 'owner.json'), typeof owner === 'string' ? owner : JSON.stringify(owner));
}
const deadPid = (): number => Number(execFileSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }));
/** The id of a lock the tests plant by hand. Built from parts, so that it does not look like a secret to the publish scan. */
const PLANTED = ['11111111', '2222', '4333', '8444', '555555555555'].join('-');
const PATH_LIKE = ['..', '..', 'outside'].join('/');
const owner = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ token: PLANTED, pid: process.pid, host: os.hostname(), at: new Date().toISOString(), ...over });

describe('the lock changes hands while another caller is in the middle of looking at it', () => {
  it('at every stop of B the lock is given back or taken by a new holder: B never gets in beside one, and no lock is left', async () => {
    const home = tempDir('store');
    let holder: Held | undefined = await take(home, 'A');
    let turn = 0;
    const seenKinds = new Set<Kind>();
    atPause = async (kind) => {
      seenKinds.add(kind);
      if (turn >= 14) return;
      turn += 1;
      if (holder !== undefined) {
        await holder.release();
        holder = undefined;
      } else {
        holder = await take(home, `holder ${turn}`, { waitMs: 500 });
      }
    };
    const outcome = await bTries(home, { waitMs: 700 });
    atPause = undefined;
    // Whatever B did, the holder the test put there last is still the owner on disk, and nothing was made in its lock.
    if (holder !== undefined) {
      assert.equal(outcome, 'busy');
      assert.equal(tokenOnDisk(home), (holder as Held).token, 'the lock of the live holder was moved or replaced');
      assert.deepEqual(readdirSync(lockOf(home)), ['owner.json']);
      await (holder as Held).release();
    }
    assert.ok(seenKinds.has('read the owner'));
    assert.deepEqual(readdirSync(home), [], 'a lock nobody holds, or a marker, was left');
    assert.deepEqual(warnings, []);
  });

  it('released just before B reads its owner: B does not take a lock that is gone for a stale one', async () => {
    const home = tempDir('store');
    const a = await take(home, 'A');
    let c: Held | undefined;
    let stops = 0;
    atPause = async (kind) => {
      stops += 1;
      if (stops === 1) {
        assert.equal(kind, 'read the owner');
        await a.release();
      }
      // The next time B is about to touch the lock, a new live holder has it.
      if (stops === 2) c = await take(home, 'C');
    };
    assert.equal(await bTries(home, { waitMs: 300 }), 'busy');
    atPause = undefined;
    assert.equal(tokenOnDisk(home), c?.token);
    assert.deepEqual(readdirSync(lockOf(home)), ['owner.json'], 'nothing was made inside the live lock');
    await c?.release();
    assert.deepEqual(readdirSync(home), []);
    assert.deepEqual(warnings, []);
  });
});

describe('a lock that was left behind is cleared by one caller at a time', () => {
  it('B is stopped just before it moves the lock away; C cannot clear it meanwhile; both get the lock, one after the other', async () => {
    const home = tempDir('store');
    plantLock(home, owner({ pid: deadPid() }));
    let c: Promise<void> | undefined;
    atPause = async (kind) => {
      if (kind !== 'move the lock away' || c !== undefined) return;
      c = take(home, 'C', { waitMs: 3000 }).then((held) => held.release());
      // C has every chance to clear the lock itself while B is stopped. It must not.
      await new Promise((resolve) => setTimeout(resolve, 150));
      assert.equal(tokenOnDisk(home), PLANTED, 'the stale lock was cleared by a second caller');
    };
    const b = bTries(home, { waitMs: 3000 });
    assert.equal(await b, 'took it');
    await c;
    assert.ok(c !== undefined, 'B was stopped where the test expected');
    assert.deepEqual(readdirSync(home), [], 'no lock and no marker left');
  });

  it('an old lock is given back by its holder, and a new holder takes it, just before B moves it away: the new lock goes back', async () => {
    const home = tempDir('store');
    plantLock(home, owner());
    changeTimesOnDisk(lockOf(home), (st) => {
      st.birthtimeMs -= 600_000;
      st.mtimeMs -= 600_000;
    });
    let c: Held | undefined;
    atPause = async (kind) => {
      if (kind !== 'move the lock away' || c !== undefined) return;
      renameSync(lockOf(home), path.join(home, 'old-lock'));
      rmSync(path.join(home, 'old-lock'), { recursive: true });
      c = await take(home, 'C');
    };
    assert.equal(await bTries(home, { waitMs: 300 }), 'busy');
    atPause = undefined;
    assert.equal(tokenOnDisk(home), c?.token, 'the live lock of C is not where it was');
    await c?.release();
    assert.deepEqual(readdirSync(home), []);
    assert.deepEqual(warnings, [], 'C gave its own lock back, so it has nothing to warn about');
  });
});

describe('what counts as left behind', () => {
  it('a living process on this machine with a fresh time is not', async () => {
    const home = tempDir('store');
    plantLock(home, owner());
    await assert.rejects(take(home, 'A', { waitMs: 200 }), LockBusy);
    assert.equal(tokenOnDisk(home), PLANTED);
  });

  for (const [label, content] of [
    ['no owner file', undefined],
    ['an owner file that is not JSON', '{'],
    ['an owner whose token is a path', JSON.stringify(owner({ token: PATH_LIKE, pid: 1 }))],
  ] as const) {
    it(`${label}: only after it has stayed like that for a second`, async () => {
      const outside = tempDir('outside');
      const home = path.join(outside, 'deep', 'store');
      mkdirSync(home, { recursive: true });
      plantLock(home, content);
      await assert.rejects(take(home, 'early', { waitMs: 500 }), LockBusy, 'it was cleared before the second was over');
      const started = Date.now();
      await (await take(home, 'A', { waitMs: 6000 })).release();
      assert.ok(Date.now() - started < 2500);
      assert.deepEqual(readdirSync(home), []);
      assert.deepEqual(readdirSync(outside), ['deep'], 'nothing was made outside the store');
      assert.deepEqual(readdirSync(path.join(outside, 'deep')), ['store']);
    });
  }
});

describe('a holder whose lock is gone when it is done', () => {
  it('says so on stderr and does not fail', async () => {
    const home = tempDir('store');
    const a = await take(home, 'A');
    rmSync(lockOf(home), { recursive: true });
    await a.release();
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0], 'knowledge-items: the lock of "x" could not be given back when its write ended: it was no longer held by this process, or it could not be read, or it could not be removed. Another process may have written the item at the same time.\n');
  });
});

describe('something at the name of the lock that is not a folder', () => {
  const cases: Array<[string, (home: string, outside: string) => void]> = [
    ['a link to a folder outside the store', (home, outside) => symlinkSync(outside, lockOf(home))],
    [
      'a link to an outside folder that looks like a fresh lock',
      (home, outside) => {
        writeFileSync(path.join(outside, 'owner.json'), JSON.stringify(owner()));
        symlinkSync(outside, lockOf(home));
      },
    ],
    ['a link to nothing', (home, outside) => symlinkSync(path.join(outside, 'missing'), lockOf(home))],
    ['a plain file', (home) => writeFileSync(lockOf(home), 'x')],
  ];
  for (const [label, plant] of cases) {
    it(`${label}: the write is refused at once in plain words, and nothing outside the store is touched`, async () => {
      const home = tempDir('store');
      const outside = tempDir('outside');
      writeFileSync(path.join(outside, 'precious.txt'), 'keep');
      const service = new KiService({ home });
      await service.upsertKnowledgeItem({ slug: 'x', summary: 'before', artifacts: [] });
      plant(home, outside);
      const before = [snapshot(outside), snapshot(path.join(home, 'x'))];
      const refusal = /^KiError: The store holds "\.lock-x", which is not a folder made by this package: it is a link or a file\. Nothing was changed\. Remove it, then try again\.$/;
      const started = Date.now();
      await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 'after', artifacts: [{ name: 'a.md', content: 'A' }] }), refusal);
      await assert.rejects(service.setApproval('x', 'human-approved', 'lead'), refusal);
      assert.ok(Date.now() - started < 1000, 'no waiting');
      assert.deepEqual([snapshot(outside), snapshot(path.join(home, 'x'))], before);
      assert.deepEqual(readdirSync(home).sort(), ['.lock-x', 'x'], 'no marker and no temp entry');
      assert.ok(existsSync(path.join(outside, 'precious.txt')));
    });
  }
});

describe('validate and an update that was killed in the middle', () => {
  it('reports the temp folder that holds the only old copies, but not while a writer is at work', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [{ name: 'a.md', content: 'NEW-A' }] });
    const temp = '.tmp-x.0f0f0f0f-aaaa-4bbb-8ccc-121212121212';
    mkdirSync(path.join(home, temp, 'old'), { recursive: true });
    mkdirSync(path.join(home, temp, 'new'));
    writeFileSync(path.join(home, temp, 'old', 'a.md'), 'OLD-A');
    const message = `an update of this item was stopped in the middle: the old copies of the artifacts it had replaced are in ${temp}/old in the store folder. Compare them with the item, then delete ${temp}`;
    assert.deepEqual((await service.validateKnowledgeItem('x')).errors, [message]);
    assert.deepEqual((await service.validateAll()).map((v) => v.ok), [false]);
    // The same folder while a lock seems held: a writer at work, or a lock whose process id now belongs to another
    // process. Nobody can tell the two apart, so it is a warning that names the folder.
    const held = await take(home, 'A');
    const checked = await service.validateKnowledgeItem('x');
    assert.deepEqual([checked.ok, checked.errors], [true, []]);
    assert.deepEqual(checked.warnings, [
      `an update of this item is going on, or was stopped in the middle: ${temp}/old in the store folder holds old copies of its artifacts. If no write is going on, compare them with the item, then delete ${temp}`,
    ]);
    await held.release();
    // Old copies of another item, and a temp folder with nothing in old/, are not this item's problem.
    rmSync(path.join(home, temp, 'old', 'a.md'));
    mkdirSync(path.join(home, '.tmp-x-other.0f0f0f0f-aaaa-4bbb-8ccc-121212121212', 'old'), { recursive: true });
    writeFileSync(path.join(home, '.tmp-x-other.0f0f0f0f-aaaa-4bbb-8ccc-121212121212', 'old', 'a.md'), 'OLD');
    assert.deepEqual((await service.validateKnowledgeItem('x')).errors, []);
  });

  it('never looks through a link: a temp name, or its old folder, that is a link to a folder outside the store is passed over', async () => {
    const home = tempDir('store');
    const outside = tempDir('outside');
    mkdirSync(path.join(outside, 'old'));
    writeFileSync(path.join(outside, 'old', 'a.md'), 'OUTSIDE');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }] });
    symlinkSync(outside, path.join(home, '.tmp-x.0f0f0f0f-aaaa-4bbb-8ccc-121212121212'));
    mkdirSync(path.join(home, '.tmp-x.1f1f1f1f-aaaa-4bbb-8ccc-121212121212'));
    symlinkSync(path.join(outside, 'old'), path.join(home, '.tmp-x.1f1f1f1f-aaaa-4bbb-8ccc-121212121212', 'old'));
    const read: string[] = [];
    const realReaddir = fs.promises.readdir;
    fs.promises.readdir = (async (dir: never, ...rest: never[]) => {
      read.push(realpathSync(String(dir)));
      return realReaddir(dir, ...rest);
    }) as typeof fs.promises.readdir;
    syncBuiltinESMExports();
    try {
      assert.deepEqual(await service.validateKnowledgeItem('x'), { slug: 'x', ok: true, errors: [], warnings: [] });
    } finally {
      fs.promises.readdir = realReaddir;
      syncBuiltinESMExports();
    }
    assert.deepEqual(read.filter((dir) => dir.startsWith(realpathSync(outside))), [], 'a folder outside the store was listed');
  });

  it('an update names its temp folder after the item', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: 'a.md', content: 'A' }] });
    const seen: string[] = [];
    atPause = async () => undefined;
    const realRename = fs.promises.rename;
    fs.promises.rename = async (from, to) => {
      seen.push(...readdirSync(home).filter((name) => name.startsWith('.tmp-x.')));
      return realRename(from, to);
    };
    syncBuiltinESMExports();
    try {
      await service.upsertKnowledgeItem({ slug: 'x', summary: 's2', artifacts: [{ name: 'a.md', content: 'A2' }] });
    } finally {
      fs.promises.rename = realRename;
      syncBuiltinESMExports();
    }
    assert.ok(seen.length > 0 && seen.every((name) => /^\.tmp-x\.[0-9a-f-]{36}$/.test(name)), JSON.stringify(seen));
    assert.deepEqual(readdirSync(home), ['x']);
  });
});
