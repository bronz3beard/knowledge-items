import type { LockOptions } from './lock.js';
/**
 * A slug is the item's folder name: lowercase letters, digits and hyphens, starting with a letter or digit, at most
 * 100 characters. No dot is allowed, so a temp entry, a lock or kept copies (all dot names) can never be an item.
 */
export declare const SLUG_PATTERN: RegExp;
/**
 * The approval labels, in this order. `draft`: nobody has checked it. `human-approved`: a person read it and it can
 * be relied on. `rejected`: a person read it and it is wrong or of no use. The package hides or blocks nothing by it.
 */
export declare const APPROVAL_STATUSES: readonly ["draft", "human-approved", "rejected"];
/** The fields every metadata.json must have. The JSON Schema in spec/ lists the same; a test keeps them equal. */
export declare const REQUIRED_FIELDS: readonly ["summary", "createdAt", "updatedAt"];
/** What a strict outside reader accepts: larger files, or more Markdown artifacts, make it refuse the item. */
export declare const READER_MAX_FILE_BYTES: number;
/** The most `.md` artifacts a strict outside reader accepts in one item. `validate` warns above it. */
export declare const READER_MAX_ARTIFACTS = 50;
/** Temp files and folders in the store root start with this. */
export declare const TEMP_PREFIX = ".tmp-";
/** Old copies that a failed update could not put back: `.kept.<slug>.<id>` in the store root. A dot is not in any slug. */
export declare const KEPT_PREFIX = ".kept.";
/** A leftover temp folder the copy has claimed for removal: `.sweep-<id>` in the store root. No other code makes one. */
export declare const SWEEP_PREFIX = ".sweep-";
/** The folder in an item that keeps its earlier versions: `<slug>/.history/<version>/`. Readers do not look in it. */
export declare const HISTORY_DIR = ".history";
/** How many earlier versions an item keeps. The oldest beyond this are deleted at the next update. */
export declare const KEEP_VERSIONS = 5;
/** A list returns at most this many items when no limit is given. */
export declare const DEFAULT_LIST_LIMIT = 50;
/** The largest limit a list accepts. */
export declare const MAX_LIST_LIMIT = 200;
/** `validate` says an item is due for review when it was not updated in this many days. */
export declare const DEFAULT_STALE_DAYS = 180;
/** One of the approval labels in `APPROVAL_STATUSES`. */
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
/** The approval record in metadata.json. An approval replaces the whole record. */
export interface KiApproval {
    /** The label: draft, human-approved or rejected. */
    status: ApprovalStatus;
    /** ISO 8601 time the label was set. */
    timestamp?: string;
    /** Who set it, as the caller gave it. Never an empty string: an empty name is stored as not given. */
    by?: string;
    /** Set with `human-approved`: the `contentHash` of the content that was approved. */
    approvedHash?: string;
    /** Why it was set, as the person wrote it (the `note:` line of a review). Never an empty string. */
    note?: string;
}
/** metadata.json. Fields this library does not know are kept as they are. */
export interface KiMetadata {
    /** Short summary of the item. */
    summary: string;
    /** ISO 8601 time the item was created. */
    createdAt: string;
    /** ISO 8601 time the item was last changed. */
    updatedAt: string;
    /** Where the knowledge came from: conversation ids or URLs. */
    references?: string[];
    /** An optional tag: the project the item was written in. It never hides the item. */
    projectName?: string;
    /** Free labels for finding the item again. */
    tags?: string[];
    /** Not set until someone sets a label: an item without one is not approved. */
    approval?: KiApproval;
    /** `sha256:<hex>` over the summary and the artifacts, written at every write. See "Content hash" in spec/format-v1.md. */
    contentHash?: string;
    /** Slugs of the items this one replaces. A list hides those items unless it is asked for them. */
    supersedes?: string[];
    /** Any other field, such as one another program added. Every update keeps it as it is. */
    [field: string]: unknown;
}
/** One file of an item, in `<slug>/artifacts/`. */
export interface KiArtifact {
    /** A plain file name with no folder part, such as `notes.md`. Only `.md` files are read by a strict reader. */
    name: string;
    /** The file's text. */
    content: string;
}
/** An item: as a read returns it, or as a create or an update wrote it. */
export interface KnowledgeItem {
    /** The item's folder name; see `SLUG_PATTERN`. */
    slug: string;
    /** metadata.json, unknown fields included. */
    metadata: KiMetadata;
    /**
     * From a read: the regular files in `artifacts/`, sorted by name; links and folders there are left out. From a
     * create or an update: the artifacts that call wrote.
     */
    artifacts: KiArtifact[];
    /**
     * From a read: true when the item is `human-approved` but its content no longer matches `approval.approvedHash`.
     * Such an item is not approved. The file is not changed by the read.
     */
    approvalStale?: boolean;
    /** From a read: the items whose `supersedes` names this one. Not set when there are none. */
    supersededBy?: string[];
    /**
     * From a read: `'mismatch'` when the summary or artifacts still do not match `contentHash` after the read looked
     * again for about 0.4 s. Another writer changed the item without updating `contentHash`, a person edited it, or an
     * update was cut short. The content is returned as it is on disk; it is never approved (`approvalStale` is set when
     * its status is `human-approved`), validate reports it, approve refuses it, and saving the item again records it.
     */
    integrity?: 'mismatch';
}
/** What a create or an update gives back: the item, and on a create the items that look like it. */
export interface KiWriteResult extends KnowledgeItem {
    /** On a create only: slugs of items whose words overlap with the new one's by at least `SIMILAR_THRESHOLD`. Not set when none do. */
    similar?: string[];
}
/** What a create or an update gives. A field left out keeps the value the item has. */
export interface UpsertKiInput {
    /** The item to create, or to update when it is there. */
    slug: string;
    /** Replaces the summary. A change to it makes an approved item a draft again. */
    summary: string;
    /** Written or replaced by name. Artifacts the item has and this list does not name stay as they are. */
    artifacts: KiArtifact[];
    /** Written as given: it replaces the project the item has. */
    projectName?: string;
    /** Written only when the item has no project yet (a new item, or an older one without). */
    defaultProjectName?: string;
    /** Replaces the references when given. */
    references?: string[];
    /** Replaces the tags when given. */
    tags?: string[];
    /** Replaces the approval record when given. When it is not given, see `summary` and `artifacts`. */
    approval?: KiApproval;
    /** Replaces `supersedes` when given: the slugs of the items this one replaces. */
    supersedes?: string[];
}
/** Which items a list returns. Every field is optional. */
export interface KiListOptions {
    /** Only items tagged with this project. */
    projectName?: string;
    /** Only items that carry every one of these tags. */
    tags?: string[];
    /**
     * Words to look for, in any letter case, in the slug, the tags and the summary. Items with none of them are left
     * out; the rest are ranked by where the words occur (slug 3, a tag 2, the summary 1, per word), newest first on a tie.
     */
    query?: string;
    /** The most items to return: 1 to `MAX_LIST_LIMIT`. Default `DEFAULT_LIST_LIMIT`. */
    limit?: number;
    /** How many items of the whole result to pass over first. Default 0. */
    offset?: number;
    /** Also list the items another item supersedes. */
    includeSuperseded?: boolean;
}
/** How `validate` judges age. */
export interface KiValidateOptions {
    /** An item not updated in this many days is due for review. Default `DEFAULT_STALE_DAYS`. */
    staleDays?: number;
}
/** One saved version of an item, from `<slug>/.history/<version>/`. */
export interface KiVersion {
    /** The version's folder name: the time it was saved. Pass it to a restore. */
    version: string;
    /** The `updatedAt` of the item as it was then; not set when it cannot be read. */
    updatedAt?: string;
    /** The summary as it was then; not set when it cannot be read. */
    summary?: string;
}
/** One line of a list. */
export interface KiListEntry {
    /** The item's slug: the name of its folder in the store. */
    slug: string;
    /** Not set when metadata.json holds no summary text. */
    summary?: string;
    /** The item's project tag; not set when it has none. */
    projectName?: string;
    /** Set when the item is `human-approved` but its content changed since: it is not approved. */
    approvalStale?: boolean;
    /** Set, with `includeSuperseded`, on an item that others supersede: their slugs. */
    supersededBy?: string[];
    /** `'mismatch'` when the summary or artifacts do not match `contentHash`, as on a read. A list does not look again. */
    integrity?: 'mismatch';
}
/** One page of a list, and what it passed over. */
export interface KiListReport {
    /** The items of this page: sorted by slug, or by rank with a query. */
    items: KiListEntry[];
    /** Folders in the store that are not listed because they are not complete, readable items. `validate` says why. */
    skipped: string[];
    /** How many items match, on every page together. */
    total: number;
    /** The offset of the next page; null when this is the last. */
    nextOffset: number | null;
}
/** What is wrong with a metadata.json, one plain sentence each. */
export interface MetadataCheck {
    /** Breaks format v1. A write never stores metadata with an error. */
    errors: string[];
    /** Allowed by the format, but some readers pass the item over or refuse it. */
    warnings: string[];
}
/** The check of one folder in the store. */
export interface KiValidation extends MetadataCheck {
    /** The folder name; it may not be a valid slug. */
    slug: string;
    /** True when there are no errors. Warnings and advice do not make it false. */
    ok: boolean;
    /**
     * Things a person may want to act on that break nothing: no contentHash yet, an approval the content has outgrown,
     * an item due for review, items that look alike. Each says what to do.
     */
    advice: string[];
}
/** How to make a `KiService`. Every field is optional. */
export interface KiServiceOptions {
    /** The store folder. Default: `resolveKiHome()`, read by each call, not when the service is made. */
    home?: string;
    /** The clock, for tests. */
    now?: () => Date;
    /** How long a write waits for the item's lock. For tests and slow disks. */
    lock?: LockOptions;
    /** The key that tells two artifact names are one file, for tests. */
    artifactNameKey?: (name: string) => string;
}
/**
 * The options of one KiService with every default filled in. The functions that write get it as their first
 * argument, the way a method gets `this`; functions that only read take the store folder alone. Internal: not
 * exported from the package.
 */
export interface StoreContext {
    /** The store folder, absolute. */
    readonly home: string;
    /** The clock for `createdAt`, `updatedAt` and the approval time. */
    readonly now: () => Date;
    /** Two artifact names with the same key are one file on some disks. */
    readonly nameKey: (name: string) => string;
    /** How long a write waits for the item's lock. */
    readonly lock: LockOptions;
}
/**
 * An error whose message is meant to be shown to the caller as it is: plain words, no stack, no absolute path
 * unless the person needs it to act. The command line prints it on stderr; the MCP server returns it as the tool's
 * error. Any other error is a bug or a file-system failure, and callers word those themselves.
 */
export declare class KiError extends Error {
    /** Set so that `String(error)` and a log name the type. */
    name: string;
    /**
     * The same message without the store's path, which holds the user's home folder name: it says "the store folder
     * (KI_HOME)" instead. The MCP server shows this one to the model. Undefined when the message holds no path.
     */
    readonly withoutPath?: string;
    /** `message` is for the command line and the library; `options.withoutPath`, when the message holds a path, for the MCP server. */
    constructor(message: string, options?: {
        withoutPath?: string;
    });
}
/**
 * The `KI_HOME` setting itself cannot be used, for example it is not an absolute path. A caller for whom items are
 * optional can tell it from every other refusal and go on without items. A store folder that cannot be made or read
 * is a plain `KiError`: that happens with a folder given in code too.
 */
export declare class KiHomeError extends KiError {
    name: string;
}
