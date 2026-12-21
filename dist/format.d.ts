import type { KnowledgeItem } from './store.js';
/** An item as text for a person or a model: the header lines, the references, then each artifact in a code fence. */
export declare function formatKnowledgeItem(item: KnowledgeItem): string;
