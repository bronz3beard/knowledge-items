import { type KiListReport, type KnowledgeItem } from './types.js';
export declare const noMetadataMessage: (slug: string) => string;
/**
 * The same list, and the folders it passed over: a name that is not a slug, or a metadata.json that is missing or
 * cannot be read or parsed. They are counted with or without `projectName`, as their project cannot be known.
 */
export declare function listKnowledgeItemsReport(home: string, projectName?: string): Promise<KiListReport>;
/**
 * The item with its artifacts, or null when there is none of that slug. A folder without metadata.json is an
 * error, not null: the person must learn that something is there. Links are never followed.
 */
export declare function readKnowledgeItem(home: string, slug: string): Promise<KnowledgeItem | null>;
/** Names of the real folders in the store root, sorted. Dot names (temp entries) and links are left out. */
export declare function itemFolders(home: string): Promise<string[]>;
/** The parsed metadata.json of an item; undefined when the item or the file is not there. */
export declare function readMetadata(home: string, slug: string): Promise<Record<string, unknown> | undefined>;
/** True when the store holds an entry named `slug`, whatever it is. */
export declare function hasFolder(home: string, slug: string): Promise<boolean>;
/** Names of the regular files in a folder, sorted; none when the folder is missing or is a link. */
export declare function regularFiles(dir: string): Promise<string[]>;
