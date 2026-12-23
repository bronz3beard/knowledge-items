import * as approve from './approve.js';
import type { ApprovalStatus, KiListEntry, KiListOptions, KiListReport, KiServiceOptions, KiValidateOptions, KiValidation, KiVersion, KiWriteResult, KnowledgeItem, UpsertKiInput } from './types.js';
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
     * One page of the readable items, sorted by slug (by rank with a query); see `KiListOptions` for the filters. Items
     * another item supersedes are left out unless `includeSuperseded` is set. An item whose metadata.json cannot be read
     * or parsed is passed over; one with no summary is listed without one.
     */
    listKnowledgeItems(options?: KiListOptions): Promise<KiListEntry[]>;
    /**
     * The same page, with `total` and `nextOffset`, and the folders it passed over: a name that is not a slug, a link,
     * or a metadata.json that is missing or cannot be read or parsed. They are counted whatever the filters, as their
     * project and tags cannot be known.
     */
    listKnowledgeItemsReport(options?: KiListOptions): Promise<KiListReport>;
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
    upsertKnowledgeItem(input: UpsertKiInput): Promise<KiWriteResult>;
    /**
     * Sets the approval record of an item. Every other field is kept. A `human-approved` record holds the item's
     * contentHash as `approvedHash`. The call holds the item's lock. The library does not ask who calls it: the command
     * line and the MCP server decide who may approve.
     */
    setApproval(slug: string, status: ApprovalStatus, by?: string): Promise<void>;
    /**
     * As `setApproval`, with an optional `note`, but only when the item is still what the person was shown: the same
     * `contentHash` and `updatedAt` as `seen`. Checked under the item's lock; otherwise nothing is written. The
     * command line's review uses it.
     */
    setApprovalIfUnchanged(input: {
        slug: string;
        status: ApprovalStatus;
        by?: string;
        note?: string;
        seen: approve.SeenItem;
    }): Promise<void>;
    /** The saved versions of an item, newest first. Throws when there is no such item. */
    listHistory(slug: string): Promise<KiVersion[]>;
    /** Puts a saved version back, as a draft, and saves the item as it was first. The call holds the item's lock. */
    restoreKnowledgeItem(slug: string, version: string): Promise<KnowledgeItem>;
    /** Checks one item on disk against format v1, and what it says: its hashes, its age and the items like it. */
    validateKnowledgeItem(slug: string, options?: KiValidateOptions): Promise<KiValidation>;
    /** Checks every folder and link in the store, sorted by name. A name that is not a slug is reported, not skipped. */
    validateAll(options?: KiValidateOptions): Promise<KiValidation[]>;
}
