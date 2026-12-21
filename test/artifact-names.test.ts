// Artifact names: two names that are one file on some file systems, and names that do not show what they are.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

const composed = `caf${String.fromCodePoint(0xe9)}.md`;
const decomposed = `cafe${String.fromCodePoint(0x301)}.md`;

describe('artifact names that are the same file on some file systems', () => {
  it('refuses A.md with a.md in one call, and writes nothing', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await assert.rejects(
      service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: 'A.md', content: 'upper' }, { name: 'a.md', content: 'lower' }] }),
      /^KiError: The artifact names "A\.md" and "a\.md" are the same file on some file systems\. Use names that differ in more than letter case or accents\.$/
    );
    assert.ok(!existsSync(path.join(home, 'x')));
  });

  it('refuses a composed name with its decomposed twin', async () => {
    assert.notEqual(composed, decomposed);
    const service = new KiService({ home: tempDir('store') });
    await assert.rejects(
      service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: composed, content: '1' }, { name: decomposed, content: '2' }] }),
      /are the same file on some file systems/
    );
  });

  it('refuses a new name that collides with a different existing file, and keeps that file', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: 'Notes.md', content: 'first' }] });
    await assert.rejects(
      service.upsertKnowledgeItem({ slug: 'x', summary: 's2', artifacts: [{ name: 'notes.md', content: 'second' }] }),
      /^KiError: The artifact name "notes\.md" collides with the existing file "Notes\.md" of "x"\. Use that exact name to replace it, or another name\.$/
    );
    assert.deepEqual(readdirSync(path.join(home, 'x', 'artifacts')), ['Notes.md']);
    assert.equal((await service.readKnowledgeItem('x'))?.artifacts[0]?.content, 'first');
    assert.equal((await service.readKnowledgeItem('x'))?.metadata.summary, 's', 'the refused call changed nothing');
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's3', artifacts: [{ name: 'Notes.md', content: 'third' }] });
    assert.equal((await service.readKnowledgeItem('x'))?.artifacts[0]?.content, 'third');
  });
});

describe('artifact names that hide what they are', () => {
  const cases: Array<[string, string]> = [
    ['all spaces', '   '],
    ['leading space', ' notes.md'],
    ['trailing space', 'notes.md '],
    ['lone surrogate', `a${String.fromCharCode(0xd800)}.md`],
    ['hangul filler', `a${String.fromCodePoint(0x3164)}.md`],
    ['braille blank', `a${String.fromCodePoint(0x2800)}.md`],
    ['no-break space', `a${String.fromCodePoint(0xa0)}b.md`],
    ['ideographic space', `a${String.fromCodePoint(0x3000)}b.md`],
    ['variation selector', `a${String.fromCodePoint(0xfe0f)}.md`],
    ['variation selector supplement', `a${String.fromCodePoint(0xe0100)}.md`],
  ];
  for (const [label, name] of cases) {
    it(`refuses a name with ${label}`, async () => {
      const service = new KiService({ home: tempDir('store') });
      await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name, content: 'c' }] }), /Not a valid artifact name/);
    });
  }

  it('still accepts ordinary names, with inner spaces, accents and other scripts', async () => {
    const home = tempDir('store');
    const service = new KiService({ home });
    const names = ['release notes.md', composed, `${String.fromCodePoint(0x65e5, 0x672c)}.md`, 'a_b-c.v2.md'];
    await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: names.map((name) => ({ name, content: 'c' })) });
    assert.equal(readdirSync(path.join(home, 'x', 'artifacts')).length, 4);
  });
});

// Review round 3: pairs that fold to one name only under a full case fold (upper, then lower).
const FOLD_PAIRS: Array<[string, string]> = [
  ['GR\u00d6SSE.md', 'gr\u00f6\u00dfe.md'],
  ['STRASSE.md', 'stra\u00dfe.md'],
  ['\ufb01le.md', 'file.md'],
  ['\u03c3.md', '\u03c2.md'],
];

describe('names that one file system merges under a full case fold', () => {
  for (const [first, second] of FOLD_PAIRS) {
    it(`refuses ${JSON.stringify(first)} with ${JSON.stringify(second)} in one call, and writes nothing`, async () => {
      const home = tempDir('store');
      const service = new KiService({ home });
      await assert.rejects(
        service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: first, content: 'size table v1' }, { name: second, content: 'notes about size' }] }),
        /are the same file on some file systems/
      );
      assert.ok(!existsSync(path.join(home, 'x')));
    });

    it(`refuses ${JSON.stringify(second)} when ${JSON.stringify(first)} exists, and keeps its content`, async () => {
      const home = tempDir('store');
      const service = new KiService({ home });
      await service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: first, content: 'size table v1' }] });
      await assert.rejects(service.upsertKnowledgeItem({ slug: 'x', summary: 's2', artifacts: [{ name: second, content: 'notes about size' }] }), /collides with the existing file/);
      assert.deepEqual(await service.readKnowledgeItem('x').then((i) => i?.artifacts), [{ name: first, content: 'size table v1' }]);
    });
  }
});

describe('an upsert never reports an artifact that is not its own file on disk', () => {
  // The name key is switched off here, to stand for a collision the key does not know. Only a file system that
  // merges letter case can show it.
  const probe = tempDir('probe');
  writeFileSync(path.join(probe, 'Probe'), '');
  const mergesCase = existsSync(path.join(probe, 'probe'));
  const blind = (home: string): KiService => new KiService({ home, artifactNameKey: (name) => name });

  it('a new item: two names that land on one file are refused, and no item is made', { skip: !mergesCase }, async () => {
    const home = tempDir('store');
    await assert.rejects(
      blind(home).upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: 'A.md', content: 'upper' }, { name: 'a.md', content: 'lower' }] }),
      /^KiError: Two of the artifact names are the same file on this file system, so nothing was written\. Use names that differ more\.$/
    );
    assert.deepEqual(readdirSync(home), []);
  });

  it('an existing item: the same, and the item stays as it was', { skip: !mergesCase }, async () => {
    const home = tempDir('store');
    await blind(home).upsertKnowledgeItem({ slug: 'x', summary: 'first', artifacts: [{ name: 'keep.md', content: 'kept' }] });
    await assert.rejects(
      blind(home).upsertKnowledgeItem({ slug: 'x', summary: 'second', artifacts: [{ name: 'A.md', content: 'upper' }, { name: 'a.md', content: 'lower' }] }),
      /Two of the artifact names are the same file on this file system/
    );
    assert.deepEqual(readdirSync(path.join(home, 'x', 'artifacts')), ['keep.md']);
    assert.equal((await blind(home).readKnowledgeItem('x'))?.metadata.summary, 'first');
    assert.deepEqual(readdirSync(home), ['x'], 'no temp folder is left');
  });

  it('an existing file under another spelling is not overwritten', { skip: !mergesCase }, async () => {
    const home = tempDir('store');
    await blind(home).upsertKnowledgeItem({ slug: 'x', summary: 'first', artifacts: [{ name: 'Notes.md', content: 'first text' }] });
    await assert.rejects(
      blind(home).upsertKnowledgeItem({ slug: 'x', summary: 'second', artifacts: [{ name: 'notes.md', content: 'second text' }] }),
      /^KiError: The artifact name "notes\.md" is the same file as an existing file of "x" on this file system\. Use that file's exact name to replace it, or another name\.$/
    );
    assert.deepEqual(await blind(home).readKnowledgeItem('x').then((i) => i?.artifacts), [{ name: 'Notes.md', content: 'first text' }]);
  });
});

describe('artifact names: the rest of the characters that do not show', () => {
  for (const code of [0x034f, 0x17b5, 0x180e, 0x2065]) {
    it(`refuses U+${code.toString(16).padStart(4, '0')}`, async () => {
      const service = new KiService({ home: tempDir('store') });
      await assert.rejects(
        service.upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [{ name: `a${String.fromCodePoint(code)}.md`, content: 'c' }] }),
        /Not a valid artifact name/
      );
    });
  }
});
