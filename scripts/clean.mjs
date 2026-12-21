// Removes the folders named on the command line (build output only), so a build never keeps stale files.
import { rmSync } from 'node:fs';

for (const dir of process.argv.slice(2)) {
  rmSync(dir, { recursive: true, force: true });
}
