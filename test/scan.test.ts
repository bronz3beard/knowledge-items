// The publish scan (scripts/scan.mjs), run as a real process on a temp folder. Paths and words that the scan
// itself looks for are built from pieces here, so this file passes the scan.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PACKAGE_ROOT, tempDir } from './helpers.js';

const SCAN = path.join(PACKAGE_ROOT, 'scripts', 'scan.mjs');
const INVENTED = ['zorb', 'latt'].join('');
const OTHER = ['quix', 'ander'].join('');

function scan(dir: string, env: Record<string, string> = {}): { code: number | null; text: string } {
  const result = spawnSync(process.execPath, [SCAN, dir], { env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' });
  return { code: result.status, text: result.stdout + result.stderr };
}

describe('the publish scan', () => {
  it('holds no private word in any form: no hash list in scripts/', () => {
    for (const file of readdirSync(path.join(PACKAGE_ROOT, 'scripts'))) {
      const text = readFileSync(path.join(PACKAGE_ROOT, 'scripts', file), 'utf8');
      assert.doesNotMatch(text, /[0-9a-f]{40,}/, `${file} holds a hash`);
      assert.doesNotMatch(text, /PRIVATE_WORDS\s*=\s*\[/, `${file} holds a word list`);
    }
  });

  it('passes a clean folder and says that no extra word was checked', () => {
    const dir = tempDir('scan');
    writeFileSync(path.join(dir, 'a.md'), 'nothing to see\n');
    const result = scan(dir);
    assert.equal(result.code, 0, result.text);
    assert.match(result.text, /ok: 1 files, nothing found \(0 extra private words checked\)/);
  });

  it('takes extra private words from KI_VERIFY_PRIVATE_WORDS, and never prints them', () => {
    const dir = tempDir('scan');
    writeFileSync(path.join(dir, 'a.md'), `line one\nby ${INVENTED.toUpperCase()}-team\n`);
    assert.equal(scan(dir).code, 0);
    const result = scan(dir, { KI_VERIFY_PRIVATE_WORDS: ` ${OTHER}, ${INVENTED} ,` });
    assert.equal(result.code, 1);
    assert.match(result.text, /a\.md:2: a private word/);
    assert.match(result.text, /2 extra private words checked/);
    assert.ok(!result.text.toLowerCase().includes(INVENTED));
  });

  it('takes extra private words from .verify-private-words, one per line, and does not scan that file', () => {
    const dir = tempDir('scan');
    writeFileSync(path.join(dir, '.verify-private-words'), `${INVENTED}\n\n${OTHER}\n`);
    writeFileSync(path.join(dir, 'clean.md'), 'fine\n');
    const clean = scan(dir);
    assert.equal(clean.code, 0, clean.text);
    assert.match(clean.text, /ok: 1 files, nothing found \(2 extra private words checked\)/);
    writeFileSync(path.join(dir, 'b.txt'), `x ${OTHER} y\n`);
    assert.match(scan(dir).text, /b\.txt:1: a private word/);
  });

  it('finds home paths of every common shape', () => {
    const sep = '/';
    const back = '\\';
    const shapes = [
      [sep, 'Users', sep, 'someone', sep, 'x'].join(''),
      [sep, 'home', sep, 'someone', sep, 'x'].join(''),
      [sep, 'root', sep, 'x'].join(''),
      ['C:', back, 'Users', back, 'someone'].join(''),
      ['C:', back, back, 'Users', back, back, 'someone'].join(''),
    ];
    for (const shape of shapes) {
      const dir = tempDir('scan');
      writeFileSync(path.join(dir, 'a.md'), `see ${shape}\n`);
      const result = scan(dir);
      assert.equal(result.code, 1, `${JSON.stringify(shape)} was not found`);
      assert.match(result.text, /a\.md:1: an absolute home path/);
    }
  });

  it('finds a home path with no slash after the name, and a lowercase drive path', () => {
    const shapes = [['', 'home', 'someone'].join('/'), ['c:', 'users', 'someone'].join('\\')];
    for (const shape of shapes) {
      const dir = tempDir('scan');
      writeFileSync(path.join(dir, 'a.md'), `at ${shape}\n`);
      const result = scan(dir);
      assert.equal(result.code, 1, `${JSON.stringify(shape)} was not found`);
      assert.match(result.text, /a\.md:1: an absolute home path/);
    }
  });

  it('finds a private word in a file name', () => {
    const dir = tempDir('scan');
    writeFileSync(path.join(dir, `notes-${INVENTED}.md`), 'clean\n');
    const result = scan(dir, { KI_VERIFY_PRIVATE_WORDS: INVENTED });
    assert.equal(result.code, 1);
    assert.match(result.text, /: a private word in the file name/);
    assert.ok(!result.text.toLowerCase().includes(INVENTED));
  });

  it('keeps the words file out of the repository', () => {
    assert.match(readFileSync(path.join(PACKAGE_ROOT, '.gitignore'), 'utf8'), /^\.verify-private-words$/m);
  });
});
