// Shared by every test file. Importing it points HOME at a fresh temp folder and clears KI_HOME, so no test can
// touch a real store or a real home folder.
import { lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FAKE_HOME = mkdtempSync(path.join(realpathSync(os.tmpdir()), 'ki-test-home-'));
process.env.HOME = FAKE_HOME;
process.env.USERPROFILE = FAKE_HOME;
delete process.env.KI_HOME;
process.on('exit', () => rmSync(FAKE_HOME, { recursive: true, force: true }));

/** The package folder: this file runs from `.test-build/test/`. */
export const PACKAGE_ROOT = path.resolve(import.meta.dirname, '..', '..');
export const FIXTURE_STORE = path.join(PACKAGE_ROOT, 'test', 'fixtures', 'store');
export const BUILT_CLI = path.resolve(import.meta.dirname, '..', 'src', 'cli.js');
export const BUILT_MCP_SERVER = path.resolve(import.meta.dirname, '..', 'src', 'mcp-server.js');

const made = new Set<string>();

export const FIXED_NOW = (): Date => new Date('2026-01-02T03:04:05.000Z');

/** A new empty folder inside the fake home. */
export function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(FAKE_HOME, `${prefix}-`));
  made.add(path.basename(dir));
  return dir;
}

/** What a test file left in the fake home besides the folders `tempDir` made: it must be nothing. */
export function strayHomeEntries(): string[] {
  return readdirSync(FAKE_HOME).filter((name) => !made.has(name));
}

/** Every entry under `dir`: relative path to "dir", "link -> target" or the file's text. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string): void => {
    for (const name of readdirSync(path.join(dir, rel)).sort()) {
      const relPath = path.join(rel, name);
      const st = lstatSync(path.join(dir, relPath));
      if (st.isSymbolicLink()) {
        out[relPath] = `link -> ${readlinkSync(path.join(dir, relPath))}`;
      } else if (st.isDirectory()) {
        out[relPath] = 'dir';
        walk(relPath);
      } else {
        out[relPath] = `${st.mtimeMs}:${readFileSync(path.join(dir, relPath), 'utf8')}`;
      }
    }
  };
  walk('');
  return out;
}

/** The environment for a spawned CLI or server: the fake home and the given store, nothing else of ours. */
export function childEnv(kiHome: string): Record<string, string> {
  return { PATH: process.env.PATH ?? '', HOME: FAKE_HOME, USERPROFILE: FAKE_HOME, KI_HOME: kiHome };
}

/** Names left in the store root that are not items (temp files or folders a write forgot). */
export function leftovers(home: string): string[] {
  return readdirSync(home).filter((name) => name.startsWith('.'));
}
