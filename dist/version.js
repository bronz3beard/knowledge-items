// The package version, read from package.json when the module loads. package.json is the one place the version is
// written, so a release that bumps it (release-please does) needs no rebuild of dist/.
import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
const NAME = 'knowledge-items';
/**
 * The version in this package's package.json: the nearest one above this file whose name is knowledge-items. From
 * dist/ (also in an npm-installed copy) that is the package root; from the tests' build folder, the same root.
 */
function readVersion() {
    for (let dir = import.meta.dirname;; dir = path.dirname(dir)) {
        const file = path.join(dir, 'package.json');
        if (existsSync(file)) {
            const pkg = JSON.parse(readFileSync(file, 'utf8'));
            if (pkg.name === NAME && typeof pkg.version === 'string')
                return pkg.version;
        }
        if (path.dirname(dir) === dir)
            throw new Error(`The package.json of ${NAME} was not found above ${import.meta.dirname}.`);
    }
}
/** The package version, from package.json. */
export const VERSION = readVersion();
