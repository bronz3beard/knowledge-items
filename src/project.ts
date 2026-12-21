// The project an item belongs to is worked out from a folder, never asked for.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/**
 * The project name of a folder: the `name` in the nearest package.json that has one, going up from the folder (the
 * root of the disk is not looked at); else the name of the folder itself. Undefined only for the root of the disk.
 */
export async function deriveProjectName(startDir: string): Promise<string | undefined> {
  const start = path.resolve(startDir);
  const top = path.parse(start).root;
  for (let current = start; current !== top; current = path.dirname(current)) {
    try {
      const pkg = JSON.parse(await fs.readFile(path.join(current, 'package.json'), 'utf8')) as { name?: unknown } | null;
      if (typeof pkg?.name === 'string' && pkg.name !== '') return pkg.name;
    } catch {
      // No package.json here, or not one that can be read: go on up.
    }
  }
  return path.basename(start) || undefined;
}
