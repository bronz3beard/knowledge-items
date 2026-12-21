// The project an item belongs to is worked out from a folder, never asked for.
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
/**
 * The project name of a folder: the `name` in the nearest package.json that has one, going up from the folder (the
 * root of the disk and the home folder are not looked at); else the name of the folder itself. Undefined for the root
 * of the disk and for the home folder: neither is a project, and the home folder's name is often the user's name.
 */
export async function deriveProjectName(startDir) {
    const start = path.resolve(startDir);
    const home = path.resolve(os.homedir());
    if (start === home)
        return undefined;
    const top = path.parse(start).root;
    for (let current = start; current !== top && current !== home; current = path.dirname(current)) {
        try {
            const pkg = JSON.parse(await fs.readFile(path.join(current, 'package.json'), 'utf8'));
            if (typeof pkg?.name === 'string' && pkg.name !== '')
                return pkg.name;
        }
        catch {
            // No package.json here, or not one that can be read: go on up.
        }
    }
    return path.basename(start) || undefined;
}
