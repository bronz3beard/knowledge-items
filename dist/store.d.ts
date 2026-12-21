import { type LockOptions } from './lock.js';
/** A slug is the item's folder name. */
export declare const SLUG_PATTERN: RegExp;
export declare const APPROVAL_STATUSES: readonly ["draft", "human-approved", "rejected"];
export declare const REQUIRED_FIELDS: readonly ["summary", "createdAt", "updatedAt"];
/** What a strict outside reader accepts: larger files, or more Markdown artifacts, make it refuse the item. */
export declare const READER_MAX_FILE_BYTES: number;
export declare const READER_MAX_ARTIFACTS = 50;
/** Temp files and folders in the store root start with this. */
export declare const TEMP_PREFIX = ".tmp-";
/** Old copies that a failed update could not put back: `.kept.<slug>.<id>` in the store root. A dot is not in any slug. */
export declare const KEPT_PREFIX = ".kept.";
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export interface KiApproval {
    status: ApprovalStatus;
    timestamp?: string;
    by?: string;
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
    tags?: string[];
    approval?: KiApproval;
    [field: string]: unknown;
}
export interface KiArtifact {
    name: string;
    content: string;
}
export interface KnowledgeItem {
    slug: string;
    metadata: KiMetadata;
    artifacts: KiArtifact[];
}
export interface UpsertKiInput {
    slug: string;
    summary: string;
    artifacts: KiArtifact[];
    /** Written as given: it replaces the project the item has. */
    projectName?: string;
    /** Written only when the item has no project yet (a new item, or an older one without). */
    defaultProjectName?: string;
    references?: string[];
    tags?: string[];
    approval?: KiApproval;
}
export interface KiListEntry {
    slug: string;
    /** Not set when metadata.json holds no summary text. */
    summary?: string;
    projectName?: string;
}
export interface KiListReport {
    items: KiListEntry[];
    /** Folders in the store that are not listed because they are not complete, readable items. `validate` says why. */
    skipped: string[];
}
export interface MetadataCheck {
    errors: string[];
    warnings: string[];
}
export interface KiValidation extends MetadataCheck {
    slug: string;
    ok: boolean;
}
export interface KiServiceOptions {
    /** The store folder. Default: `resolveKiHome()`. */
    home?: string;
    /** The clock, for tests. */
    now?: () => Date;
    /** How long a write waits for the item's lock. For tests and slow disks. */
    lock?: LockOptions;
    /** The key that tells two artifact names are one file, for tests. */
    artifactNameKey?: (name: string) => string;
}
/** An error whose message is meant to be shown to the caller as it is. */
export declare class KiError extends Error {
    name: string;
}
/** The store folder: `KI_HOME` when set, else `.knowledge-items` in the home folder. */
export declare function resolveKiHome(env?: Record<string, string | undefined>): string;
/** The store folder must be absolute: a relative one would depend on where the caller happens to run. */
export declare function assertAbsoluteHome(home: unknown): asserts home is string;
export declare function isValidSlug(slug: unknown): slug is string;
export declare function assertSlug(slug: unknown): asserts slug is string;
/** True when renaming a folder to `target` failed because `target` is already there. */
export declare function renameLostToExisting(error: unknown, target: string): Promise<boolean>;
/** Checks a parsed metadata.json against format v1. Errors break the format; warnings hide the item from some readers. */
export declare function validateMetadata(value: unknown): MetadataCheck;
export declare class KiService {
    readonly home: string;
    private readonly now;
    private readonly nameKey;
    private readonly lock;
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
    private upsertLocked;
    /** True when an artifact of the input is not in the item with the same text. */
    private changesAnArtifact;
    /**
     * Updates an item that is there. The artifacts are written to a temp folder first and counted there, so two names
     * that are one file never reach the item. Then they are placed one by one, metadata.json last. A failure on the
     * way undoes the steps already taken, newest first. If an undo step fails too, the old copies are not deleted:
     * they are kept in the store root and the error says where.
     */
    private replaceInPlace;
    /** Runs `work` while this process holds the item's lock. The lock is given back whatever happens. */
    private locked;
    /** Sets the approval record of an item. Every other field is kept. The call holds the item's lock. */
    setApproval(slug: string, status: ApprovalStatus, by?: string): Promise<void>;
    /** Checks one item on disk against format v1. */
    validateKnowledgeItem(slug: string): Promise<KiValidation>;
    /** Checks every folder in the store, sorted by name. A folder whose name is not a slug is reported, not skipped. */
    validateAll(): Promise<KiValidation[]>;
    /** Names of the real folders in the store root, sorted. Dot names (temp entries) and links are left out. */
    private itemFolders;
    /** The parsed metadata.json of an item; undefined when the item or the file is not there. */
    private readMetadata;
    /** True when the store holds an entry named `slug`, whatever it is. */
    private hasFolder;
    /** Names of the regular files in a folder, sorted; none when the folder is missing or is a link. */
    private regularFiles;
    private assertRealFolder;
    /**
     * Refuses, before anything is written, an artifact that would land on a different existing file of the item (a
     * name that differs only in letter case or accent form), or on something that is not a regular file. The name key
     * is asked first, then the file system itself, which knows the pairs the key does not.
     */
    private checkArtifactTargets;
    /** Builds a new item in a temp folder and renames it into place. False when the slug was taken meanwhile. */
    private createWhole;
    /**
     * Puts one staged artifact into the item's artifacts folder and returns the step that undoes it. A name that is
     * not in the folder is placed only if it is free: the disk itself refuses it when a file it treats as the same
     * (another letter case or accent form) is there, and then so does this call. A name that is in the folder, spelled
     * the same, is replaced by a rename, and the old file is kept as `backup` for the undo.
     */
    private placeArtifact;
    /**
     * Writes the artifacts into a new folder and counts the files there. Fewer files than names means the file system
     * took two names for one file: nothing is reported as written that is not its own file on disk.
     */
    private stageArtifacts;
    /** Writes a temp file in the store root, then renames it over `target`. */
    private writeFileAtomic;
}
