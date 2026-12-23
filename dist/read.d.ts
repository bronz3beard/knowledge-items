import { type ArtifactBytes } from './content.js';
import { KiError, type KiListOptions, type KiListReport, type KiVersion, type KnowledgeItem } from './types.js';
/** What read and approve say for an item folder with no metadata.json, with the two ways to fix it. */
export declare const noMetadataMessage: (slug: string) => string;
/** What read, approve and validate say when there is no item of `slug`. With no store folder, they say that too. */
export declare function notFoundMessage(home: string, slug: string): Promise<string>;
/** An item whose metadata.json could be read: what lists, the supersedes lookup and the similar-items check go through. */
export interface StoredItem {
    slug: string;
    metadata: Record<string, unknown>;
}
/** Every readable item of the store, sorted by slug, and the folders passed over. A folder that cannot be read as an item is skipped, not fatal. */
export declare function readAll(home: string): Promise<{
    items: StoredItem[];
    skipped: string[];
}>;
/** For each slug that some item supersedes: the slugs of those items, sorted. An item naming itself is not counted. */
export declare function supersededBy(items: readonly StoredItem[]): Map<string, string[]>;
/** The supersedes links between items that are in the store: for each item, the other items it names. */
export declare function supersedesGraph(items: readonly StoredItem[]): Map<string, string[]>;
/** The items in a supersedes cycle with `slug`, itself included, sorted; empty when it is in none. */
export declare function supersedesCycle(graph: ReadonlyMap<string, readonly string[]>, slug: string): string[];
/**
 * The items whose words (slug and summary) overlap with `of`'s by at least `SIMILAR_THRESHOLD`, most alike first,
 * then by slug. `of` itself is left out.
 */
export declare function similarItems(items: readonly StoredItem[], of: {
    slug: string;
    summary: unknown;
}): Array<{
    slug: string;
    score: number;
}>;
/** `KiService.listKnowledgeItemsReport` on the store in `home`: filter, rank, then cut out one page. */
export declare function listKnowledgeItemsReport(home: string, options?: KiListOptions): Promise<KiListReport>;
/** The regular files in an item's `artifacts/` as bytes, sorted by name. */
export declare function artifactFiles(home: string, slug: string): Promise<ArtifactBytes[]>;
/**
 * What to do about an item whose files do not match contentHash: restore the newest saved version, or save the item
 * again when the change was meant. Sentences without the last full stop, for validate.
 */
export declare function restoreAdvice(slug: string, newest: string | undefined): string;
/**
 * `KiService.readKnowledgeItem` on the store in `home`. When the files do not match contentHash, a writer may be in
 * the middle of an update: the read looks again a few times, about 0.4 s in all. If they still do not match, it
 * returns the item as it is on disk, marked `integrity: 'mismatch'` and never approved, rather than refusing it:
 * another writer may have changed it without updating contentHash.
 */
export declare function readKnowledgeItem(home: string, slug: string): Promise<KnowledgeItem | null>;
/** The saved versions of an item, newest first: the folders in `<slug>/.history/`. None when there is no such folder. */
export declare function versionNames(home: string, slug: string): Promise<string[]>;
/** `KiService.listHistory`: each saved version, newest first, with its updatedAt and summary when they can be read. */
export declare function listVersions(home: string, slug: string): Promise<KiVersion[]>;
/**
 * Names of the folders and links in the store root, sorted: what a person sees as items. Dot names (temp entries)
 * and plain files are left out. A link is never read as an item, but it is named, so a list can count it as passed
 * over and validate can report it.
 */
export declare function itemFolders(home: string): Promise<string[]>;
/**
 * Why there is no item of `slug` to read: the store is not a folder, or the item's folder has no metadata.json.
 * Undefined when the item is simply not there.
 */
export declare function whyNoItem(home: string, slug: string): Promise<KiError | undefined>;
/** The parsed metadata.json of an item; undefined when the item or the file is not there. */
export declare function readMetadata(home: string, slug: string): Promise<Record<string, unknown> | undefined>;
/** True when the store holds an entry named `slug`, whatever it is. */
export declare function hasFolder(home: string, slug: string): Promise<boolean>;
/** Names of the regular files in a folder, sorted; none when the folder is missing or is a link. */
export declare function regularFiles(dir: string): Promise<string[]>;
