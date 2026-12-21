// A child process for the tests that need real processes. It says READY, waits for one line on stdin so that
// several children can start at the same moment, does what W_SPEC asks, and prints one JSON line.
import fs, { mkdirSync, readdirSync, rmdirSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { KiService, type UpsertKiInput } from '../src/index.js';
import { acquireLock, type LockOptions } from '../src/lock.js';

interface Spec {
  op: 'upsert' | 'approve' | 'hold' | 'critical';
  slug: string;
  input?: UpsertKiInput;
  by?: string;
  lock?: LockOptions;
  sentinel?: string;
  /** How many times 'critical' goes in and out. */
  rounds?: number;
  /** Slows this process's reads of a lock's owner and its renames of a lock, by up to so many milliseconds. */
  delay?: { read: number; rename: number };
}

const spec = JSON.parse(process.env.W_SPEC ?? '{}') as Spec;
const say = (value: unknown): void => void process.stdout.write(`${JSON.stringify(value)}\n`);

if (spec.delay) {
  const { read, rename } = spec.delay;
  const real = { open: fs.promises.open, rename: fs.promises.rename };
  fs.promises.open = (async (file: never, ...rest: never[]) => {
    if (String(file).endsWith('owner.json')) await sleep(Math.random() * read);
    return real.open(file, ...rest);
  }) as typeof fs.promises.open;
  fs.promises.rename = async (from, to) => {
    if (String(from).includes('.lock-') || String(to).includes('.lock-')) await sleep(Math.random() * rename);
    return real.rename(from, to);
  };
  syncBuiltinESMExports();
}

process.stdout.write('READY\n');
await new Promise((resolve) => process.stdin.once('data', resolve));
try {
  const service = new KiService({ lock: spec.lock });
  if (spec.op === 'upsert' && spec.input) await service.upsertKnowledgeItem(spec.input);
  if (spec.op === 'approve') await service.setApproval(spec.slug, 'human-approved', spec.by);
  if (spec.op === 'hold') {
    // Takes the lock and keeps it until the test kills this process.
    await acquireLock({ home: service.home, slug: spec.slug });
    say({ held: true });
    await sleep(600_000);
  }
  if (spec.op === 'critical' && spec.sentinel) {
    // Inside the lock: a folder of this process in a shared folder. Two folders there mean two processes inside.
    const mine = `${spec.sentinel}/${process.pid}`;
    let overlaps = 0;
    for (let round = 0; round < (spec.rounds ?? 1); round++) {
      const release = await acquireLock({ home: service.home, slug: spec.slug, ...spec.lock });
      mkdirSync(mine);
      if (readdirSync(spec.sentinel).length > 1) overlaps += 1;
      await sleep(spec.rounds === undefined ? 10 : 0);
      if (readdirSync(spec.sentinel).length > 1) overlaps += 1;
      rmdirSync(mine);
      await release();
    }
    if (overlaps > 0) {
      say({ ok: false, message: `two processes held the lock at the same time, ${overlaps} times` });
      process.exit(0);
    }
  }
  say({ ok: true });
} catch (error) {
  say({ ok: false, ki: (error as Error).name === 'KiError', message: (error as Error).message });
}
process.exit(0);
