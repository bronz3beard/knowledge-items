import type { KnowledgeItem } from './types.js';
/**
 * One line when a list passed over folders that are not items; undefined when it passed over none. The package is
 * not on PATH and the MCP server has no validate tool, so the line names the command line, and for `mcp` it says
 * that a person runs it.
 */
export declare function skippedNote(skipped: readonly string[], reader: 'cli' | 'mcp'): string | undefined;
/**
 * What a list with no store folder says. The command line names the folder; the MCP tool passes no `home` and says
 * "(KI_HOME)", as its texts never hold the store's path. The folder may not be makeable there.
 */
export declare const noStoreNote: (home?: string) => string;
/** An item as text for a person or a model: the header lines, the references, then each artifact in a code fence. */
export declare function formatKnowledgeItem(item: KnowledgeItem): string;
