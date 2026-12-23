import * as read from './read.js';
import { type KiValidateOptions, type KiValidation } from './types.js';
/** What validate needs besides the store: the time now, and the other items once for a whole run. */
export interface ValidateContext {
    home: string;
    now: Date;
    options: KiValidateOptions;
    /** Every readable item, for the similar-items check. Read once by validateAll; read here when not given. */
    items?: read.StoredItem[];
}
/**
 * `KiService.validateKnowledgeItem`: the item's folder, metadata.json and artifacts against format v1, and what a
 * failed or killed update left for it in the store root. A problem is reported, never fixed.
 */
export declare function validateKnowledgeItem(vctx: ValidateContext, slug: string): Promise<KiValidation>;
/** `KiService.validateAll`. No store folder: an empty list. */
export declare function validateAll(vctx: ValidateContext): Promise<KiValidation[]>;
