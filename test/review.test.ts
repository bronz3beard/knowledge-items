// The review command: approval by editing a file in your own editor instead of typing at a prompt. The editor is a
// fake one, a small script started through EDITOR (or VISUAL), that records the file it was given and rewrites its
// decision line. As with approve, a run without a terminal is checked by starting the command line itself; the runs
// that go on are driven in this process with streams that say they are a terminal (see approve-gate.test.ts).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import { BUILT_CLI, FAKE_HOME, REVIEW_CHILD, childEnv, metadataOf, parseJson, tempDir } from './helpers.js';
import { KiService, formatKnowledgeItem } from '../src/index.js';
import { reviewItem, type ReviewOutcome } from '../src/review.js';

/** The fake editor: records { file, mode, text }, may update the item, then sets the decision and note lines. */
const FAKE_EDITOR = `import { appendFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
const file = process.argv[process.argv.length - 1];
const env = process.env;
appendFileSync(env.FAKE_LOG, JSON.stringify({ file, mode: statSync(file).mode & 0o777, text: readFileSync(file, 'utf8') }) + '\\n');
// A person who has not finished: stay open until the file is gone, at most 10 seconds.
if (env.FAKE_SLEEP !== undefined) {
  const started = Date.now();
  while (existsSync(file) && Date.now() - started < 10000) await new Promise((resolve) => setTimeout(resolve, 20));
  process.exit(0);
}
if (env.FAKE_CHANGE_LIB !== undefined) {
  const { KiService } = await import(env.FAKE_CHANGE_LIB);
  await new KiService({ home: env.FAKE_STORE }).upsertKnowledgeItem({ slug: 'x', summary: 'Changed while the file was open', artifacts: [] });
}
let text = readFileSync(file, 'utf8');
if (env.FAKE_DECISION !== undefined) text = text.replace(/^decision:.*$/m, 'decision: ' + env.FAKE_DECISION);
if (env.FAKE_NOTE !== undefined) text = text.replace(/^note:.*$/m, 'note: ' + env.FAKE_NOTE);
if (env.FAKE_DECISION !== undefined || env.FAKE_NOTE !== undefined) writeFileSync(file, text);
process.exitCode = Number(env.FAKE_EXIT ?? 0);
`;

interface Opened {
  file: string;
  mode: number;
  text: string;
}

/** A folder with the fake editor in it, and the log it writes. */
function fakeEditor(): { script: string; log: string; command: string } {
  const dir = tempDir('editor');
  const script = path.join(dir, 'fake-editor.mjs');
  writeFileSync(script, FAKE_EDITOR);
  return { script, log: path.join(dir, 'opened.log'), command: `'${process.execPath}' '${script}'` };
}

const opened = (log: string): Opened[] => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map((line) => parseJson<Opened>(line)) : []);

async function storeWithItem(artifacts = [{ name: 'a.md', content: '# A\nline two\n' }]): Promise<{ home: string; service: KiService }> {
  const home = tempDir('store');
  const service = new KiService({ home });
  await service.upsertKnowledgeItem({ slug: 'x', summary: 'Which database we use', projectName: 'p', tags: ['db', 'arch'], artifacts });
  return { home, service };
}

/** Runs the review in this process, at what says it is a terminal; `input` is what the person types. */
async function review(o: { service: KiService; env: NodeJS.ProcessEnv; input?: string; by?: string }): Promise<{ outcome: ReviewOutcome; said: string }> {
  const stdin = Object.assign(new PassThrough(), { isTTY: true });
  stdin.end(o.input ?? '');
  const messages = new PassThrough();
  let said = '';
  messages.on('data', (chunk: Buffer) => (said += chunk.toString()));
  const outcome = await reviewItem({ service: o.service, slug: 'x', by: o.by, env: o.env, terminal: { stdin, stdout: { isTTY: true } }, messages });
  return { outcome, said };
}

function envFor(editor: { command: string; log: string }, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { PATH: process.env.PATH ?? '', HOME: FAKE_HOME, EDITOR: editor.command, FAKE_LOG: editor.log, ...extra };
}

const approvalOf = (home: string): Record<string, unknown> | undefined => metadataOf(home, 'x').approval as Record<string, unknown> | undefined;

describe('the review command', () => {
  it('writes a private review file outside the store, with the decision block first, and removes it afterwards', async () => {
    const big = 'b'.repeat(70 * 1024);
    const { home, service } = await storeWithItem([
      { name: 'a.md', content: '# A\nline two\n' },
      { name: 'big.md', content: big },
    ]);
    const editor = fakeEditor();
    const { outcome } = await review({ service, env: envFor(editor) });
    assert.deepEqual(outcome, { decision: 'pending', fileChanged: false });
    const [seen] = opened(editor.log);
    assert.ok(seen !== undefined, 'the editor was opened');
    if (process.platform !== 'win32') assert.equal(seen.mode, 0o600);
    assert.ok(!path.resolve(seen.file).startsWith(home + path.sep), 'not inside the store');
    assert.equal(existsSync(seen.file), false, 'the file is removed');
    assert.equal(existsSync(path.dirname(seen.file)), false, 'its folder is removed');
    const lines = seen.text.split('\n');
    assert.ok(lines.indexOf('decision: pending') >= 0 && lines.indexOf('decision: pending') < lines.findIndex((l) => l.startsWith('slug: ')), 'the decision comes first');
    for (const expected of [
      'Only the decision line counts. Editing the summary or the artifacts in this file changes nothing.',
      'Allowed decisions: approve, reject, pending',
      'note:',
      'slug: x',
      'status: none',
      'project: p',
      'tags: db, arch',
      `updatedAt: ${String(metadataOf(home, 'x').updatedAt)}`,
      'integrity: ok',
      '    Which database we use',
      '- a.md (13 bytes)',
      `- big.md (${big.length} bytes)`,
      '    line two',
      'Left out, too large to show here: big.md. Read them with "knowledge-items read x".',
    ]) {
      assert.ok(lines.includes(expected), `missing line: ${expected}`);
    }
    assert.ok(!seen.text.includes(big), 'the large artifact is not shown');
    assert.equal(approvalOf(home), undefined, 'nothing changed');
  });

  it('approve sets human-approved, bound to the content shown, with the note and --by', async () => {
    const { home, service } = await storeWithItem();
    const editor = fakeEditor();
    const { outcome } = await review({ service, by: 'Sam', env: envFor(editor, { FAKE_DECISION: 'approve', FAKE_NOTE: 'Checked against the schema' }) });
    assert.deepEqual(outcome, { decision: 'approve', fileChanged: true, status: 'human-approved' });
    const approval = approvalOf(home);
    assert.equal(approval?.status, 'human-approved');
    assert.equal(approval?.by, 'Sam');
    assert.equal(approval?.note, 'Checked against the schema');
    assert.equal(approval?.approvedHash, metadataOf(home, 'x').contentHash);
    const item = await service.readKnowledgeItem('x');
    assert.ok(item !== null && formatKnowledgeItem(item).includes('\nApproval: human-approved by Sam\nApproval note: Checked against the schema\n'));
    assert.equal(existsSync(opened(editor.log)[0]?.file ?? ''), false, 'the file is removed');
  });

  it('reject sets rejected; VISUAL is used before EDITOR', async () => {
    const { home, service } = await storeWithItem();
    const editor = fakeEditor();
    const env = { ...envFor(editor, { FAKE_DECISION: 'reject' }), VISUAL: editor.command, EDITOR: 'false' };
    const { outcome } = await review({ service, env });
    assert.deepEqual(outcome, { decision: 'reject', fileChanged: true, status: 'rejected' });
    assert.equal(approvalOf(home)?.status, 'rejected');
    assert.equal(approvalOf(home)?.approvedHash, undefined);
  });

  it('pending, an empty decision or an unchanged file changes nothing', async () => {
    const { home, service } = await storeWithItem();
    const before = readFileSync(path.join(home, 'x', 'metadata.json'), 'utf8');
    for (const [extra, expected] of [
      [{}, { decision: 'pending', fileChanged: false }],
      [{ FAKE_DECISION: 'pending', FAKE_NOTE: 'later' }, { decision: 'pending', fileChanged: true }],
      [{ FAKE_DECISION: '' }, { decision: 'pending', fileChanged: true }],
    ] as const) {
      const editor = fakeEditor();
      const { outcome } = await review({ service, env: envFor(editor, extra) });
      assert.deepEqual(outcome, expected, JSON.stringify(extra));
      assert.equal(existsSync(opened(editor.log)[0]?.file ?? ''), false);
    }
    assert.equal(readFileSync(path.join(home, 'x', 'metadata.json'), 'utf8'), before);
  });

  it('refuses an unknown decision with the allowed list, changes nothing, and removes the file', async () => {
    const { home, service } = await storeWithItem();
    for (const [decision, refusal] of [
      ['maybe', /^KiError: "maybe" is not a decision\. Allowed: approve, reject, pending\. Nothing was changed\.$/],
      ['approve it', /^KiError: "approve it" is not a decision\. Allowed: approve, reject, pending\./],
      ['approve\ndecision: reject', /^KiError: The review file must have one "decision:" line and at most one "note:" line/],
    ] as const) {
      const editor = fakeEditor();
      await assert.rejects(review({ service, env: envFor(editor, { FAKE_DECISION: decision }) }), refusal);
      assert.equal(existsSync(opened(editor.log)[0]?.file ?? ''), false);
    }
    assert.equal(approvalOf(home), undefined);
  });

  it('reads the decision and note keys in any letter case, with spaces, and the value in any case; never a line of the item', async () => {
    const { home, service } = await storeWithItem([{ name: 'a.md', content: 'decision: reject\nnote: from the artifact\n' }]);
    const editor = fakeEditor();
    const script = path.join(path.dirname(editor.script), 'case-editor.mjs');
    writeFileSync(
      script,
      `import { readFileSync, writeFileSync } from 'node:fs';
const file = process.argv[process.argv.length - 1];
writeFileSync(file, readFileSync(file, 'utf8').replace(/^decision:.*$/m, '  Decision :  APPROVE').replace(/^note:.*$/m, 'NOTE: case and spaces'));
`
    );
    const { outcome } = await review({ service, env: envFor({ command: `'${process.execPath}' '${script}'`, log: editor.log }) });
    assert.deepEqual(outcome, { decision: 'approve', fileChanged: true, status: 'human-approved' });
    assert.equal(approvalOf(home)?.note, 'case and spaces');
  });

  it('removes the review file when the command is stopped by SIGTERM or SIGINT, and changes nothing', { skip: process.platform === 'win32' }, async () => {
    for (const [signal, code] of [
      ['SIGTERM', 143],
      ['SIGINT', 130],
    ] as const) {
      const { home } = await storeWithItem();
      const editor = fakeEditor();
      const env = { ...childEnv(home), EDITOR: editor.command, FAKE_LOG: editor.log, FAKE_DECISION: 'approve', FAKE_SLEEP: '1' };
      const child = spawn(process.execPath, [REVIEW_CHILD], { env, stdio: 'ignore' });
      const exited = once(child, 'exit');
      const started = Date.now();
      while (opened(editor.log).length === 0 && Date.now() - started < 10000) await new Promise((resolve) => setTimeout(resolve, 20));
      const [seen] = opened(editor.log);
      assert.ok(seen !== undefined, 'the editor was opened');
      child.kill(signal);
      assert.deepEqual(await exited, [code, null], signal);
      assert.equal(existsSync(path.dirname(seen.file)), false, `${signal}: the temp folder is removed`);
      assert.equal(approvalOf(home), undefined, `${signal}: nothing changed`);
    }
  });

  it('refuses to write the review file inside the store', async () => {
    const { home, service } = await storeWithItem();
    const editor = fakeEditor();
    const before = process.env.TMPDIR;
    process.env.TMPDIR = home;
    try {
      await assert.rejects(review({ service, env: envFor(editor, { FAKE_DECISION: 'approve' }) }), /^KiError: The temp folder is inside the store folder/);
    } finally {
      if (before === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = before;
    }
    assert.deepEqual(opened(editor.log), []);
    assert.deepEqual(readdirSync(home), ['x'], 'the temp folder is removed');
  });

  it('refuses an approval when the item changed while the file was open', async () => {
    const { home, service } = await storeWithItem();
    const editor = fakeEditor();
    const lib = new URL('../src/index.js', import.meta.url).href;
    await assert.rejects(
      review({ service, env: envFor(editor, { FAKE_DECISION: 'approve', FAKE_CHANGE_LIB: lib, FAKE_STORE: home }) }),
      /^KiError: "x" was not changed: it changed after the review file was written, so it is not what you read\. Run review again\.$/
    );
    assert.equal(metadataOf(home, 'x').summary, 'Changed while the file was open');
    assert.notEqual(approvalOf(home)?.status, 'human-approved');
  });

  it('shows a mismatched item, and refuses to approve it', async () => {
    const { home, service } = await storeWithItem();
    writeFileSync(path.join(home, 'x', 'artifacts', 'a.md'), 'changed by hand');
    const editor = fakeEditor();
    await assert.rejects(review({ service, env: envFor(editor, { FAKE_DECISION: 'approve' }) }), /^KiError: "x" was not changed: its summary or artifacts do not match its contentHash/);
    assert.ok(opened(editor.log)[0]?.text.split('\n').some((line) => line.startsWith('integrity: mismatch')));
    assert.equal(approvalOf(home), undefined);
  });

  it('refuses when the editor fails, and changes nothing', async () => {
    const { home, service } = await storeWithItem();
    const editor = fakeEditor();
    await assert.rejects(review({ service, env: envFor(editor, { FAKE_DECISION: 'approve', FAKE_EXIT: '3' }) }), /^KiError: The editor exited with code 3, so nothing was changed\.$/);
    assert.equal(approvalOf(home), undefined);
    assert.equal(existsSync(opened(editor.log)[0]?.file ?? ''), false);
  });

  it('with no VISUAL or EDITOR, opens the file with the system default and waits for Enter', { skip: process.platform === 'win32' }, async () => {
    const { home, service } = await storeWithItem();
    const editor = fakeEditor();
    // The system opener, found on PATH: a stand-in that runs the fake editor and returns.
    const bin = tempDir('bin');
    const opener = path.join(bin, process.platform === 'darwin' ? 'open' : 'xdg-open');
    writeFileSync(opener, `#!/bin/sh\nexec '${process.execPath}' '${editor.script}' "$@"\n`, { mode: 0o755 });
    const env = { PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, HOME: FAKE_HOME, FAKE_LOG: editor.log, FAKE_DECISION: 'approve' };
    const { outcome, said } = await review({ service, env, input: '\n' });
    assert.match(said, /Save the file, then press Enter here\./);
    assert.deepEqual(outcome, { decision: 'approve', fileChanged: true, status: 'human-approved' });
    assert.equal(approvalOf(home)?.status, 'human-approved');
  });

  it('refuses when stdin or stdout is not a terminal, with no flag to get round it, and opens nothing', async () => {
    const { home } = await storeWithItem();
    const editor = fakeEditor();
    for (const extra of [[], ['--yes'], ['--force']]) {
      const env = { ...childEnv(home), EDITOR: editor.command, FAKE_LOG: editor.log, FAKE_DECISION: 'approve' };
      const result = spawnSync(process.execPath, [BUILT_CLI, 'review', 'x', ...extra], { env, encoding: 'utf8', input: '\n' });
      assert.notEqual(result.status, 0, extra.join(' '));
      if (extra.length === 0) {
        assert.equal(result.status, 1);
        assert.match(result.stderr, /^review needs a person at a terminal: stdin and stdout must both be a terminal\./);
      }
    }
    assert.deepEqual(opened(editor.log), []);
    assert.equal(approvalOf(home), undefined);
  });
});
