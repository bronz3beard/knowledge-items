import type { ApprovalStatus, KiListEntry, KiListReport, KiServiceOptions, KiValidation, KnowledgeItem, UpsertKiInput } from './types.js';
/**
 * The library: list, read, create or update, approve and validate the items in one store folder. Making one touches
 * no disk, and no call makes the store folder except a create. A store folder that is not there reads as empty.
 */
export declare class KiService {
    private readonly givenHome;
    private readonly defaults;
    /**
     * Throws a `KiError` when `options.home` is given and is not an absolute path. `KI_HOME` is not read here: with
     * no `options.home`, each call reads it, so a bad `KI_HOME` fails that call, never the making of the service.
     */
    constructor(options?: KiServiceOptions);
    /** The store folder, absolute: `options.home`, else `resolveKiHome()` read now. Throws when `KI_HOME` is unusable. */
    get home(): string;
    /** The options of this call, with the store folder read once for the whole call. */
    private get ctx();
    /**
     * Every readable item, sorted by slug; only those of `projectName` when it is given. An item whose metadata.json
     * cannot be read or parsed is passed over; one with no summary is listed without one.
     */
    listKnowledgeItems(projectName?: string): Promise<KiListEntry[]>;
    /**
     * The same list, and the folders it passed over: a name that is not a slug, a link, or a metadata.json that is
     * missing or cannot be read or parsed. They are counted with or without `projectName`, as their project cannot be
     * known.
     */
    listKnowledgeItemsReport(projectName?: string): Promise<KiListReport>;
    /**
     * The item with its artifacts, or null when there is none of that slug. A folder without metadata.json is an
     * error, not null: the person must learn that something is there. So is a store path that holds something other
     * than a folder. Links are never followed.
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
    /** Checks every folder and link in the store, sorted by name. A name that is not a slug is reported, not skipped. */
    validateAll(): Promise<KiValidation[]>;
}
