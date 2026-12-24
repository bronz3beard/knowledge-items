// An update that fails half-way leaves the item as it was: no new artifact text beside the old metadata.
import assert from 'node:assert/strict';
import fs, { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { describe, it } from 'node:test';
import { leftovers, metadataOf, snapshot, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

const canTest = process.platform !== 'win32' && process.getuid?.() !== 0;

// Files that cannot be linked or replaced, as one held or made immutable by the system. Simulated, so that these
// tests run the same on every system.
const lockedFiles = new Set<string>();
const refuseLocked = (file: unknown, syscall: string): void => {
  if (lockedFiles.has(String(file))) throw Object.assign(new Error(`EPERM: operation not permitted, ${syscall}`), { code: 'EPERM', syscall });
};
// Review round 5: something goes wrong in the middle of an update, after the first file is in place. The hook runs
// once, right after the rename that lands on the named artifact.
let afterRename: { name: string; run: () => void } | undefined;
const { link: realLink, rename: realRename } = fs.promises;
fs.promises.link = async (from, to) => {
  refuseLocked(from, 'link');
  await realLink(from, to);
};
fs.promises.rename = async (from, to) => {
  refuseLocked(to, 'rename');
  await realRename(from, to);
  if (afterRename !== undefined && String(to).endsWith(path.join('artifacts', afterRename.name))) {
    const { run } = afterRename;
    afterRename = undefined;
    run();
  }
};
syncBuiltinESMExports();

/** The store without the item's .history: an update saves the old version there before it starts, failed or not. */
const itemFiles = (home: string): Record<string, string> => Object.fromEntries(Object.entries(snapshot(home)).filter(([name]) => !name.split(path.sep).includes('.history')));

async function item(home: string): Promise<Record<string, string>> {
  await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 'old', projectName: 'p', artifacts: [{ name: 'a.md', content: 'A' }, { name: 'b.md', content: 'B' }] });
  return itemFiles(home);
}
const update = (home: string): Promise<unknown> =>
  new KiService({ home }).upsertKnowledgeItem({
    slug: 'x',
    summary: 'new',
    artifacts: [{ name: 'a.md', content: 'A-new' }, { name: 'n.md', content: 'N' }, { name: 'b.md', content: 'B-new' }],
  });

describe('an update that fails half-way', () => {
  it('a later artifact that cannot be replaced: the earlier ones are put back', async () => {
    const home = tempDir('store');
    const before = await item(home);
    const locked = path.join(home, 'x', 'artifacts', 'b.md');
    lockedFiles.add(locked);
    try {
      await assert.rejects(update(home));
    } finally {
      lockedFiles.clear();
    }
    assert.deepEqual(itemFiles(home), before);
    assert.deepEqual(leftovers(home), []);
  });

  it('a metadata.json that cannot be replaced: the artifacts are put back', async () => {
    const home = tempDir('store');
    const before = await item(home);
    const locked = path.join(home, 'x', 'metadata.json');
    lockedFiles.add(locked);
    try {
      await assert.rejects(update(home));
    } finally {
      lockedFiles.clear();
    }
    assert.deepEqual(itemFiles(home), before);
    assert.deepEqual(leftovers(home), []);
  });

  it('an item folder that cannot be written, with an artifacts folder that can: the artifacts are put back', { skip: !canTest }, async () => {
    const home = tempDir('store');
    const before = await item(home);
    chmodSync(path.join(home, 'x'), 0o555);
    try {
      await assert.rejects(update(home));
    } finally {
      chmodSync(path.join(home, 'x'), 0o755);
    }
    assert.deepEqual(itemFiles(home), before);
    assert.deepEqual(leftovers(home), []);
  });
});

async function three(home: string): Promise<void> {
  await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 'old', projectName: 'p', artifacts: ['a', 'b', 'c'].map((n) => ({ name: `${n}.md`, content: n.toUpperCase() })) });
}
const updateThree = (home: string): Promise<unknown> =>
  new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 'new', artifacts: ['a', 'b', 'c'].map((n) => ({ name: `${n}.md`, content: `${n.toUpperCase()}-new` })) });

/** The call must say the item may be partly updated and where the old copies are; they must be there. */
async function keptAfter(home: string, call: Promise<unknown>): Promise<string> {
  let message = '';
  await assert.rejects(call, (error: Error) => {
    message = error.message;
    return error.name === 'KiError';
  });
  const match = /^"x" may be partly updated\. The update failed \(permission denied\), and the old files could not be put back \(permission denied\)\. The old copies are kept in (.+)\. Compare them with the item, then delete that folder\.$/.exec(message);
  assert.ok(match, message);
  const kept = match[1] as string;
  assert.equal(path.dirname(kept), home);
  assert.match(path.basename(kept), /^\.kept\.x\.[0-9a-f]{8}$/);
  return kept;
}

describe('an update whose undo fails too', () => {
  it('a file that cannot be put back: its old text is kept, and the error says where', async () => {
    const home = tempDir('store');
    await three(home);
    const a = path.join(home, 'x', 'artifacts', 'a.md');
    const b = path.join(home, 'x', 'artifacts', 'b.md');
    lockedFiles.add(b);
    afterRename = { name: 'a.md', run: () => lockedFiles.add(a) };
    try {
      const kept = await keptAfter(home, updateThree(home));
      assert.deepEqual(readdirSync(kept), ['a.md']);
      assert.equal(readFileSync(path.join(kept, 'a.md'), 'utf8'), 'A');
      assert.equal(readFileSync(a, 'utf8'), 'A-new', 'the new text could not be taken back');
      assert.deepEqual(readdirSync(home).sort(), [path.basename(kept), 'x'], 'no lock and no temp entry are left');
      const check = await new KiService({ home }).validateKnowledgeItem('x');
      assert.deepEqual(check.errors, [`an update failed half-way and the item may be partly updated: the old copies are in ${path.basename(kept)} in the store folder. Compare them with the item, then delete that folder`]);
      rmSync(kept, { recursive: true });
      // a.md still holds the new text beside the old metadata.json: contentHash shows it, and names the saved version.
      const [version] = await new KiService({ home }).listHistory('x');
      assert.deepEqual((await new KiService({ home }).validateKnowledgeItem('x')).errors, [
        `the summary or artifacts do not match contentHash: an update was stopped half-way, or a file was changed by hand. If no update is going on, restore the newest saved version with "knowledge-items restore x ${version?.version}", or, if the files were changed on purpose, save the item again to record them`,
      ]);
    } finally {
      lockedFiles.clear();
    }
  });

  it('an artifacts folder that turns read-only in the middle: every old text is kept', { skip: !canTest }, async () => {
    const home = tempDir('store');
    await three(home);
    const dir = path.join(home, 'x', 'artifacts');
    afterRename = { name: 'a.md', run: () => chmodSync(dir, 0o555) };
    try {
      const kept = await keptAfter(home, updateThree(home));
      assert.deepEqual(readdirSync(kept), ['a.md']);
      assert.equal(readFileSync(path.join(kept, 'a.md'), 'utf8'), 'A');
      assert.equal(metadataOf(home, 'x').summary, 'old');
      assert.deepEqual(readdirSync(home).sort(), [path.basename(kept), 'x']);
    } finally {
      chmodSync(dir, 0o755);
    }
  });

  it('a later target that turns into a folder in the middle: plain words, and the item is put back', { skip: !canTest }, async () => {
    const home = tempDir('store');
    await three(home);
    const b = path.join(home, 'x', 'artifacts', 'b.md');
    afterRename = {
      name: 'a.md',
      run: () => {
        rmSync(b);
        mkdirSync(b);
      },
    };
    await assert.rejects(updateThree(home), /^KiError: The artifact "b\.md" cannot be written: artifacts\/b\.md in "x" is not a regular file\.$/);
    assert.equal(readFileSync(path.join(home, 'x', 'artifacts', 'a.md'), 'utf8'), 'A');
    assert.equal(readFileSync(path.join(home, 'x', 'artifacts', 'c.md'), 'utf8'), 'C');
    assert.equal(metadataOf(home, 'x').summary, 'old');
    assert.deepEqual(leftovers(home), []);
    assert.ok(existsSync(b));
  });
});
