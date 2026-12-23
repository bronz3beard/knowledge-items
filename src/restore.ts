// Restore: put a saved version of an item back, under the item's lock, as a draft. The item as it was is saved first,
// so a restore can itself be undone.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { contentHash } from './content.js';
import { assertRealFolder } from './files.js';
import { saveVersion } from './history.js';
import { locked } from './item-lock.js';
import { isRecord, parseJson, validateMetadata } from './metadata.js';
import { assertSlug } from './paths.js';
import * as read from './read.js';
import { quoted } from './text.js';
import { HISTORY_DIR, KiError, type KiArtifact, type KiMetadata, type KnowledgeItem, type StoreContext } from './types.js';
import * as write from './write.js';

/**
 * `KiService.restoreKnowledgeItem`: under the item's lock, saves the item as it is now, then makes it the saved
 * version: its metadata.json with a draft approval, a new updatedAt and contentHash, and exactly its artifacts.
 */
export async function restoreKnowledgeItem(ctx: StoreContext, { slug, version }: { slug: string; version: string }): Promise<KnowledgeItem> {
  assertSlug(slug);
  const notFound = async (): Promise<KiError> => (await read.whyNoItem(ctx.home, slug)) ?? new KiError(await read.notFoundMessage(ctx.home, slug));
  // Looked up before the lock too: without an item there may be no store folder to hold a lock.
  if ((await read.readMetadata(ctx.home, slug)) === undefined) throw await notFound();
  const work = async (): Promise<KnowledgeItem> => {
    if ((await read.readMetadata(ctx.home, slug)) === undefined) throw await notFound();
    const itemDir = path.join(ctx.home, slug);
    await assertRealFolder(ctx, { dir: itemDir, slug });
    if (typeof version !== 'string' || !(await read.versionNames(ctx.home, slug)).includes(version)) {
      throw new KiError(`"${slug}" has no saved version ${quoted(version)}. Run the history command to see its versions.`);
    }
    // Read whole before anything is saved: saving may delete the oldest version, which can be this one.
    const versionDir = path.join(itemDir, HISTORY_DIR, version);
    const cannot = (why: string): KiError => new KiError(`Version ${quoted(version)} of "${slug}" cannot be restored: ${why}.`);
    const savedFile = path.join(versionDir, 'metadata.json');
    // As readMetadata does: a link is not followed, so a restore cannot bring in a file from outside the item.
    if ((await fs.lstat(savedFile).catch(() => undefined))?.isFile() !== true) throw cannot('its metadata.json is not a regular file (a link is not followed)');
    let saved: unknown;
    try {
      saved = parseJson(await fs.readFile(savedFile, 'utf8'));
    } catch {
      throw cannot('its metadata.json cannot be read as JSON');
    }
    if (!isRecord(saved) || typeof saved.summary !== 'string') throw cannot('its metadata.json holds no summary');
    const files = await read.artifactFiles(ctx.home, path.join(slug, HISTORY_DIR, version));
    const now = ctx.now().toISOString();
    const metadata: KiMetadata = {
      ...(saved as KiMetadata),
      updatedAt: now,
      approval: { status: 'draft', timestamp: now },
      contentHash: contentHash(saved.summary, files),
    };
    const problems = validateMetadata(metadata).errors;
    if (problems.length > 0) throw cannot(problems.join('; '));
    const artifacts: KiArtifact[] = files.map((file) => ({ name: file.name, content: file.bytes.toString('utf8') }));
    const remove = (await read.regularFiles(path.join(itemDir, 'artifacts'))).filter((name) => !artifacts.some((a) => a.name === name));
    await saveVersion(ctx, slug);
    await write.replaceInPlace(ctx, { slug, itemDir, metadataText: JSON.stringify(metadata, null, 2), artifacts, remove });
    return { slug, metadata, artifacts };
  };
  return locked(ctx, { slug, work });
}
