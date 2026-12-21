// Reading: list and read items, and the reads that writes and checks share. Nothing here writes, and nothing here
// takes the item's lock: a reader sees the state before a write or after it, never half of one.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { hasCode, lstatIfThere } from './files.js';
import { isRecord, parseJson } from './metadata.js';
import { assertSlug, isValidSlug } from './paths.js';
import { plainFsReason } from './text.js';
import { KiError, type KiArtifact, type KiListEntry, type KiListReport, type KiMetadata, type KnowledgeItem } from './types.js';

export const noMetadataMessage = (slug: string): string =>
  `Knowledge item "${slug}" has no metadata.json, so it is not a complete item. Create it again with the same slug to add one, or delete its folder.`;

/**
 * The same list, and the folders it passed over: a name that is not a slug, or a metadata.json that is missing or
 * cannot be read or parsed. They are counted with or without `projectName`, as their project cannot be known.
 */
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

/**
 * The item with its artifacts, or null when there is none of that slug. A folder without metadata.json is an
 * error, not null: the person must learn that something is there. Links are never followed.
 */
export async function readKnowledgeItem(home: string, slug: string): Promise<KnowledgeItem | null> {
  assertSlug(slug);
  const metadata = await readMetadata(home, slug);
  if (metadata === undefined) {
    if (await hasFolder(home, slug)) throw new KiError(noMetadataMessage(slug));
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

/** Names of the real folders in the store root, sorted. Dot names (temp entries) and links are left out. */
export async function itemFolders(home: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(home, { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort();
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return [];
    throw new KiError(`The store folder cannot be read (${plainFsReason(error)}).`);
  }
}

/** The parsed metadata.json of an item; undefined when the item or the file is not there. */
export async function readMetadata(home: string, slug: string): Promise<Record<string, unknown> | undefined> {
  const dir = await lstatIfThere(path.join(home, slug), 'The store folder');
  if (dir === undefined) return undefined;
  if (!dir.isDirectory()) throw new KiError(`"${slug}" is not a regular folder in the store, so it is not read or written.`);
  const file = path.join(home, slug, 'metadata.json');
  const st = await lstatIfThere(file, `"${slug}"`);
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
  return (await lstatIfThere(path.join(home, slug), 'The store folder')) !== undefined;
}

/** Names of the regular files in a folder, sorted; none when the folder is missing or is a link. */
export async function regularFiles(dir: string): Promise<string[]> {
  const st = await fs.lstat(dir).catch(() => undefined);
  if (st === undefined || !st.isDirectory()) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries.filter((e) => e.isFile()).map((e) => e.name).sort();
}
