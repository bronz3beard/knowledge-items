// Shared by every test file. Importing it points HOME at a fresh temp folder and clears KI_HOME, so no test can
// touch a real store or a real home folder.
import { lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { KiListEntry } from '../src/index.js';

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
/** The child process review.test.ts stops with a signal while its editor is open. */
export const REVIEW_CHILD = path.resolve(import.meta.dirname, 'review-child.js');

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

/**
 * The environment for a spawned CLI or server: the fake home and the given store, nothing else of ours. NODE_OPTIONS
 * is passed on when set, so a run with `--pending-deprecation --throw-deprecation` checks the children too.
 */
export function childEnv(kiHome: string): Record<string, string> {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: FAKE_HOME, USERPROFILE: FAKE_HOME, KI_HOME: kiHome };
  if (process.env.NODE_OPTIONS !== undefined) env.NODE_OPTIONS = process.env.NODE_OPTIONS;
  return env;
}

/** Names left in the store root that are not items (temp files or folders a write forgot). */
export function leftovers(home: string): string[] {
  return readdirSync(home).filter((name) => name.startsWith('.'));
}

/** What `list --json` prints and the MCP list tool's first text holds. */
export interface ListPage {
  items: KiListEntry[];
  total: number;
  nextOffset: number | null;
}

/** The package.json fields the tests read. */
export interface PackageJson {
  version: string;
}

/** JSON text parsed as the shape the test expects. The test's assertions check that shape. */
export const parseJson = <T>(text: string): T => JSON.parse(text) as T;

/** A JSON file, such as a metadata.json, as an object. */
export const readJson = (file: string): Record<string, unknown> => parseJson<Record<string, unknown>>(readFileSync(file, 'utf8'));

/** An item's metadata.json as an object. */
export const metadataOf = (home: string, slug: string): Record<string, unknown> => readJson(path.join(home, slug, 'metadata.json'));

/** The texts of an MCP tool result. */
export const toolTexts = (result: unknown): string[] => ((result as { content?: Array<{ text?: string }> }).content ?? []).map((c) => c.text ?? '');
