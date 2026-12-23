// Names and paths: where the store folder is, and which slugs and artifact names may be joined to it. Every name is
// checked here before it becomes part of a path, so no call can reach outside the store.
import * as os from 'node:os';
import * as path from 'node:path';
import { escapeText, quoted } from './text.js';
import { KiError, KiHomeError, SLUG_PATTERN } from './types.js';

/** The store folder: `KI_HOME` when set, else `.knowledge-items` in the home folder. Throws a `KiHomeError` for a bad `KI_HOME`. */
export function resolveKiHome(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = env.KI_HOME;
  if (fromEnv === undefined || fromEnv === '') return path.join(os.homedir(), '.knowledge-items');
  // The MCP text leaves the value out: a typo in it can hold the user's home folder name.
  if (!path.isAbsolute(fromEnv)) {
    throw new KiHomeError(`KI_HOME must be an absolute path, but it is ${escapeText(JSON.stringify(fromEnv))}.`, { withoutPath: 'KI_HOME must be an absolute path.' });
  }
  return path.normalize(fromEnv);
}

/** The store folder must be absolute: a relative one would depend on where the caller happens to run. */
export function assertAbsoluteHome(home: unknown): asserts home is string {
  if (typeof home === 'string' && path.isAbsolute(home)) return;
  throw new KiError(`The store folder must be an absolute path, but it is ${escapeText(JSON.stringify(home) ?? String(home))}.`);
}

/** True when `slug` matches `SLUG_PATTERN`, so it can be joined to the store folder safely. */
export function isValidSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && SLUG_PATTERN.test(slug);
}

/** Throws a `KiError` that says what a slug may hold, unless `slug` is valid. Every call checks its slug first. */
export function assertSlug(slug: unknown): asserts slug is string {
  if (isValidSlug(slug)) return;
  throw new KiError(`Not a valid slug: ${quoted(slug)}. Use lowercase letters, digits and hyphens, starting with a letter or digit, at most 100 characters.`);
}

/**
 * Characters a file name must not hold: path separators, control and format characters, line separators, every
 * space but the plain one, blank-looking fillers, variation selectors, every other code point a display leaves out
 * by default, and half of a surrogate pair.
 */
const BAD_NAME_CHARACTERS = /[/\\\p{Cc}\p{Cs}\p{Cf}\p{Zl}\p{Zp}\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000\u115F\u1160\u2800\u3164\uFFA0\p{Variation_Selector}\p{Default_Ignorable_Code_Point}]/u;

/**
 * Throws a `KiError` unless `name` is a plain file name: not empty, not `.` or `..`, no space at either end, none of
 * `BAD_NAME_CHARACTERS` (a slash among them, so no folder part), at most 255 bytes (the usual limit of a name on disk).
 */
export function assertArtifactName(name: unknown): asserts name is string {
  const ok =
    typeof name === 'string' &&
    name !== '' &&
    name !== '.' &&
    name !== '..' &&
    name === name.trim() &&
    !BAD_NAME_CHARACTERS.test(name) &&
    Buffer.byteLength(name) <= 255;
  if (ok) return;
  throw new KiError(`Not a valid artifact name: ${quoted(name)}. Use a plain file name such as notes.md, with no folder part.`);
}

/**
 * Two names with the same key are one file on a file system that ignores letter case or accent form. Upper case
 * first, then lower: that is a full fold, so "ß" meets "SS", "ﬁ" meets "fi" and "ς" meets "σ".
 */
export const nameKey = (name: string): string => name.normalize('NFC').toUpperCase().toLowerCase();
