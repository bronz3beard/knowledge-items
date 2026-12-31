// The list as a person sees it at a terminal. What a program reads, through a pipe or with --json, is checked in
// cli.test.ts and text-output.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { before, describe, it } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { tempDir } from './helpers.js';
import { prettyList, showInPager } from '../src/pretty-list.js';

const plain = new PassThrough();
const terminal = Object.assign(new PassThrough(), { isTTY: true });

describe('the list at a terminal', () => {
  before(() => {
    delete process.env.FORCE_COLOR;
  });

  it('shows the slug and project, then the summary, with an empty line after each item', () => {
    const items = [{ slug: 'a', projectName: 'p', summary: 'First' }, { slug: 'b' }];
    assert.equal(prettyList(items, { width: 80, stream: plain }), 'a  p\n  First\n\nb  -\n  -\n\n');
  });

  it('makes the slug bold and the project dim, only where the stream takes colors', () => {
    const items = [{ slug: 'a', projectName: 'p', summary: 'First' }];
    const colored = prettyList(items, { width: 80, stream: terminal });
    assert.ok(colored.startsWith('\u001b[1ma\u001b[22m  \u001b[2mp\u001b[22m\n'), JSON.stringify(colored));
    assert.equal(stripVTControlCharacters(colored), prettyList(items, { width: 80, stream: plain }));
  });

  it('cuts a summary to the width, and never halves an emoji', () => {
    const summaryLine = (summary: string, width: number): string | undefined => prettyList([{ slug: 'a', summary }], { width, stream: plain }).split('\n')[1];
    assert.equal(summaryLine('12345678', 10), '  12345678');
    assert.equal(summaryLine('123456789', 10), '  1234567…');
    assert.equal(summaryLine('123456\u{1F600}89', 10), '  123456\u{1F600}…');
    assert.equal(summaryLine('123', 1), '  …');
  });

  it('escapes what a stored value could do to the terminal', () => {
    const text = prettyList([{ slug: 'a', projectName: 'p\u001b[31m', summary: 'one\ntwo\u202e' }], { width: 80, stream: plain });
    assert.equal(text, 'a  p\\u{1b}[31m\n  one\\ntwo\\u{202e}\n\n');
  });

  it('goes through PAGER, with the options for less before the person\'s own', { skip: process.platform === 'win32' }, () => {
    const file = path.join(tempDir('pager'), 'shown.txt');
    const env = { PATH: process.env.PATH, FILE: file, PAGER: '{ echo "$LESS"; cat; } > "$FILE"', LESS: '-i' };
    assert.equal(showInPager('the list\n', env), true);
    assert.equal(readFileSync(file, 'utf8'), '-RFX -i\nthe list\n');
  });

  it('leaves the printing to the caller when there is no pager, or PAGER is empty', () => {
    assert.equal(showInPager('x', { PATH: process.env.PATH, PAGER: '' }), false);
    assert.equal(showInPager('x', { PATH: tempDir('empty') }), false);
  });

  it('does the same when PAGER names a program that is not there', { skip: process.platform === 'win32' }, () => {
    assert.equal(showInPager('x', { PATH: process.env.PATH, PAGER: 'no-such-pager 2>/dev/null' }), false);
  });
});
