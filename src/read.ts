// Reading: list and read items, and the reads that writes and checks share. Nothing here writes, and nothing here
// takes the item's lock, so a read can come in the middle of an update. An update places the artifacts one by one
// and metadata.json last: a reader may see some new artifacts with the old metadata. A read of one item checks its
// files against contentHash and tries again for a short while when they differ; then it returns the item marked
// integrity "mismatch". See "Limits" in ARCHITECTURE.md.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { SIMILAR_THRESHOLD, contentHash, itemWords, jaccard, words, type ArtifactBytes } from './content.js';
import { hasCode, lstatIfThere, storeCannotBeRead, storeIsMissing, storeNotAFolder } from './files.js';
import { checkListOptions, isRecord, parseJson } from './metadata.js';
import { assertSlug, isValidSlug } from './paths.js';
import { plainFsReason } from './text.js';
import {
  DEFAULT_LIST_LIMIT,
  HISTORY_DIR,
  KiError,
  type KiArtifact,
  type KiListEntry,
  type KiListOptions,
  type KiListReport,
  type KiMetadata,
  type KiVersion,
  type KnowledgeItem,
} from './types.js';

/** How long a read waits between its looks at an item whose files do not match contentHash: about 0.4 s in all. */
const MISMATCH_WAITS_MS = [25, 50, 100, 200];

/** The weight of a query word found in the slug, in a tag, and in the summary. */
const WEIGHTS = { slug: 3, tags: 2, summary: 1 } as const;

/** What read and approve say for an item folder with no metadata.json, with the two ways to fix it. */
export const noMetadataMessage = (slug: string): string =>
  `Knowledge item "${slug}" has no metadata.json, so it is not a complete item. Create it again with the same slug to add one, or delete its folder.`;

/** What read, approve and validate say when there is no item of `slug`. With no store folder, they say that too. */
export async function notFoundMessage(home: string, slug: string): Promise<string> {
  return `Knowledge item "${slug}" was not found${(await storeIsMissing(home)) ? ' (the store folder does not exist yet)' : ''}.`;
}

/** An item whose metadata.json could be read: what lists, the supersedes lookup and the similar-items check go through. */
export interface StoredItem {
  slug: string;
  metadata: Record<string, unknown>;
}

/** Every readable item of the store, sorted by slug, and the folders passed over. A folder that cannot be read as an item is skipped, not fatal. */
export async function readAll(home: string): Promise<{ items: StoredItem[]; skipped: string[] }> {
  const items: StoredItem[] = [];
  const skipped: string[] = [];
  for (const slug of await itemFolders(home)) {
    const metadata = isValidSlug(slug) ? await readMetadata(home, slug).catch(() => undefined) : undefined;
    if (metadata === undefined) skipped.push(slug);
    else items.push({ slug, metadata });
  }
  return { items, skipped };
}

const stringList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/** For each slug that some item supersedes: the slugs of those items, sorted. An item naming itself is not counted. */
export function supersededBy(items: readonly StoredItem[]): Map<string, string[]> {
  const by = new Map<string, string[]>();
  for (const item of items) {
    for (const old of stringList(item.metadata.supersedes)) {
      if (old !== item.slug) by.set(old, [...(by.get(old) ?? []), item.slug]);
    }
  }
  return by;
}

/** The supersedes links between items that are in the store: for each item, the other items it names. */
export function supersedesGraph(items: readonly StoredItem[]): Map<string, string[]> {
  const slugs = new Set(items.map((item) => item.slug));
  return new Map(items.map((item) => [item.slug, [...new Set(stringList(item.metadata.supersedes))].filter((s) => s !== item.slug && slugs.has(s))]));
}

/** Every item that `from` supersedes, directly or through others. */
function reachable(graph: ReadonlyMap<string, readonly string[]>, from: string): Set<string> {
  const seen = new Set<string>();
  const todo = [...(graph.get(from) ?? [])];
  for (let next = todo.pop(); next !== undefined; next = todo.pop()) {
    if (seen.has(next)) continue;
    seen.add(next);
    todo.push(...(graph.get(next) ?? []));
  }
  return seen;
}

/** The items in a supersedes cycle with `slug`, itself included, sorted; empty when it is in none. */
export function supersedesCycle(graph: ReadonlyMap<string, readonly string[]>, slug: string): string[] {
  const ahead = reachable(graph, slug);
  if (!ahead.has(slug)) return [];
  return [...ahead].filter((other) => reachable(graph, other).has(slug)).sort();
}

const isHumanApproved = (metadata: Record<string, unknown>): boolean => isRecord(metadata.approval) && metadata.approval.status === 'human-approved';

/**
 * The items whose words (slug and summary) overlap with `of`'s by at least `SIMILAR_THRESHOLD`, most alike first,
 * then by slug. `of` itself is left out.
 */
export function similarItems(items: readonly StoredItem[], of: { slug: string; summary: unknown }): Array<{ slug: string; score: number }> {
  const mine = itemWords(of.slug, of.summary);
  return items
    .filter((item) => item.slug !== of.slug)
    .map((item) => ({ slug: item.slug, score: jaccard(mine, itemWords(item.slug, item.metadata.summary)) }))
    .filter((match) => match.score >= SIMILAR_THRESHOLD)
    .sort((a, b) => b.score - a.score || (a.slug < b.slug ? -1 : 1));
}

/** How well an item matches the query words: per word, the weight of each field that holds it. 0: no match. */
function score(item: StoredItem, terms: readonly string[]): number {
  const summary = typeof item.metadata.summary === 'string' ? item.metadata.summary.toLowerCase() : '';
  const tags = stringList(item.metadata.tags).map((tag) => tag.toLowerCase());
  let total = 0;
  for (const term of terms) {
    if (item.slug.includes(term)) total += WEIGHTS.slug;
    if (tags.some((tag) => tag.includes(term))) total += WEIGHTS.tags;
    if (summary.includes(term)) total += WEIGHTS.summary;
  }
  return total;
}

const updatedTime = (item: StoredItem): number => {
  const time = typeof item.metadata.updatedAt === 'string' ? Date.parse(item.metadata.updatedAt) : Number.NaN;
  return Number.isNaN(time) ? -Infinity : time;
};

/** `KiService.listKnowledgeItemsReport` on the store in `home`: filter, rank, then cut out one page. */
export async function listKnowledgeItemsReport(home: string, options: KiListOptions = {}): Promise<KiListReport> {
  checkListOptions(options);
  const { projectName, tags = [], query = '', limit = DEFAULT_LIST_LIMIT, offset = 0, includeSuperseded = false } = options;
  const { items, skipped } = await readAll(home);
  const superseders = supersededBy(items);
  const terms = [...new Set(words(query))];
  let matches = items.filter((item) => {
    if (projectName && item.metadata.projectName !== projectName) return false;
    const itemTags = stringList(item.metadata.tags);
    return tags.every((tag) => itemTags.includes(tag));
  });
  if (terms.length > 0) {
    const scores = new Map(matches.map((item) => [item.slug, score(item, terms)]));
    const rank = (item: StoredItem): number => scores.get(item.slug) ?? 0;
    matches = matches.filter((item) => rank(item) > 0).sort((a, b) => rank(b) - rank(a) || updatedTime(b) - updatedTime(a) || (a.slug < b.slug ? -1 : 1));
  }
  if (!includeSuperseded) {
    const hidden = await hiddenBySupersedes(home, { items, inList: matches, superseders });
    matches = matches.filter((item) => !hidden.has(item.slug));
  }
  // Each item on the page is checked against its hashes, with the waits of a read, all at once.
  const page = await Promise.all(
    matches.slice(offset, offset + limit).map(async (item): Promise<KiListEntry> => {
      const { metadata } = item;
      const entry: KiListEntry = {
        slug: item.slug,
        summary: typeof metadata.summary === 'string' ? metadata.summary : undefined,
        projectName: typeof metadata.projectName === 'string' ? metadata.projectName : undefined,
      };
      const check = (await settledContent(home, item.slug).catch(() => undefined))?.check;
      if (check?.approvalStale === true) entry.approvalStale = true;
      if (check?.mismatch === true) entry.integrity = 'mismatch';
      const by = superseders.get(item.slug);
      if (by !== undefined) entry.supersededBy = by;
      return entry;
    })
  );
  return { items: page, skipped, total: matches.length, nextOffset: offset + limit < matches.length ? offset + limit : null };
}

/**
 * The items of a list that a superseder hides. A superseder hides an item only when it is in the same list, is not
 * in a supersedes cycle, and, when the item is human-approved, is itself human-approved and unchanged since (its
 * content matches contentHash and approvedHash). Otherwise both are listed, so supersedes never hides an approved
 * item behind a draft, nor an item behind one the list does not show.
 */
async function hiddenBySupersedes(
  home: string,
  o: { items: readonly StoredItem[]; inList: readonly StoredItem[]; superseders: ReadonlyMap<string, string[]> }
): Promise<Set<string>> {
  const inList = new Map(o.inList.map((item) => [item.slug, item]));
  const graph = supersedesGraph(o.items);
  const approvedAndUnchanged = async (item: StoredItem): Promise<boolean> => {
    if (!isHumanApproved(item.metadata)) return false;
    const check = await checkContent(home, item.metadata, item.slug).catch(() => undefined);
    return check !== undefined && !check.mismatch && !check.approvalStale;
  };
  const hidden = new Set<string>();
  for (const target of o.inList) {
    for (const slug of o.superseders.get(target.slug) ?? []) {
      const superseder = inList.get(slug);
      if (superseder === undefined || supersedesCycle(graph, slug).length > 0) continue;
      if (isHumanApproved(target.metadata) && !(await approvedAndUnchanged(superseder))) continue;
      hidden.add(target.slug);
      break;
    }
  }
  return hidden;
}

/** The approval record's approvedHash, when the item is human-approved and has one. */
function approvedHashOf(metadata: Record<string, unknown>): string | undefined {
  const approval = metadata.approval;
  if (!isRecord(approval) || approval.status !== 'human-approved' || typeof approval.approvedHash !== 'string') return undefined;
  return approval.approvedHash;
}

/** The content as it is on disk, checked against metadata.json. */
interface ContentCheck {
  files: ArtifactBytes[];
  /** The summary or artifacts do not match contentHash. */
  mismatch: boolean;
  /** Human-approved, but not for this content: a mismatch, or content that differs from approvedHash. */
  approvalStale: boolean;
}

/** Reads an item's artifacts and checks them, with the summary, against contentHash and the approval. */
async function checkContent(home: string, metadata: Record<string, unknown>, slug: string): Promise<ContentCheck> {
  const files = await artifactFiles(home, slug);
  const actual = typeof metadata.summary === 'string' ? contentHash(metadata.summary, files) : undefined;
  const mismatch = typeof metadata.contentHash === 'string' && actual !== undefined && actual !== metadata.contentHash;
  const approved = approvedHashOf(metadata);
  const humanApproved = isRecord(metadata.approval) && metadata.approval.status === 'human-approved';
  const approvalStale = (humanApproved && mismatch) || (approved !== undefined && actual !== undefined && actual !== approved);
  return { files, mismatch, approvalStale };
}

/** The regular files in an item's `artifacts/` as bytes, sorted by name. */
export async function artifactFiles(home: string, slug: string): Promise<ArtifactBytes[]> {
  const dir = path.join(home, slug, 'artifacts');
  const files: ArtifactBytes[] = [];
  for (const name of await regularFiles(dir)) files.push({ name, bytes: await fs.readFile(path.join(dir, name)) });
  return files;
}

/**
 * What to do about an item whose files do not match contentHash: restore the newest saved version, or save the item
 * again when the change was meant. Sentences without the last full stop, for validate.
 */
export function restoreAdvice(slug: string, newest: string | undefined): string {
  if (newest === undefined) return 'There is no saved version to restore. If the files were changed on purpose, save the item again to record them';
  return `If no update is going on, restore the newest saved version with "knowledge-items restore ${slug} ${newest}", or, if the files were changed on purpose, save the item again to record them`;
}

/**
 * `KiService.readKnowledgeItem` on the store in `home`. When the files do not match contentHash, a writer may be in
 * the middle of an update: the read looks again a few times, about 0.4 s in all. If they still do not match, it
 * returns the item as it is on disk, marked `integrity: 'mismatch'` and never approved, rather than refusing it:
 * another writer may have changed it without updating contentHash.
 */
export async function readKnowledgeItem(home: string, slug: string): Promise<KnowledgeItem | null> {
  assertSlug(slug);
  const settled = await settledContent(home, slug);
  if (settled === undefined) {
    const why = await whyNoItem(home, slug);
    if (why !== undefined) throw why;
    return null;
  }
  const { metadata, check } = settled;
  const artifacts: KiArtifact[] = check.files.map((file) => ({ name: file.name, content: file.bytes.toString('utf8') }));
  const item: KnowledgeItem = { slug, metadata: metadata as KiMetadata, artifacts };
  if (check.approvalStale) item.approvalStale = true;
  if (check.mismatch) item.integrity = 'mismatch';
  const by = supersededBy((await readAll(home)).items).get(slug);
  if (by !== undefined) item.supersededBy = by;
  return item;
}

/**
 * An item's metadata.json and its content check, looked at again after 25, 50, 100 and 200 ms while the content does
 * not match contentHash: a writer may be in the middle of an update. Undefined when the item has no metadata.json.
 */
async function settledContent(home: string, slug: string): Promise<{ metadata: Record<string, unknown>; check: ContentCheck } | undefined> {
  for (let attempt = 0; ; attempt++) {
    const metadata = await readMetadata(home, slug);
    if (metadata === undefined) return undefined;
    let check: ContentCheck;
    try {
      check = await checkContent(home, metadata, slug);
    } catch (error) {
      throw new KiError(`The artifacts of "${slug}" cannot be read (${plainFsReason(error)}).`);
    }
    const wait = MISMATCH_WAITS_MS[attempt];
    if (!check.mismatch || wait === undefined) return { metadata, check };
    await sleep(wait);
  }
}

/** The saved versions of an item, newest first: the folders in `<slug>/.history/`. None when there is no such folder. */
export async function versionNames(home: string, slug: string): Promise<string[]> {
  const dir = path.join(home, slug, HISTORY_DIR);
  const st = await fs.lstat(dir).catch(() => undefined);
  if (st === undefined || !st.isDirectory()) return [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}

/** `KiService.listHistory`: each saved version, newest first, with its updatedAt and summary when they can be read. */
export async function listVersions(home: string, slug: string): Promise<KiVersion[]> {
  const versions: KiVersion[] = [];
  for (const version of await versionNames(home, slug)) {
    const metadata = await fs
      .readFile(path.join(home, slug, HISTORY_DIR, version, 'metadata.json'), 'utf8')
      .then(parseJson)
      .catch(() => undefined);
    const entry: KiVersion = { version };
    if (isRecord(metadata) && typeof metadata.updatedAt === 'string') entry.updatedAt = metadata.updatedAt;
    if (isRecord(metadata) && typeof metadata.summary === 'string') entry.summary = metadata.summary;
    versions.push(entry);
  }
  return versions;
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
