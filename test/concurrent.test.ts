// Writers that run at the same moment, as real processes: a call that reports success has its own file on disk,
// with its own text. Names with letters outside ASCII are built from code points.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { childEnv, leftovers, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

const LIBRARY = pathToFileURL(path.resolve(import.meta.dirname, '..', 'src', 'index.js')).href;
const WRITER = `import { KiService } from ${JSON.stringify(LIBRARY)};
try {
  await new KiService().upsertKnowledgeItem({ slug: process.env.W_SLUG, summary: 'x', artifacts: [{ name: process.env.W_NAME, content: process.env.W_TEXT }] });
  console.log('OK');
} catch (error) {
  console.log('REFUSED ' + error.message);
}`;

interface Writer {
  name: string;
  text: string;
}

function write(home: string, slug: string, writer: Writer): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', WRITER], {
      env: { ...childEnv(home), W_SLUG: slug, W_NAME: writer.name, W_TEXT: writer.text },
    });
    let out = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.on('close', () => resolve(out.trim()));
  });
}

const SHARP_S = String.fromCodePoint(0xdf);
const SETS: Writer[][] = [
  [
    { name: 'STRASSE.md', text: 'size table v1' },
    { name: `stra${SHARP_S}e.md`, text: 'notes about size' },
  ],
  [
    { name: 'Notes.md', text: 'FIRST' },
    { name: 'notes.md', text: 'SECOND' },
    { name: 'NOTES.md', text: 'THIRD' },
  ],
];
const ROUNDS = 10;

describe('writers at the same moment', () => {
  for (const [index, writers] of SETS.entries()) {
    for (const existing of [true, false]) {
      it(`set ${index + 1}, ${existing ? 'an existing' : 'a new'} item: every success is its own file with its own text (${ROUNDS} rounds)`, async () => {
        const home = tempDir('store');
        for (let round = 0; round < ROUNDS; round++) {
          const slug = `item-${round}`;
          if (existing) await new KiService({ home }).upsertKnowledgeItem({ slug, summary: 's', artifacts: [{ name: 'base.md', content: 'BASE' }] });
          const results = await Promise.all(writers.map((writer) => write(home, slug, writer)));
          const dir = path.join(home, slug, 'artifacts');
          const files = readdirSync(dir);
          const done = writers.filter((_, i) => results[i] === 'OK');
          assert.ok(done.length >= 1, `round ${round}: ${JSON.stringify(results)}`);
          for (const writer of done) {
            const state = `round ${round}: results ${JSON.stringify(results)}, files ${JSON.stringify(files)}`;
            assert.ok(files.includes(writer.name), `${JSON.stringify(writer.name)} reported success but is not a file of its own. ${state}`);
            assert.equal(readFileSync(path.join(dir, writer.name), 'utf8'), writer.text, state);
          }
          assert.ok(done.length <= files.filter((name) => name !== 'base.md').length);
          for (const result of results) assert.match(result, /^OK$|^REFUSED .*(same file|collides)/);
          if (existing) assert.equal(readFileSync(path.join(dir, 'base.md'), 'utf8'), 'BASE');
        }
        assert.deepEqual(leftovers(home), []);
      });
    }
  }

  it('the same name from three writers: all succeed, and the file holds one whole text', async () => {
    const home = tempDir('store');
    await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 's', artifacts: [] });
    const texts = ['one '.repeat(5000), 'two '.repeat(5000), 'three '.repeat(5000)];
    const results = await Promise.all(texts.map((text) => write(home, 'x', { name: 'same.md', text })));
    assert.deepEqual(results, ['OK', 'OK', 'OK']);
    assert.ok(texts.includes(readFileSync(path.join(home, 'x', 'artifacts', 'same.md'), 'utf8')));
    assert.deepEqual(leftovers(home), []);
  });
});
