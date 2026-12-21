// One writer per item. Real processes start at the same moment; what they report must be what is on disk.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { childEnv, tempDir } from './helpers.js';
import { KiService, copyItemsFromRoots, isValidSlug, validateMetadata, type KiArtifact } from '../src/index.js';

const CHILD = path.resolve(import.meta.dirname, 'writer-child.js');
const ROUNDS = 30;

interface Result {
  ok?: boolean;
  held?: boolean;
  ki?: boolean;
  message?: string;
}
interface Started {
  child: ChildProcess;
  go: () => void;
  /** The next JSON line the child prints. */
  line: () => Promise<Result>;
  closed: Promise<void>;
}

function start(home: string, spec: Record<string, unknown>): Promise<Started> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CHILD], { env: { ...childEnv(home), W_SPEC: JSON.stringify(spec) } });
    const lines: string[] = [];
    const waiting: Array<(result: Result) => void> = [];
    let buffer = '';
    let ready = false;
    const closed = new Promise<void>((done) => child.on('close', () => done()));
    const started: Started = {
      child,
      go: () => void child.stdin.write('GO\n'),
      line: () => new Promise((got) => (lines.length > 0 ? got(JSON.parse(lines.shift() as string) as Result) : waiting.push(got))),
      closed,
    };
    child.stderr.on('data', (chunk: Buffer) => process.stderr.write(chunk));
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        if (!ready) {
          ready = true;
          resolve(started);
        } else if (waiting.length > 0) (waiting.shift() as (result: Result) => void)(JSON.parse(line) as Result);
        else lines.push(line);
      }
    });
  });
}

/** Starts every spec as its own process, lets them go at the same moment, and gives back what each reported. */
async function together(home: string, specs: Array<Record<string, unknown>>): Promise<Result[]> {
  const all = await Promise.all(specs.map((spec) => start(home, spec)));
  for (const one of all) one.go();
  const results = await Promise.all(all.map((one) => one.line()));
  await Promise.all(all.map((one) => one.closed));
  return results;
}

const A = (name: string, content: string): KiArtifact => ({ name, content });
const dotNames = (home: string): string[] => readdirSync(home).filter((name) => name.startsWith('.'));

/** What is on disk must be exactly what the successful writers reported, on top of what was there before. */
function checkDisk(o: { home: string; slug: string; before: Record<string, string>; writers: KiArtifact[][]; results: Result[]; round: number }): void {
  const dir = path.join(o.home, o.slug, 'artifacts');
  const disk = Object.fromEntries(readdirSync(dir).map((name) => [name, readFileSync(path.join(dir, name), 'utf8')]));
  const state = `round ${o.round}: results ${JSON.stringify(o.results.map((r) => (r.ok ? 'OK' : r.message)))}, disk ${JSON.stringify(disk)}`;
  const done = o.writers.filter((_, i) => o.results[i]?.ok);
  const textsOf = (name: string): string[] => done.flatMap((artifacts) => artifacts.filter((a) => a.name === name).map((a) => a.content));
  for (const result of o.results) assert.ok(result.ok || result.ki, `a call failed with something else than a refusal. ${state}`);
  for (const artifacts of done) {
    for (const artifact of artifacts) assert.ok(artifact.name in disk, `${artifact.name} was reported written and is not there. ${state}`);
  }
  for (const [name, text] of Object.entries(disk)) {
    const allowed = textsOf(name);
    if (allowed.length > 0) assert.ok(allowed.includes(text), `${name} holds text that no successful writer gave it. ${state}`);
    else assert.equal(text, o.before[name], `${name} was changed or made by a call that was refused. ${state}`);
  }
  for (const name of Object.keys(o.before)) assert.ok(name in disk, `${name} is gone. ${state}`);
  const metadata = JSON.parse(readFileSync(path.join(o.home, o.slug, 'metadata.json'), 'utf8')) as { summary: string };
  assert.deepEqual(validateMetadata(metadata).errors, [], state);
  const summaries = o.writers.map((_, i) => `w${i}`).filter((_, i) => o.results[i]?.ok);
  assert.ok(summaries.length === 0 ? metadata.summary === 'before' : summaries.includes(metadata.summary), `the summary is ${metadata.summary}. ${state}`);
  assert.deepEqual(dotNames(o.home), [], state);
}

const CASES: Array<{ id: string; writers: KiArtifact[][]; mostDone: number }> = [
  { id: 'a replaced file with a new twin name', writers: [[A('base.md', 'W0-base'), A('Fresh.md', 'W0-new')], [A('base.md', 'W1-base'), A('fresh.md', 'W1-new')]], mostDone: 1 },
  { id: 'a refused call leaves nothing', writers: [[A('same.md', 'W0-same'), A('qq.md', 'W0')], [A('same.md', 'W1-same'), A('Qq.md', 'W1')], [A('QQ.md', 'W2')]], mostDone: 1 },
  { id: 'one plain replace beside two twins', writers: [[A('base.md', 'W0-base')], [A('base.md', 'W1-base'), A('Twin.md', 'W1-twin')], [A('twin.md', 'W2-twin')]], mostDone: 2 },
  {
    id: 'six writers, each a replace and a twin',
    writers: ['Zed.md', 'zed.md', 'ZED.md', 'zEd.md', 'zeD.md', 'ZeD.md'].map((name, i) => (i % 2 ? [A('base.md', `W${i}-base`), A(name, `W${i}`)] : [A(name, `W${i}`), A('base.md', `W${i}-base`)])),
    mostDone: 1,
  },
];

describe('writers of one item at the same moment', () => {
  for (const one of CASES) {
    it(`${one.id}: what is reported is what is on disk (${ROUNDS} rounds)`, async () => {
      const store = tempDir('store');
      // On a disk that keeps letter case apart the twins are separate files, so every writer may succeed.
      const probe = tempDir('probe');
      mkdirSync(path.join(probe, 'Probe'));
      const mergesCase = existsSync(path.join(probe, 'probe'));
      for (let round = 0; round < ROUNDS; round++) {
        const slug = `item-${round}`;
        await new KiService({ home: store }).upsertKnowledgeItem({ slug, summary: 'before', artifacts: [A('base.md', 'BASE'), A('keep.md', 'KEEP')] });
        const results = await together(store, one.writers.map((artifacts, i) => ({ op: 'upsert', slug, input: { slug, summary: `w${i}`, artifacts } })));
        const done = results.filter((r) => r.ok).length;
        assert.ok(done >= 1, `round ${round}: nobody succeeded: ${JSON.stringify(results)}`);
        if (mergesCase) assert.ok(done <= one.mostDone, `round ${round}: ${done} writers succeeded`);
        checkDisk({ home: store, slug, before: { 'base.md': 'BASE', 'keep.md': 'KEEP' }, writers: one.writers, results, round });
      }
    });
  }

  it(`an update and an approval: an approval that reported success is there afterwards (${ROUNDS} rounds)`, async () => {
    const home = tempDir('store');
    for (let round = 0; round < ROUNDS; round++) {
      const slug = `item-${round}`;
      await new KiService({ home }).upsertKnowledgeItem({ slug, summary: 'before', artifacts: [A('a.md', 'A'.repeat(50_000))] });
      const results = await together(home, [
        { op: 'upsert', slug, input: { slug, summary: 'after', artifacts: [A('a.md', 'B'.repeat(50_000))] } },
        { op: 'approve', slug, by: 'lead' },
      ]);
      assert.deepEqual(results, [{ ok: true }, { ok: true }], `round ${round}`);
      const metadata = JSON.parse(readFileSync(path.join(home, slug, 'metadata.json'), 'utf8')) as { summary: string; approval?: { status: string; by: string } };
      assert.equal(metadata.approval?.status, 'human-approved', `round ${round}: the approval is gone`);
      assert.equal(metadata.approval?.by, 'lead');
      assert.equal(metadata.summary, 'after', `round ${round}: the update is gone`);
      assert.deepEqual(dotNames(home), []);
    }
  });
});

/** A lock whose owner was killed while holding it. */
async function lockOfKilledProcess(home: string, slug: string): Promise<void> {
  const holder = await start(home, { op: 'hold', slug });
  holder.go();
  assert.deepEqual(await holder.line(), { held: true });
  holder.child.kill('SIGKILL');
  await holder.closed;
  assert.deepEqual(dotNames(home), [`.lock-${slug}`], 'the killed process left its lock');
}

describe('a lock left behind', () => {
  it(`by a killed process: the next write clears it and goes on (${ROUNDS} rounds)`, async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'before', artifacts: [] });
    for (let round = 0; round < ROUNDS; round++) {
      await lockOfKilledProcess(home, 'x');
      const started = Date.now();
      if (round % 2 === 0) await service.upsertKnowledgeItem({ slug: 'x', summary: `round ${round}`, artifacts: [A('a.md', `text ${round}`)] });
      else await service.setApproval('x', 'human-approved', `r${round}`);
      assert.ok(Date.now() - started < 2000, `round ${round} waited ${Date.now() - started} ms`);
      assert.deepEqual(dotNames(home), []);
    }
    assert.equal((await service.readKnowledgeItem('x'))?.metadata.summary, `round ${ROUNDS - 2}`);
  });

  it(`three processes clear one such lock: never two inside at once (${ROUNDS} rounds)`, async () => {
    const home = tempDir('store');
    mkdirSync(home, { recursive: true });
    const sentinel = tempDir('sentinel');
    for (let round = 0; round < ROUNDS; round++) {
      await lockOfKilledProcess(home, 'x');
      const results = await together(home, [0, 1, 2].map(() => ({ op: 'critical', slug: 'x', sentinel })));
      assert.deepEqual(results, [{ ok: true }, { ok: true }, { ok: true }], `round ${round}`);
      assert.deepEqual(dotNames(home), []);
    }
  });

  it('by a process that is still there, but older than the stale age: it is taken over', async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 'before', artifacts: [] });
    const holder = await start(home, { op: 'hold', slug: 'x' });
    holder.go();
    await holder.line();
    try {
      await new Promise((resolve) => setTimeout(resolve, 250));
      await new KiService({ home, lock: { staleMs: 200, waitMs: 2000 } }).upsertKnowledgeItem({ slug: 'x', summary: 'after', artifacts: [] });
      assert.equal((await new KiService({ home }).readKnowledgeItem('x'))?.metadata.summary, 'after');
      assert.deepEqual(dotNames(home), []);
    } finally {
      holder.child.kill('SIGKILL');
      await holder.closed;
    }
  });
});

describe('a lock held by a living process', () => {
  it(`a write waits for a stated time, then fails in plain words and changes nothing (${ROUNDS} rounds)`, async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 'before', artifacts: [A('a.md', 'A')] });
    const holder = await start(home, { op: 'hold', slug: 'x' });
    holder.go();
    await holder.line();
    const impatient = new KiService({ home, lock: { waitMs: 60 } });
    const refusal = /^KiError: "x" is being written by another process, and it did not finish within 0\.06 seconds\. Nothing was changed\. Try again\.$/;
    try {
      for (let round = 0; round < ROUNDS; round++) {
        const started = Date.now();
        if (round % 2 === 0) await assert.rejects(impatient.upsertKnowledgeItem({ slug: 'x', summary: 'after', artifacts: [A('a.md', 'new')] }), refusal);
        else await assert.rejects(impatient.setApproval('x', 'human-approved', 'lead'), refusal);
        const waited = Date.now() - started;
        assert.ok(waited >= 60 && waited < 1500, `round ${round} waited ${waited} ms`);
      }
      const item = await new KiService({ home }).readKnowledgeItem('x');
      assert.equal(item?.metadata.summary, 'before');
      assert.equal(item?.metadata.approval, undefined);
      assert.deepEqual(item?.artifacts, [A('a.md', 'A')]);
      assert.deepEqual(dotNames(home), ['.lock-x'], 'only the holder\'s lock, no temp entry');
    } finally {
      holder.child.kill('SIGKILL');
      await holder.closed;
    }
  });

  it('readers take no lock and do not see it: list, read, validate and copy', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 'before', projectName: 'p', artifacts: [A('a.md', 'A')] });
    const holder = await start(home, { op: 'hold', slug: 'x' });
    holder.go();
    await holder.line();
    try {
      assert.deepEqual(await service.listKnowledgeItems(), [{ slug: 'x', summary: 'before', projectName: 'p' }]);
      assert.equal((await service.readKnowledgeItem('x'))?.artifacts.length, 1);
      assert.deepEqual((await service.validateAll()).map((v) => [v.slug, v.ok]), [['x', true]]);
      // A store given as a root to copy from: its lock and temp entries are not items and are not reported.
      const other = path.join(tempDir('other'), 'store');
      const report = await copyItemsFromRoots({ roots: [home], home: other });
      assert.deepEqual([report.copied, report.skipped], [['x'], []]);
      assert.deepEqual(readdirSync(other), ['x']);
    } finally {
      holder.child.kill('SIGKILL');
      await holder.closed;
    }
  });

  it('no slug can be the name of a lock, a temp entry or a kept folder', () => {
    for (const name of ['.lock-x', '.tmp-x', '.kept.x.1', 'lock.x']) assert.equal(isValidSlug(name), false);
  });
});

describe('slow file calls', () => {
  for (const delay of [{ read: 0, rename: 0 }, { read: 10, rename: 0 }, { read: 10, rename: 10 }]) {
    it(`four processes go in and out 15 times each, reads slowed by up to ${delay.read} ms and renames by up to ${delay.rename} ms: never two inside, no lock left`, async () => {
      const home = tempDir('store');
      const sentinel = tempDir('sentinel');
      const results = await together(home, [0, 1, 2, 3].map(() => ({ op: 'critical', slug: 'x', sentinel, rounds: 15, delay, lock: { waitMs: 60_000 } })));
      assert.deepEqual(results, [{ ok: true }, { ok: true }, { ok: true }, { ok: true }]);
      assert.deepEqual(dotNames(home), [], 'no lock of a process that is done, and no temp entry');
    });
  }
});
