import type { KnowledgeItem } from './types.js';
/** A value on one line: "-" when it is not set, and JSON when a hand-written file holds something that is not text. */
export declare const shown: (value: unknown) => string;
/**
 * One line when a list passed over folders that are not items; undefined when it passed over none. The package is
 * not on PATH and the MCP server has no validate tool, so the line names the command line, and for `mcp` it says
 * that a person runs it.
 */
export declare function skippedNote(skipped: readonly string[], reader: 'cli' | 'mcp'): string | undefined;
/** What a create that looks like existing items says: their slugs, and what to consider instead. */
export declare const similarNote: (similar: readonly string[], reader: "cli" | "mcp") => string;
/**
 * What a list with no store folder says. The command line names the folder; the MCP tool passes no `home` and says
 * "(KI_HOME)", as its texts never hold the store's path. The folder may not be makeable there.
 */
export declare const noStoreNote: (home?: string) => string;
/** What a list says about items it shows although another item supersedes them; undefined when there are none. */
export declare function supersededNote(entries: ReadonlyArray<{
    slug: string;
    supersededBy?: readonly string[];
}>): string | undefined;
/** The one line that a read of an item marked `integrity: 'mismatch'` shows. */
export declare const mismatchWarning: (slug: string) => string;
/** What a list says when items on its page are marked `integrity: 'mismatch'`; undefined when none are. */
export declare function mismatchNote(slugs: readonly string[], reader: 'cli' | 'mcp'): string | undefined;
/** An item as text for a person or a model: the header lines, the references, then each artifact in a code fence. */
export declare function formatKnowledgeItem(item: KnowledgeItem): string;
