// Reading: list and read items, and the reads that writes and checks share. Nothing here writes, and nothing here
// takes the item's lock, so a read can come in the middle of an update. An update places the artifacts one by one
// and metadata.json last: a reader may see some new artifacts with the old metadata. See "Limits" in ARCHITECTURE.md.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { hasCode, lstatIfThere, storeCannotBeRead, storeIsMissing, storeNotAFolder } from './files.js';
import { isRecord, parseJson } from './metadata.js';
import { assertSlug, isValidSlug } from './paths.js';
import { plainFsReason } from './text.js';
import { KiError, type KiArtifact, type KiListEntry, type KiListReport, type KiMetadata, type KnowledgeItem } from './types.js';

/** What read and approve say for an item folder with no metadata.json, with the two ways to fix it. */
export const noMetadataMessage = (slug: string): string =>
  `Knowledge item "${slug}" has no metadata.json, so it is not a complete item. Create it again with the same slug to add one, or delete its folder.`;

/** What read, approve and validate say when there is no item of `slug`. With no store folder, they say that too. */
export async function notFoundMessage(home: string, slug: string): Promise<string> {
  return `Knowledge item "${slug}" was not found${(await storeIsMissing(home)) ? ' (the store folder does not exist yet)' : ''}.`;
}

/** `KiService.listKnowledgeItemsReport` on the store in `home`. A folder that cannot be read as an item is skipped, not fatal. */
export async function listKnowledgeItemsReport(home: string, projectName?: string): Promise<KiListReport> {
  const items: KiListEntry[] = [];
  const skipped: string[] = [];
  for (const slug of await itemFolders(home)) {
    const metadata = isValidSlug(slug) ? await readMetadata(home, slug).catch(() => undefined) : undefined;
    if (metadata === undefined) {
      skipped.push(slug);
      continue;
    }
    const project = typeof metadata.projectName === 'string' ? metadata.projectName : undefined;
    if (projectName && project !== projectName) continue;
    items.push({ slug, summary: typeof metadata.summary === 'string' ? metadata.summary : undefined, projectName: project });
  }
  return { items, skipped };
}

/** `KiService.readKnowledgeItem` on the store in `home`. */
export async function readKnowledgeItem(home: string, slug: string): Promise<KnowledgeItem | null> {
  assertSlug(slug);
  const metadata = await readMetadata(home, slug);
  if (metadata === undefined) {
    const why = await whyNoItem(home, slug);
    if (why !== undefined) throw why;
    return null;
  }
  const artifactsDir = path.join(home, slug, 'artifacts');
  const artifacts: KiArtifact[] = [];
  try {
    for (const name of await regularFiles(artifactsDir)) {
      artifacts.push({ name, content: await fs.readFile(path.join(artifactsDir, name), 'utf8') });
    }
  } catch (error) {
    throw new KiError(`The artifacts of "${slug}" cannot be read (${plainFsReason(error)}).`);
  }
  return { slug, metadata: metadata as KiMetadata, artifacts };
}

/**
 * Names of the folders and links in the store root, sorted: what a person sees as items. Dot names (temp entries)
 * and plain files are left out. A link is never read as an item, but it is named, so a list can count it as passed
 * over and validate can report it.
 */
export async function itemFolders(home: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(home, { withFileTypes: true });
    return entries.filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith('.')).map((e) => e.name).sort();
  } catch (error) {
    const notAFolder = await storeNotAFolder(home);
    if (notAFolder !== undefined) throw notAFolder;
    if (hasCode(error, 'ENOENT')) return [];
    throw storeCannotBeRead(home, error);
  }
}

/**
 * Why there is no item of `slug` to read: the store is not a folder, or the item's folder has no metadata.json.
 * Undefined when the item is simply not there.
 */
export async function whyNoItem(home: string, slug: string): Promise<KiError | undefined> {
  if (await hasFolder(home, slug)) return new KiError(noMetadataMessage(slug));
  return storeNotAFolder(home);
}

/** The parsed metadata.json of an item; undefined when the item or the file is not there. */
export async function readMetadata(home: string, slug: string): Promise<Record<string, unknown> | undefined> {
  const dir = await lstatIfThere(path.join(home, slug), (error) => storeCannotBeRead(home, error));
  if (dir === undefined) return undefined;
  if (!dir.isDirectory()) throw new KiError(`"${slug}" is not a regular folder in the store, so it is not read or written.`);
  const file = path.join(home, slug, 'metadata.json');
  const st = await lstatIfThere(file, (error) => new KiError(`"${slug}" cannot be read (${plainFsReason(error)}).`));
  if (st === undefined) return undefined;
  if (!st.isFile()) throw new KiError(`metadata.json of "${slug}" is not a regular file.`);
  const text = await fs.readFile(file, 'utf8').catch((error: unknown) => {
    throw new KiError(`metadata.json of "${slug}" cannot be read (${plainFsReason(error)}).`);
  });
  let parsed: unknown;
  try {
    parsed = parseJson(text);
  } catch {
    throw new KiError(`metadata.json of "${slug}" is not valid JSON. Fix the file or remove the item first.`);
  }
  if (!isRecord(parsed)) throw new KiError(`metadata.json of "${slug}" does not hold a JSON object. Fix the file or remove the item first.`);
  return parsed;
}

/** True when the store holds an entry named `slug`, whatever it is. */
export async function hasFolder(home: string, slug: string): Promise<boolean> {
  return (await lstatIfThere(path.join(home, slug), (error) => storeCannotBeRead(home, error))) !== undefined;
}

/** Names of the regular files in a folder, sorted; none when the folder is missing or is a link. */
export async function regularFiles(dir: string): Promise<string[]> {
  const st = await fs.lstat(dir).catch(() => undefined);
  if (st === undefined || !st.isDirectory()) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => e.name).sort();
}
