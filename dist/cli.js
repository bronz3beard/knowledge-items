#!/usr/bin/env node
// The command line: the same calls as the library, on the store in KI_HOME. Results go to stdout (JSON with --json),
// messages for a person to stderr. Exit code 0 when done, 1 when the call failed, 2 when the command line is wrong.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { assertTerminal, confirmBySlug } from './confirm.js';
import { openInEditor } from './editor.js';
import { storeIsMissing, storeNotAFolder } from './files.js';
import { formatKnowledgeItem, mismatchNote, noStoreNote, similarNote, skippedNote, supersededNote } from './format.js';
import { deriveProjectName } from './project.js';
import { assertSlug, resolveKiHome } from './paths.js';
import { prettyList, showInPager } from './pretty-list.js';
import { hasFolder, notFoundMessage } from './read.js';
import { reviewItem } from './review.js';
import { KiService } from './store.js';
import { KiError } from './types.js';
import { escapeText, plainFsReason, quoted, safeJson } from './text.js';
import { VERSION } from './version.js';
const USAGE = `Usage: knowledge-items <command> [options]

Commands:
  list                                    List the items in the store, 50 at a time
       [--query <words>]                    only items with these words in the slug, tags or summary, best first
       [--tag <tag>]...                     only items with every one of these tags
       [--project <name>]                   only items of this project
       [--limit <n>] [--offset <n>]         page size (1 to 200, default 50) and items to pass over
       [--include-superseded]               also items that another item supersedes
  read <slug>                             Print one item and its artifacts
  open [<slug>]                           Open the store folder, or one item's folder, in your editor
                                          (VISUAL, else EDITOR, else the system default)
  create <slug> --summary <text>          Create an item, or update the one with that slug
         [--artifact <file>]...             a file to store as an artifact, under its own name (repeatable)
         [--project <name>]                 the project; default: worked out from this folder
         [--tag <tag>]... [--reference <text>]...
         [--supersedes <slug>]...           an item this one replaces (repeatable)
  approve <slug> --status <status>        Set the approval state: draft, human-approved or rejected.
          [--by <who>]                      Only at a terminal: it asks you to type the slug.
  review <slug> [--by <who>]              Approve or reject by editing a review file in your editor
                                          (VISUAL, else EDITOR, else the system default). Only at a terminal.
  history <slug>                          List the saved earlier versions of an item, newest first
  restore <slug> <version>                Put a saved version back; its approval becomes draft
  validate [<slug>] [--stale-days <n>]    Check one item, or every item; an item not updated in
                                          n days (default 180) is due for review

Options:
  --json       Print the result as JSON
  --help       Show this text
  --version    Show the version
`;
/** The setup guide an assistant follows. Found from this file's folder, dist/, in a clone and in an npm install alike. */
const SETUP_GUIDE = path.join(import.meta.dirname, '..', 'docs', 'ai-setup.md');
const SETUP_PAGE = 'https://github.com/bronz3beard/knowledge-items/blob/main/docs/ai-setup.md';
class UsageError extends Error {
}
const print = (value) => void process.stdout.write(value.endsWith('\n') ? value : `${value}\n`);
const printJson = (value) => print(safeJson(value));
/** A message for a person: stderr, so that stdout holds only the result, also with --json. */
const note = (value) => void process.stderr.write(`${value}\n`);
/** A whole number typed on the command line, for an option that takes one. */
function wholeNumber(value, option) {
    if (value === undefined)
        return undefined;
    if (!/^\d+$/.test(value))
        throw new UsageError(`${option} takes a whole number.`);
    return Number(value);
}
function needSlug(positionals) {
    const slug = positionals[1];
    if (slug === undefined || positionals.length > 2)
        throw new UsageError(`"${positionals[0]}" takes one slug.`);
    return slug;
}
function validationLines(results) {
    return results
        .flatMap((r) => [
        r.ok && r.warnings.length === 0 ? `${escapeText(r.slug)}: ok` : undefined,
        ...r.errors.map((e) => `${escapeText(r.slug)}: ${escapeText(e)}`),
        ...r.warnings.map((w) => `${escapeText(r.slug)}: warning: ${escapeText(w)}`),
        ...r.advice.map((a) => `${escapeText(r.slug)}: advice: ${escapeText(a)}`),
    ])
        .filter((line) => line !== undefined)
        .join('\n');
}
/** The folder `open` opens: the item's, also when the item is not complete, or the whole store. Refuses one that is not there. */
async function folderToOpen(home, slug) {
    if (slug !== undefined)
        assertSlug(slug);
    const notAFolder = await storeNotAFolder(home);
    if (notAFolder !== undefined)
        throw notAFolder;
    if (slug === undefined) {
        if (await storeIsMissing(home))
            throw new KiError(noStoreNote(home));
        return home;
    }
    if (!(await hasFolder(home, slug)))
        throw new KiError(await notFoundMessage(home, slug));
    return path.join(home, slug);
}
/** The store folder for the help text. Help must print even when KI_HOME is unusable. */
function storeFolderForHelp() {
    try {
        return escapeText(resolveKiHome());
    }
    catch (error) {
        return `not usable: ${escapeText(error instanceof Error ? error.message : String(error))}`;
    }
}
async function main(argv) {
    let parsed;
    try {
        parsed = parseArgs({
            args: argv,
            allowPositionals: true,
            options: {
                json: { type: 'boolean', default: false },
                help: { type: 'boolean', default: false },
                version: { type: 'boolean', default: false },
                project: { type: 'string' },
                summary: { type: 'string' },
                artifact: { type: 'string', multiple: true },
                tag: { type: 'string', multiple: true },
                reference: { type: 'string', multiple: true },
                status: { type: 'string' },
                by: { type: 'string' },
                query: { type: 'string' },
                limit: { type: 'string' },
                offset: { type: 'string' },
                'include-superseded': { type: 'boolean', default: false },
                supersedes: { type: 'string', multiple: true },
                'stale-days': { type: 'string' },
            },
        });
    }
    catch (error) {
        throw new UsageError(error instanceof Error ? error.message : String(error));
    }
    const { values, positionals } = parsed;
    if (values.version) {
        print(VERSION);
        return 0;
    }
    if (values.help || positionals.length === 0) {
        const setup = `To set up with an AI assistant, ask your agent to follow:\n${escapeText(SETUP_GUIDE)}\nOr read it online: ${SETUP_PAGE}`;
        print(`${USAGE}\nStore folder: ${storeFolderForHelp()}\n${setup}`);
        return values.help ? 0 : 2;
    }
    const service = new KiService();
    switch (positionals[0]) {
        case 'list': {
            if (positionals.length > 1)
                throw new UsageError('"list" takes no slug.');
            const offset = wholeNumber(values.offset, '--offset');
            const { items, skipped, total, nextOffset } = await service.listKnowledgeItemsReport({
                projectName: values.project,
                tags: values.tag,
                query: values.query,
                limit: wholeNumber(values.limit, '--limit'),
                offset,
                includeSuperseded: values['include-superseded'],
            });
            if (values.json)
                printJson({ items, total, nextOffset });
            else if (items.length > 0 && process.stdout.isTTY) {
                const text = prettyList(items, { width: process.stdout.columns || 80, stream: process.stdout });
                if (!showInPager(text, process.env))
                    print(text);
            }
            else if (items.length > 0)
                print(items.map((i) => [i.slug, i.projectName ?? '-', i.summary ?? '-'].map(escapeText).join('\t')).join('\n'));
            if (nextOffset !== null)
                note(`Showing ${(offset ?? 0) + 1} to ${nextOffset} of ${total} items. For more, add --offset ${nextOffset}.`);
            const skippedLine = skippedNote(skipped, 'cli');
            if (skippedLine !== undefined)
                note(skippedLine);
            const mismatchLine = mismatchNote(items.filter((i) => i.integrity === 'mismatch').map((i) => i.slug), 'cli');
            if (mismatchLine !== undefined)
                note(mismatchLine);
            const supersededLine = values['include-superseded'] ? undefined : supersededNote(items);
            if (supersededLine !== undefined)
                note(supersededLine);
            if (items.length === 0 && (await storeIsMissing(service.home)))
                note(noStoreNote(service.home));
            return 0;
        }
        case 'read': {
            const slug = needSlug(positionals);
            const item = await service.readKnowledgeItem(slug);
            if (item === null)
                throw new KiError(await notFoundMessage(service.home, slug));
            if (values.json)
                printJson(item);
            else
                print(formatKnowledgeItem(item));
            return 0;
        }
        case 'open': {
            if (positionals.length > 2)
                throw new UsageError('"open" takes at most one slug.');
            const folder = await folderToOpen(service.home, positionals[1]);
            await openInEditor({ target: folder, env: process.env });
            if (values.json)
                printJson({ path: folder });
            else
                print(`Opened ${escapeText(folder)}`);
            return 0;
        }
        case 'create': {
            const slug = needSlug(positionals);
            if (values.summary === undefined)
                throw new UsageError('"create" needs --summary <text>.');
            const artifacts = [];
            for (const file of values.artifact ?? []) {
                const content = await fs.readFile(file, 'utf8').catch((error) => {
                    throw new KiError(`The artifact file ${quoted(path.basename(file))} cannot be read (${plainFsReason(error)}).`);
                });
                artifacts.push({ name: path.basename(file), content });
            }
            const item = await service.upsertKnowledgeItem({
                slug,
                summary: values.summary,
                artifacts,
                // Typed by a person, it wins. Otherwise an item that has no project gets the one of the folder the command runs in.
                projectName: values.project,
                defaultProjectName: await deriveProjectName(process.cwd()),
                tags: values.tag,
                references: values.reference,
                supersedes: values.supersedes,
            });
            if (values.json)
                printJson({ slug: item.slug, metadata: item.metadata, artifacts: artifacts.map((a) => a.name), ...(item.similar ? { similar: item.similar } : {}) });
            else
                print(escapeText(`Created or updated knowledge item: ${item.slug}`));
            if (item.similar !== undefined)
                note(similarNote(item.similar, 'cli'));
            return 0;
        }
        case 'approve': {
            const slug = needSlug(positionals);
            if (values.status === undefined)
                throw new UsageError('"approve" needs --status <draft|human-approved|rejected>.');
            // A person, not a program: a terminal on both ends, and the slug typed by hand.
            assertTerminal(process, 'approve');
            assertSlug(slug);
            if (!(await confirmBySlug({ slug, status: escapeText(values.status), input: process.stdin, output: process.stderr }))) {
                throw new KiError(`What was typed is not "${slug}", so the approval was not changed.`);
            }
            await service.setApproval(slug, values.status, values.by);
            if (values.json)
                printJson({ slug, status: values.status });
            else
                print(escapeText(`Approval of ${slug} is now ${values.status}.`));
            return 0;
        }
        case 'review': {
            const slug = needSlug(positionals);
            // A person, not a program: a terminal on both ends, checked before anything is written or opened.
            const outcome = await reviewItem({ service, slug, by: values.by, env: process.env, terminal: process, messages: process.stderr });
            if (values.json)
                printJson({ slug, ...outcome });
            else if (outcome.status !== undefined)
                print(escapeText(`Approval of ${slug} is now ${outcome.status}.`));
            else if (outcome.fileChanged)
                print('The decision is pending, so nothing was changed.');
            else
                print('The review file was not changed, so nothing was changed. If your editor returned at once, give it its wait flag, such as "code --wait" or "subl -w".');
            return 0;
        }
        case 'history': {
            const slug = needSlug(positionals);
            const versions = await service.listHistory(slug);
            if (values.json)
                printJson(versions);
            else if (versions.length > 0)
                print(versions.map((v) => [v.version, v.updatedAt ?? '-', v.summary ?? '-'].map(escapeText).join('\t')).join('\n'));
            else
                note(escapeText(`"${slug}" has no saved versions yet: one is kept each time the item is updated.`));
            return 0;
        }
        case 'restore': {
            const [, slug, version] = positionals;
            if (slug === undefined || version === undefined || positionals.length > 3)
                throw new UsageError('"restore" takes a slug and a version.');
            const item = await service.restoreKnowledgeItem(slug, version);
            if (values.json)
                printJson({ slug: item.slug, version, metadata: item.metadata, artifacts: item.artifacts.map((a) => a.name) });
            else
                print(escapeText(`Restored ${slug} to version ${version}. Its approval is now draft.`));
            return 0;
        }
        case 'validate': {
            if (positionals.length > 2)
                throw new UsageError('"validate" takes at most one slug.');
            const options = { staleDays: wholeNumber(values['stale-days'], '--stale-days') };
            const results = positionals[1] === undefined ? await service.validateAll(options) : [await service.validateKnowledgeItem(positionals[1], options)];
            if (values.json)
                printJson(results);
            else if (results.length > 0)
                print(validationLines(results));
            if (results.length === 0 && (await storeIsMissing(service.home)))
                note(noStoreNote(service.home));
            return results.every((r) => r.ok) ? 0 : 1;
        }
        default:
            throw new UsageError(`Unknown command "${positionals[0]}".`);
    }
}
// A reader that stops early (for example "| head -1") closes the pipe: that is the end of the work, not a failure.
process.stdout.on('error', (error) => {
    // A closed pipe is reported as EPIPE; a closed socket pair, which some programs use for a pipe, as one of the others.
    if (['EPIPE', 'ENOTCONN', 'ECONNRESET'].includes(error.code ?? ''))
        process.exit(0);
    throw error;
});
try {
    process.exitCode = await main(process.argv.slice(2));
}
catch (error) {
    if (error instanceof UsageError) {
        process.stderr.write(`${escapeText(error.message)}\n\n${USAGE}`);
        process.exitCode = 2;
    }
    else if (error instanceof KiError) {
        process.stderr.write(`${escapeText(error.message)}\n`);
        process.exitCode = 1;
    }
    else if (error?.code !== undefined) {
        // A file-system error is given in plain words, without its path.
        process.stderr.write(`A file could not be read or written (${plainFsReason(error)}). Check the store folder and its permissions.\n`);
        process.exitCode = 1;
    }
    else {
        throw error;
    }
}
