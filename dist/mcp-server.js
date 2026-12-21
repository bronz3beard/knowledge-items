#!/usr/bin/env node
// A small MCP server over stdio: four tools on the store in KI_HOME. It opens no network connection and writes
// nothing but the store. stdout carries the protocol, so any message for a person goes to stderr.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { storeIsMissing } from './files.js';
import { formatKnowledgeItem, noStoreNote, skippedNote } from './format.js';
import { fileURLToPath } from 'node:url';
import { deriveProjectName } from './project.js';
import { notFoundMessage } from './read.js';
import { KiService } from './store.js';
import { APPROVAL_STATUSES, KiError, READER_MAX_FILE_BYTES, SLUG_PATTERN } from './types.js';
import { escapeText, plainFsReason, quoted, safeJson } from './text.js';
import { VERSION } from './version.js';
const SLUG_HELP = 'lowercase letters, digits and hyphens, at most 100 characters';
/** The limits this server sets on what a tool call may send; the summary is counted in characters (code points). The transport itself gives up on a request line over 10 MB. */
const MAX_SUMMARY_CHARS = 2000;
const MAX_ARTIFACT_BYTES = READER_MAX_FILE_BYTES;
const TOOLS = [
    {
        name: 'list_knowledge_items',
        description: 'Lists all knowledge items in the store: slug, summary and project. Items are shared across all projects; the project is an optional tag, and so is the filter. ' +
            'An empty list is normal: many users have no items, and nothing needs them. Folders that are not complete items are not listed; a second text then says how many. ' +
            'With no store folder yet, a second text says so.',
        inputSchema: {
            type: 'object',
            properties: {
                projectName: { type: 'string', description: 'Optional: only items tagged with this project' },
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
            },
            required: ['slug', 'summary', 'artifacts'],
        },
    },
    {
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
    },
];
const text = (value, isError = false) => ({ content: [{ type: 'text', text: value }], isError });
/** A one-line result or message. Every stored or caller-given value in it is escaped here, at the way out. */
const line = (value, isError = false) => text(escapeText(value), isError);
async function callTool(service, { name, args }) {
    switch (name) {
        case 'list_knowledge_items': {
            const projectName = typeof args.projectName === 'string' ? args.projectName : undefined;
            const { items, skipped } = await service.listKnowledgeItemsReport(projectName);
            const result = text(safeJson(items));
            // A second text, so that the first stays plain JSON for a caller that parses it.
            const skippedLine = skippedNote(skipped, 'mcp');
            if (skippedLine !== undefined)
                result.content.push({ type: 'text', text: skippedLine });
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
            const { slug, summary, artifacts, references, tags } = args;
            if (typeof summary === 'string' && [...summary].length > MAX_SUMMARY_CHARS) {
                throw new KiError('The summary is longer than 2,000 characters. Keep it short and put the text in an artifact.');
            }
            for (const artifact of Array.isArray(artifacts) ? artifacts : []) {
                if (typeof artifact?.content === 'string' && Buffer.byteLength(artifact.content) > MAX_ARTIFACT_BYTES) {
                    throw new KiError(`The artifact ${quoted(String(artifact.name))} is larger than 256 KB. Split it into smaller files.`);
                }
            }
            const item = await service.upsertKnowledgeItem({ slug, summary, artifacts, defaultProjectName: await deriveProjectName(await projectFolder()), references, tags });
            return line(`Successfully created/updated knowledge item: ${item.slug} (Project: ${item.metadata.projectName || 'global'})`);
        }
        case 'approve_knowledge_item': {
            const by = typeof args.by === 'string' ? args.by : undefined;
            await service.setApproval(args.slug, args.status, by);
            return line(`Successfully updated approval status for '${String(args.slug)}' to '${String(args.status)}'.`);
        }
        default:
            return line(`Unknown tool: ${name}`, true);
    }
}
const server = new Server({ name: 'knowledge-items', version: VERSION }, { capabilities: { tools: {} } });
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
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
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
