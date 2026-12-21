// Shared by every test file. Importing it points HOME at a fresh temp folder and clears KI_HOME, so no test can
// touch a real store or a real home folder.
import fs, { type Stats, lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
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

const changed = new Map<string, (st: Stats) => void>();
const realLstat = fs.promises.lstat;
const keyOf = (st: Stats): string => `${st.ino}-${st.birthtimeMs}`;

/**
 * From now on the package sees the times of this one entry as `change` leaves them: as if the file system's clock
 * had stood somewhere else when the entry was made. The entry is known by its inode and birth time, so a later entry
 * at the same name is not changed.
 */
export function changeTimesOnDisk(target: string, change: (st: Stats) => void): void {
  patchLstat();
  changed.set(keyOf(lstatSync(target)), change);
}

let changeAll: ((st: Stats) => void) | undefined;
/** The same for every entry, as for a file system with another clock or other birth times. Undefined ends it. */
export function changeAllTimesOnDisk(change: ((st: Stats) => void) | undefined): void {
  patchLstat();
  changeAll = change;
}

function patchLstat(): void {
  if (fs.promises.lstat !== realLstat) return;
  fs.promises.lstat = (async (...args: Parameters<typeof realLstat>) => {
    const st = (await realLstat(...args)) as Stats;
    changed.get(keyOf(st))?.(st);
    changeAll?.(st);
    return st;
  }) as typeof realLstat;
  syncBuiltinESMExports();
}
