import { type KiValidation } from './types.js';
/**
 * `KiService.validateKnowledgeItem`: the item's folder, metadata.json and artifacts against format v1, and what a
 * failed or killed update left for it in the store root. A problem is reported, never fixed.
 */
export declare function validateKnowledgeItem(home: string, slug: string): Promise<KiValidation>;
/** `KiService.validateAll`. No store folder: an empty list. */
export declare function validateAll(home: string): Promise<KiValidation[]>;
