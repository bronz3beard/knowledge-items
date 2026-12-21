import { KiError, type KiListReport, type KnowledgeItem } from './types.js';
/** What read and approve say for an item folder with no metadata.json, with the two ways to fix it. */
export declare const noMetadataMessage: (slug: string) => string;
/** `KiService.listKnowledgeItemsReport` on the store in `home`. A folder that cannot be read as an item is skipped, not fatal. */
export declare function listKnowledgeItemsReport(home: string, projectName?: string): Promise<KiListReport>;
/** `KiService.readKnowledgeItem` on the store in `home`. */
export declare function readKnowledgeItem(home: string, slug: string): Promise<KnowledgeItem | null>;
/** Names of the real folders in the store root, sorted. Dot names (temp entries) and links are left out. */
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
