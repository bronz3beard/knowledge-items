import { type ApprovalStatus, type KiListEntry, type KiListReport, type KiServiceOptions, type KiValidation, type KnowledgeItem, type UpsertKiInput } from './types.js';
export declare class KiService {
    readonly home: string;
    private readonly ctx;
    constructor(options?: KiServiceOptions);
    /**
     * Every readable item, sorted by slug; only those of `projectName` when it is given. An item whose metadata.json
     * cannot be read or parsed is passed over; one with no summary is listed without one.
     */
    listKnowledgeItems(projectName?: string): Promise<KiListEntry[]>;
    /**
     * The same list, and the folders it passed over: a name that is not a slug, or a metadata.json that is missing or
     * cannot be read or parsed. They are counted with or without `projectName`, as their project cannot be known.
     */
    listKnowledgeItemsReport(projectName?: string): Promise<KiListReport>;
    /**
     * The item with its artifacts, or null when there is none of that slug. A folder without metadata.json is an
     * error, not null: the person must learn that something is there. Links are never followed.
     */
    readKnowledgeItem(slug: string): Promise<KnowledgeItem | null>;
    /**
     * Creates the item, or updates it. An update merges: every metadata field the input does not give is kept as it
     * is, known or not, and artifacts the input does not name stay in place. The whole call holds the item's lock.
     */
    upsertKnowledgeItem(input: UpsertKiInput): Promise<KnowledgeItem>;
    /** Sets the approval record of an item. Every other field is kept. The call holds the item's lock. */
    setApproval(slug: string, status: ApprovalStatus, by?: string): Promise<void>;
    /** Checks one item on disk against format v1. */
    validateKnowledgeItem(slug: string): Promise<KiValidation>;
    /** Checks every folder in the store, sorted by name. A folder whose name is not a slug is reported, not skipped. */
    validateAll(): Promise<KiValidation[]>;
}
