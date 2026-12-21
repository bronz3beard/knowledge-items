import type { KnowledgeItem } from './types.js';
/**
 * One line when a list passed over folders that are not items; undefined when it passed over none. The package is
 * not on PATH and the MCP server has no validate tool, so the line names the command line, and for `mcp` it says
 * that a person runs it.
 */
export declare function skippedNote(skipped: readonly string[], reader: 'cli' | 'mcp'): string | undefined;
/** An item as text for a person or a model: the header lines, the references, then each artifact in a code fence. */
export declare function formatKnowledgeItem(item: KnowledgeItem): string;
