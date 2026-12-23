// The command line's review: approval by editing a file in your own editor, for people who prefer that to a prompt.
// It writes the item into a review file in a new private temp folder (never in the store), opens the file in the
// editor, reads back the decision line and the note line, and removes the folder. Nothing else in the file is read,
// so an edit to the summary or the artifacts there changes nothing. approve and reject go through the approve path,
// and are refused when the item changed after the file was written. The same trust rule as approve: a terminal on
// stdin and stdout, and no option to turn it off. It stops accidents and runs nobody watches, not an agent with a
// shell: see "Approval is a label, not a lock" in README.md.
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import * as path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { assertTerminal } from './confirm.js';
import { contentHash } from './content.js';
import { shown } from './format.js';
import { notFoundMessage } from './read.js';
import type { KiService } from './store.js';
import { escapeBlock, plainFsReason, quoted } from './text.js';
import { KiError, type ApprovalStatus, type KnowledgeItem } from './types.js';

/** The values the decision line takes. An empty decision is `pending`. */
export const REVIEW_DECISIONS = ['approve', 'reject', 'pending'] as const;
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
const STATUS_OF = { approve: 'human-approved', reject: 'rejected' } as const;

/** The line that ends the decision block. The item comes after it, indented, and is never read back. */
const ITEM_MARKER = '---- The item, for reading only ----';

/** The signals that stop the command: each removes the review file first, then exits with 128 + its number. */
const STOP_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

/** The most artifact text, in bytes, a review file shows. Artifacts past it are named as left out. */
export const REVIEW_TEXT_LIMIT = 64 * 1024;

/** What a review did. `status` is set only when the approval was changed. */
export interface ReviewOutcome {
  decision: ReviewDecision;
  /** False when the file was saved as it was written (or not saved): nothing is changed then. */
  fileChanged: boolean;
  status?: ApprovalStatus;
}

export interface ReviewOptions {
  service: KiService;
  slug: string;
  /** Who reviews, stored as `approval.by`. */
  by?: string;
  /** VISUAL and EDITOR are read from it, and the editor runs with it. */
  env: NodeJS.ProcessEnv;
  /** Both must be a terminal. `stdin` also gives the Enter when the editor cannot be waited for. */
  terminal: { stdin: NodeJS.ReadableStream & { isTTY?: boolean }; stdout: { isTTY?: boolean } };
  /** Where messages for the person go: stderr. */
  messages: NodeJS.WritableStream;
}

/** Runs one review: write the file, open the editor, read the decision back, and remove the file whatever happens. */
export async function reviewItem(o: ReviewOptions): Promise<ReviewOutcome> {
  assertTerminal(o.terminal, 'review');
  const item = await o.service.readKnowledgeItem(o.slug);
  if (item === null) throw new KiError(await notFoundMessage(o.service.home, o.slug));
  const seen = { contentHash: seenHash(item), updatedAt: item.metadata.updatedAt };
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'knowledge-items-review-'));
  // A finally block does not run when a signal ends the process, so the file, which holds the item's text, is
  // removed here too.
  const stop = (signal: (typeof STOP_SIGNALS)[number]): void => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(128 + os.constants.signals[signal]);
  };
  for (const signal of STOP_SIGNALS) process.once(signal, stop);
  try {
    await assertOutsideStore({ dir, home: o.service.home });
    const file = path.join(dir, `${o.slug}.review.txt`);
    const written = reviewText(item);
    await fs.writeFile(file, written, { mode: 0o600, flag: 'wx' });
    await openInEditor({ file, env: o.env, stdin: o.terminal.stdin, messages: o.messages });
    const text = await fs.readFile(file, 'utf8');
    if (text === written) return { decision: 'pending', fileChanged: false };
    const { decision, note } = readDecision(text);
    if (decision === 'pending') return { decision, fileChanged: true };
    const status = STATUS_OF[decision];
    await o.service.setApprovalIfUnchanged({ slug: o.slug, status, by: o.by, note, seen });
    return { decision, fileChanged: true, status };
  } finally {
    for (const signal of STOP_SIGNALS) process.off(signal, stop);
    await fs.rm(dir, { recursive: true, force: true });
  }
}

/**
 * The hash of what the file shows. A read checked the files against contentHash, so that is it; an older item has
 * none, so it is worked out from the text read. Bytes that are not UTF-8 then make it differ, which refuses the
 * approval rather than approving something else.
 */
function seenHash(item: KnowledgeItem): string {
  const { summary, contentHash: stored } = item.metadata;
  if (typeof stored === 'string') return stored;
  return contentHash(typeof summary === 'string' ? summary : '', item.artifacts.map((a) => ({ name: a.name, bytes: Buffer.from(a.content) })));
}

/** A temp folder in the store would be listed as a folder that is not an item, or worse; refuse it. */
async function assertOutsideStore({ dir, home }: { dir: string; home: string }): Promise<void> {
  const realHome = await fs.realpath(home).catch(() => path.resolve(home));
  const relative = path.relative(realHome, await fs.realpath(dir));
  if (relative.startsWith('..') || path.isAbsolute(relative)) return;
  throw new KiError('The temp folder is inside the store folder, so no review file is written there. Set TMPDIR (TEMP on Windows) to a folder outside the store.');
}

/** Free text as lines indented by four spaces: no line of the item can start with "decision:" or "note:". */
const indented = (text: string): string =>
  escapeBlock(text)
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');

/** The review file: the decision block first, then the item, indented, for reading only. */
export function reviewText(item: KnowledgeItem): string {
  const { metadata } = item;
  const approval = metadata.approval;
  const status = approval?.status === undefined ? 'none' : `${shown(approval.status)}${approval.by ? ` by ${shown(approval.by)}` : ''}`;
  const stale = item.approvalStale ? ' (stale: the content changed after it was approved, so it is not approved)' : '';
  const integrity =
    item.integrity === 'mismatch'
      ? 'mismatch: the files do not match contentHash (changed outside knowledge-items, or an update was cut short), so approve and reject are refused. Run validate.'
      : typeof metadata.contentHash === 'string'
        ? 'ok'
        : 'no contentHash yet (an item written before content hashes); an approval records it';
  const lines = [
    `Review of knowledge item ${item.slug}`,
    '',
    'Only the decision line counts. Editing the summary or the artifacts in this file changes nothing.',
    'Set the decision, save the file and close the editor.',
    'Allowed decisions: approve, reject, pending',
    '  approve  sets the approval to human-approved, for the content shown below',
    '  reject   sets the approval to rejected',
    '  pending  changes nothing; so does leaving the file as it is',
    'The note line is optional; it is stored with the approval.',
    '',
    'decision: pending',
    'note:',
    '',
    ITEM_MARKER,
    '',
    `slug: ${item.slug}`,
    `status: ${status}${stale}`,
    `project: ${shown(metadata.projectName || 'global')}`,
    `tags: ${Array.isArray(metadata.tags) && metadata.tags.length > 0 ? metadata.tags.map(shown).join(', ') : '-'}`,
    `updatedAt: ${shown(metadata.updatedAt)}`,
    `integrity: ${integrity}`,
    '',
    'Summary:',
    '',
    indented(typeof metadata.summary === 'string' ? metadata.summary : shown(metadata.summary)),
    '',
    'Artifacts:',
    '',
  ];
  if (item.artifacts.length === 0) lines.push('(none)');
  let room = REVIEW_TEXT_LIMIT;
  const shownText: string[] = [];
  const leftOut: string[] = [];
  for (const artifact of item.artifacts) {
    const bytes = Buffer.byteLength(artifact.content);
    lines.push(`- ${shown(artifact.name)} (${bytes} bytes)`);
    if (bytes <= room) {
      room -= bytes;
      shownText.push('', `${shown(artifact.name)}:`, '', indented(artifact.content));
    } else {
      leftOut.push(shown(artifact.name));
    }
  }
  if (leftOut.length > 0) lines.push('', `Left out, too large to show here: ${leftOut.join(', ')}. Read them with "knowledge-items read ${item.slug}".`);
  return `${[...lines, ...shownText].join('\n')}\n`;
}

const DECISION_KEY = /^\s*decision\s*:/i;
const NOTE_KEY = /^\s*note\s*:/i;

/**
 * The decision and note lines of an edited review file. Only the decision block is read: the lines before the item
 * marker, so no line of the item can count. Keys and the value may be in any letter case, with spaces around them.
 * Refuses a file without the marker, without a single decision line, or with an unknown value.
 */
export function readDecision(text: string): { decision: ReviewDecision; note?: string } {
  const lines = text.split(/\r?\n/);
  const end = lines.indexOf(ITEM_MARKER);
  if (end === -1) throw new KiError(`The review file no longer has the line "${ITEM_MARKER}", so its decision block cannot be told apart. Nothing was changed.`);
  const block = lines.slice(0, end);
  const decisions = block.filter((line) => DECISION_KEY.test(line));
  const notes = block.filter((line) => NOTE_KEY.test(line));
  if (decisions.length !== 1 || notes.length > 1) {
    throw new KiError(`The review file must have one "decision:" line and at most one "note:" line, above the item. Nothing was changed.`);
  }
  const value = (decisions[0] ?? '').replace(DECISION_KEY, '').trim();
  const decision = REVIEW_DECISIONS.find((d) => d === (value === '' ? 'pending' : value.toLowerCase()));
  if (decision === undefined) throw new KiError(`${quoted(value)} is not a decision. Allowed: ${REVIEW_DECISIONS.join(', ')}. Nothing was changed.`);
  const note = notes[0]?.replace(NOTE_KEY, '').trim();
  return note === undefined || note === '' ? { decision } : { decision, note };
}

/**
 * Opens the file in VISUAL, else EDITOR, and waits until it closes. The value is a command line, as for git: it may
 * carry options, such as "code --wait". With neither set, the system's default app opens the file; that cannot be
 * waited for, so the person presses Enter when the file is saved.
 */
async function openInEditor(o: { file: string; env: NodeJS.ProcessEnv; stdin: NodeJS.ReadableStream; messages: NodeJS.WritableStream }): Promise<void> {
  const editor = [o.env.VISUAL, o.env.EDITOR].find((value) => value !== undefined && value.trim() !== '');
  if (editor !== undefined) {
    // The path is passed as an argument, never pasted into the command line, except on Windows, where it is quoted.
    const child =
      process.platform === 'win32'
        ? spawn(`${editor} "${o.file}"`, { shell: true, stdio: 'inherit', env: o.env })
        : spawn('/bin/sh', ['-c', `${editor} "$@"`, 'editor', o.file], { stdio: 'inherit', env: o.env });
    await finished(child);
    return;
  }
  const child =
    process.platform === 'win32'
      ? spawn('cmd', ['/c', 'start', '""', `"${o.file}"`], { stdio: 'ignore', env: o.env, windowsVerbatimArguments: true })
      : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [o.file], { stdio: 'ignore', env: o.env });
  await finished(child);
  o.messages.write('The review file is open in your default app, which this command cannot wait for. Save the file, then press Enter here. ');
  if (!(await enterPressed(o.stdin))) throw new KiError('No Enter was read, so nothing was changed.');
}

/** Resolves when the editor exits with code 0; refuses otherwise. */
function finished(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise((resolve, reject) => {
    child.once('error', (error) => reject(new KiError(`The editor could not be started (${plainFsReason(error)}), so nothing was changed. Set VISUAL or EDITOR.`)));
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new KiError(`The editor ${signal === null ? `exited with code ${code}` : `was stopped by ${signal}`}, so nothing was changed.`));
    });
  });
}

/** True once a line is read; false when the input ends first. */
async function enterPressed(input: NodeJS.ReadableStream): Promise<boolean> {
  const lines = createInterface({ input, terminal: false });
  try {
    return (await lines[Symbol.asyncIterator]().next()).done !== true;
  } finally {
    lines.close();
  }
}
