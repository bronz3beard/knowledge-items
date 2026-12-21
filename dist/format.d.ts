import type { KnowledgeItem } from './types.js';
/** One line for a person when a list passed over folders that are not items; undefined when it passed over none. */
export declare function skippedNote(skipped: readonly string[]): string | undefined;
/** An item as text for a person or a model: the header lines, the references, then each artifact in a code fence. */
export declare function formatKnowledgeItem(item: KnowledgeItem): string;
