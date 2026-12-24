#!/usr/bin/env node
// A small MCP server over stdio: three tools on the store in KI_HOME, and a fourth, approve, only when it is started
// with --allow-approve. It opens no network connection and writes nothing but the store. stdout carries the
// protocol, so any message for a person goes to stderr.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { storeIsMissing } from './files.js';
import { formatKnowledgeItem, mismatchNote, noStoreNote, similarNote, skippedNote, supersededNote } from './format.js';
import { fileURLToPath } from 'node:url';
import { deriveProjectName } from './project.js';
import { notFoundMessage } from './read.js';
import { KiService } from './store.js';
import { APPROVAL_STATUSES, DEFAULT_LIST_LIMIT, KiError, MAX_LIST_LIMIT, READER_MAX_FILE_BYTES, SLUG_PATTERN } from './types.js';
import { escapeText, plainFsReason, quoted, safeJson } from './text.js';
import { VERSION } from './version.js';
const SLUG_HELP = 'lowercase letters, digits and hyphens, at most 100 characters';
/** The limits this server sets on what a tool call may send; the summary is counted in characters (code points). The transport itself gives up on a request line over 10 MB. */
const MAX_SUMMARY_CHARS = 2000;
const MAX_ARTIFACT_BYTES = READER_MAX_FILE_BYTES;
/**
 * The approve tool is offered only when the person who set the server up started it with this flag. Without it, a
 * model cannot set human-approved through this server: a person approves at a terminal with the command line.
 */
const ALLOW_APPROVE = process.argv.slice(2).includes('--allow-approve');
const TOOLS = [
    {
        name: 'list_knowledge_items',
        description: 'Lists the knowledge items in the store: slug, summary and project, as JSON { items, total, nextOffset }. Items are shared across all projects; the project is an optional tag, and so is the filter. ' +
            `One page at a time: ${DEFAULT_LIST_LIMIT} items unless limit says otherwise; when nextOffset is not null, call again with that offset for more. ` +
            'With query, items are ranked by where its words occur: slug first, then tags, then summary. Items another item supersedes are left out unless includeSuperseded is true. ' +
            'An item with approvalStale true was approved, but its content changed since: it is not approved. ' +
            'An empty list is normal: many users have no items, and nothing needs them. Folders that are not complete items are not listed; a second text then says how many. ' +
            'With no store folder yet, a second text says so.',
        inputSchema: {
            type: 'object',
            properties: {
                projectName: { type: 'string', description: 'Optional: only items tagged with this project' },
                query: { type: 'string', description: 'Optional: words to look for in the slug, tags and summary, in any letter case' },
                tags: { type: 'array', items: { type: 'string' }, description: 'Optional: only items that carry every one of these tags' },
                limit: { type: 'integer', minimum: 1, maximum: MAX_LIST_LIMIT, description: `Optional: the most items to return, default ${DEFAULT_LIST_LIMIT}` },
                offset: { type: 'integer', minimum: 0, description: 'Optional: how many items to pass over; use nextOffset from the last page' },
                includeSuperseded: { type: 'boolean', description: 'Optional: also list items that another item supersedes' },
            },
        },
    },
    {
        name: 'read_knowledge_item',
        description: 'Reads one knowledge item and its artifacts.',
        inputSchema: {
            type: 'object',
            properties: {
                slug: { type: 'string', pattern: SLUG_PATTERN.source, description: 'The slug of the knowledge item to read' },
            },
            required: ['slug'],
        },
    },
    {
        name: 'create_knowledge_item',
        description: 'Creates a knowledge item, or updates the one with that slug. An update keeps every metadata field and every artifact it does not name. ' +
            'A change to the summary or to an artifact of an approved item makes it a draft again. ' +
            'A new item that looks like existing ones is still created; a second text names them, so you can update one of them instead, or mark the new one as superseding them. ' +
            "Items are shared across all projects: what holds for one project only belongs in that project's AGENTS.md, not in an item. " +
            'Limits: the summary at most 2,000 characters, each artifact at most 256 KB, the whole request under 10 MB.',
        inputSchema: {
            type: 'object',
            properties: {
                slug: { type: 'string', pattern: SLUG_PATTERN.source, description: `Unique slug, for example auth-migration-insights (${SLUG_HELP})` },
                summary: { type: 'string', description: 'Concise summary of the knowledge, on one line, at most 2,000 characters' },
                artifacts: {
                    type: 'array',
                    description: 'The text of the item, as Markdown files of at most 256 KB each',
                    items: {
                        type: 'object',
                        properties: {
                            name: {
                                type: 'string',
                                description: 'A plain file name ending in .md, with no folder part. Other names are stored too, but a reader that takes only .md files skips them',
                            },
                            content: { type: 'string' },
                        },
                        required: ['name', 'content'],
                    },
                },
                references: { type: 'array', items: { type: 'string' }, description: 'Where the knowledge came from: conversation ids or URLs' },
                tags: { type: 'array', items: { type: 'string' } },
                supersedes: {
                    type: 'array',
                    items: { type: 'string', pattern: SLUG_PATTERN.source },
                    description: 'Optional: slugs of the items this one replaces. A list then hides them, and a read of one names this item',
                },
            },
            required: ['slug', 'summary', 'artifacts'],
        },
    },
];
/** Offered only with --allow-approve. */
const APPROVE_TOOL = {
    name: 'approve_knowledge_item',
    description: 'Sets the approval state of a knowledge item.',
    inputSchema: {
        type: 'object',
        properties: {
            slug: { type: 'string', pattern: SLUG_PATTERN.source, description: 'The slug of the knowledge item' },
            status: { type: 'string', enum: [...APPROVAL_STATUSES], description: 'The new approval status' },
            by: { type: 'string', description: 'Optional: who approved or rejected it' },
        },
        required: ['slug', 'status'],
    },
};
const OFFERED = ALLOW_APPROVE ? [...TOOLS, APPROVE_TOOL] : TOOLS;
const text = (value, isError = false) => ({ content: [{ type: 'text', text: value }], isError });
/** A one-line result or message. Every stored or caller-given value in it is escaped here, at the way out. */
const line = (value, isError = false) => text(escapeText(value), isError);
async function callTool(service, { name, args }) {
    switch (name) {
        case 'list_knowledge_items': {
            // Checked by the library: a value of the wrong type is refused with what is expected.
            const options = {
                projectName: args.projectName,
                query: args.query,
                tags: args.tags,
                limit: args.limit,
                offset: args.offset,
                includeSuperseded: args.includeSuperseded,
            };
            const { items, skipped, total, nextOffset } = await service.listKnowledgeItemsReport(options);
            const result = text(safeJson({ items, total, nextOffset }));
            // A second text, so that the first stays plain JSON for a caller that parses it.
            const skippedLine = skippedNote(skipped, 'mcp');
            if (skippedLine !== undefined)
                result.content.push({ type: 'text', text: skippedLine });
            const mismatchLine = mismatchNote(items.filter((i) => i.integrity === 'mismatch').map((i) => i.slug), 'mcp');
            if (mismatchLine !== undefined)
                result.content.push({ type: 'text', text: mismatchLine });
            const supersededLine = options.includeSuperseded === true ? undefined : supersededNote(items);
            if (supersededLine !== undefined)
                result.content.push({ type: 'text', text: supersededLine });
            if (items.length === 0 && (await storeIsMissing(service.home)))
                result.content.push({ type: 'text', text: noStoreNote() });
            return result;
        }
        case 'read_knowledge_item': {
            const item = await service.readKnowledgeItem(args.slug);
            return item === null ? line(await notFoundMessage(service.home, String(args.slug)), true) : text(formatKnowledgeItem(item));
        }
        case 'create_knowledge_item': {
            // A project name in the arguments is not used. A new item, or one without a project, gets the folder's.
            const { slug, summary, artifacts, references, tags, supersedes } = args;
            if (typeof summary === 'string' && [...summary].length > MAX_SUMMARY_CHARS) {
                throw new KiError('The summary is longer than 2,000 characters. Keep it short and put the text in an artifact.');
            }
            for (const artifact of Array.isArray(artifacts) ? artifacts : []) {
                if (typeof artifact?.content === 'string' && Buffer.byteLength(artifact.content) > MAX_ARTIFACT_BYTES) {
                    throw new KiError(`The artifact ${quoted(String(artifact.name))} is larger than 256 KB. Split it into smaller files.`);
                }
            }
            const item = await service.upsertKnowledgeItem({ slug, summary, artifacts, defaultProjectName: await deriveProjectName(await projectFolder()), references, tags, supersedes });
            const result = line(`Successfully created/updated knowledge item: ${item.slug} (Project: ${item.metadata.projectName || 'global'})`);
            if (item.similar !== undefined)
                result.content.push({ type: 'text', text: similarNote(item.similar, 'mcp') });
            return result;
        }
        case 'approve_knowledge_item': {
            if (!ALLOW_APPROVE) {
                return line('approve_knowledge_item is not offered by this server: approval is for a person. A person approves an item with the approve command of the knowledge-items command line, at a terminal, or starts this server with --allow-approve.', true);
            }
            const by = typeof args.by === 'string' ? args.by : undefined;
            await service.setApproval(args.slug, args.status, by);
            return line(`Successfully updated approval status for '${String(args.slug)}' to '${String(args.status)}'.`);
        }
        default:
            return line(`Unknown tool: ${name}`, true);
    }
}
/** What a client may show its model on connecting. It names the public address, never a path on this machine. */
const INSTRUCTIONS = 'Knowledge items keep decisions, findings and hand-off notes, so that a later session, in any editor and with any model, can read them. ' +
    'For setup or configuration help, the user can follow docs/ai-setup.md at https://github.com/bronz3beard/knowledge-items';
const server = new Server({ name: 'knowledge-items', version: VERSION }, { capabilities: { tools: {} }, instructions: INSTRUCTIONS });
/** The folder the work is done in: the first folder the client names (MCP roots), else the one this server runs in. */
async function projectFolder() {
    if (server.getClientCapabilities()?.roots) {
        try {
            const { roots } = await server.listRoots(undefined, { timeout: 2000 });
            const first = roots.find((root) => root.uri.startsWith('file://'));
            if (first !== undefined)
                return fileURLToPath(first.uri);
        }
        catch {
            // The client did not answer: the folder this server runs in is used.
        }
    }
    return process.cwd();
}
server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: OFFERED }));
server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
        // A new service for each call, so a bad KI_HOME is reported as that call's error.
        return await callTool(new KiService(), { name: request.params.name, args: request.params.arguments ?? {} });
    }
    catch (error) {
        // The model is never shown the store's path: it holds the user's home folder name.
        if (error instanceof KiError)
            return line(error.withoutPath ?? error.message, true);
        // A file-system error is given in plain words, without its path.
        const isFsError = typeof error?.code === 'string';
        const reason = isFsError ? `a file could not be read or written (${plainFsReason(error)})` : error instanceof Error ? error.message : String(error);
        return line(`${request.params.name} failed: ${reason}`, true);
    }
});
// The transport closes itself when a request line passes its 10 MB limit. Say so and exit with a failure, instead of
// going quiet. A normal end of input closes nothing here: the process just ends with 0.
let transportError;
server.onerror = (error) => {
    transportError = error;
};
server.onclose = () => {
    if (transportError === undefined)
        return;
    const message = /maximum size/.test(transportError.message)
        ? 'knowledge-items: a request was larger than 10 MB, so the connection was closed. Send smaller artifacts.'
        : `knowledge-items: the connection was closed after an error: ${escapeText(transportError.message)}`;
    process.stderr.write(`${message}\n`, () => process.exit(1));
};
await server.connect(new StdioServerTransport());
