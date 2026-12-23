// History: the earlier versions of an item, in `<slug>/.history/<version>/`, each a copy of metadata.json and the
// artifacts as they were. An update saves one before it replaces anything; the last KEEP_VERSIONS are kept.
// restore.ts puts one back. Readers never look in `.history`; read.ts lists the versions.
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as read from './read.js';
import { HISTORY_DIR, KEEP_VERSIONS, KiError, TEMP_PREFIX } from './types.js';
/** A version's folder name: the time it was saved, with no character a file system refuses. */
const versionName = (time) => time.toISOString().replace(/[:.]/g, '-');
/**
 * Copies the item as it is now into a new version folder, then deletes the oldest beyond KEEP_VERSIONS. The copy is
 * made in a temp folder (a dot name, which no listing of versions shows) and renamed into place. The caller holds
 * the item's lock.
 */
export async function saveVersion(ctx, slug) {
    const itemDir = path.join(ctx.home, slug);
    const historyDir = path.join(itemDir, HISTORY_DIR);
    const st = await fs.lstat(historyDir).catch(() => undefined);
    if (st !== undefined && !st.isDirectory())
        throw new KiError(`"${slug}" cannot be written: ${slug}/${HISTORY_DIR} is not a regular folder.`);
    await fs.mkdir(historyDir, { recursive: true });
    const temp = path.join(historyDir, `${TEMP_PREFIX}${randomUUID()}`);
    try {
        await fs.mkdir(path.join(temp, 'artifacts'), { recursive: true });
        await fs.copyFile(path.join(itemDir, 'metadata.json'), path.join(temp, 'metadata.json'));
        for (const name of await read.regularFiles(path.join(itemDir, 'artifacts'))) {
            await fs.copyFile(path.join(itemDir, 'artifacts', name), path.join(temp, 'artifacts', name));
        }
        // Two saves in the same millisecond (or with a clock that stands still) get -2, -3 and so on.
        const base = versionName(ctx.now());
        let name = base;
        for (let n = 2; (await fs.lstat(path.join(historyDir, name)).catch(() => undefined)) !== undefined; n++)
            name = `${base}-${n}`;
        await fs.rename(temp, path.join(historyDir, name));
    }
    finally {
        await fs.rm(temp, { recursive: true, force: true });
    }
    for (const old of (await read.versionNames(ctx.home, slug)).slice(KEEP_VERSIONS)) {
        await fs.rm(path.join(historyDir, old), { recursive: true, force: true });
    }
}
