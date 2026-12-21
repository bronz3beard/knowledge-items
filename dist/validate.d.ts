import { type KiValidation } from './types.js';
/** Checks one item on disk against format v1. */
export declare function validateKnowledgeItem(home: string, slug: string): Promise<KiValidation>;
/** Checks every folder in the store, sorted by name. A folder whose name is not a slug is reported, not skipped. */
export declare function validateAll(home: string): Promise<KiValidation[]>;
