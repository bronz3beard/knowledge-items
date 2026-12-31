// The open command: the store folder, or one item's folder, in the person's own editor. The editor is a fake one, a
// small script started through EDITOR, VISUAL or a stand-in for the system's opener, that records what it was given.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { BUILT_CLI, childEnv, snapshot, tempDir } from './helpers.js';
import { KiService } from '../src/index.js';

/** A fake editor that writes the path it is given to `log`, and exits with FAKE_EXIT. */
function fakeEditor(): { script: string; command: string; opened: () => string | undefined } {
  const dir = tempDir('editor');
  const script = path.join(dir, 'fake-editor.mjs');
  const log = path.join(dir, 'opened.log');
  writeFileSync(script, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(log)}, process.argv.at(-1));\nprocess.exitCode = Number(process.env.FAKE_EXIT ?? 0);\n`);
  return { script, command: `"${process.execPath}" "${script}"`, opened: () => (existsSync(log) ? readFileSync(log, 'utf8') : undefined) };
}

async function storeWithItem(): Promise<string> {
  const home = tempDir('store with space');
  await new KiService({ home }).upsertKnowledgeItem({ slug: 'x', summary: 'Which database we use', artifacts: [{ name: 'a.md', content: '# A\n' }] });
  return home;
}

function open(o: { home: string; args?: string[]; env?: Record<string, string> }): { code: number | null; out: string; err: string } {
  const result = spawnSync(process.execPath, [BUILT_CLI, 'open', ...(o.args ?? [])], { env: { ...childEnv(o.home), ...o.env }, encoding: 'utf8' });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

describe('the open command', () => {
  it('opens the store folder, or the folder of one item, and changes nothing', async () => {
    const home = await storeWithItem();
    const before = snapshot(home);
    for (const [args, folder] of [
      [[], home],
      [['x'], path.join(home, 'x')],
    ] as const) {
      const editor = fakeEditor();
      assert.deepEqual(open({ home, args: [...args], env: { EDITOR: editor.command } }), { code: 0, out: `Opened ${folder}\n`, err: '' });
      assert.equal(editor.opened(), folder);
    }
    assert.deepEqual(snapshot(home), before);
  });

  it('uses VISUAL before EDITOR, and prints the path with --json', async () => {
    const home = await storeWithItem();
    const [visual, other] = [fakeEditor(), fakeEditor()];
    const result = open({ home, args: ['x', '--json'], env: { VISUAL: visual.command, EDITOR: other.command } });
    assert.deepEqual(JSON.parse(result.out), { path: path.join(home, 'x') });
    assert.equal(visual.opened(), path.join(home, 'x'));
    assert.equal(other.opened(), undefined);
  });

  it('with no VISUAL or EDITOR, opens the folder with the system default and does not wait', { skip: process.platform === 'win32' }, async () => {
    const home = await storeWithItem();
    const editor = fakeEditor();
    const bin = tempDir('bin');
    writeFileSync(path.join(bin, process.platform === 'darwin' ? 'open' : 'xdg-open'), `#!/bin/sh\nexec ${editor.command} "$@"\n`, { mode: 0o755 });
    assert.equal(open({ home, env: { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}` } }).code, 0);
    assert.equal(editor.opened(), home);
  });

  it('opens an item that is not complete, as that is one to look at by hand', async () => {
    const home = await storeWithItem();
    mkdirSync(path.join(home, 'broken'));
    const editor = fakeEditor();
    assert.equal(open({ home, args: ['broken'], env: { EDITOR: editor.command } }).code, 0);
    assert.equal(editor.opened(), path.join(home, 'broken'));
  });

  it('refuses what is not there, a bad slug and a second slug, and opens nothing', async () => {
    const home = await storeWithItem();
    const missing = path.join(tempDir('none'), 'store');
    const file = path.join(tempDir('file'), 'store');
    writeFileSync(file, '');
    const editor = fakeEditor();
    for (const [at, args, code, message] of [
      [home, ['missing'], 1, /^Knowledge item "missing" was not found\.\n$/],
      [home, ['../x'], 1, /^Not a valid slug: /],
      [home, ['x', 'y'], 2, /^"open" takes at most one slug\./],
      [missing, [], 1, /^No knowledge items yet\. The store folder .* does not exist/],
      [missing, ['x'], 1, /^Knowledge item "x" was not found \(the store folder does not exist yet\)\.\n$/],
      [file, [], 1, /is not a folder/],
    ] as const) {
      const result = open({ home: at, args: [...args], env: { EDITOR: editor.command } });
      assert.equal(result.code, code, args.join(' '));
      assert.match(result.err, message);
      assert.equal(result.out, '');
    }
    assert.equal(editor.opened(), undefined);
    assert.equal(existsSync(missing), false, 'the store folder is not made');
  });

  it('says so when the editor fails', async () => {
    const editor = fakeEditor();
    const result = open({ home: await storeWithItem(), env: { EDITOR: editor.command, FAKE_EXIT: '3' } });
    assert.deepEqual(result, { code: 1, out: '', err: 'The editor exited with code 3.\n' });
  });
});
