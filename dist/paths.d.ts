/** The store folder: `KI_HOME` when set, else `.knowledge-items` in the home folder. Throws a `KiHomeError` for a bad `KI_HOME`. */
export declare function resolveKiHome(env?: Record<string, string | undefined>): string;
/** The store folder must be absolute: a relative one would depend on where the caller happens to run. */
export declare function assertAbsoluteHome(home: unknown): asserts home is string;
/** True when `slug` matches `SLUG_PATTERN`, so it can be joined to the store folder safely. */
export declare function isValidSlug(slug: unknown): slug is string;
/** Throws a `KiError` that says what a slug may hold, unless `slug` is valid. Every call checks its slug first. */
export declare function assertSlug(slug: unknown): asserts slug is string;
/**
 * Throws a `KiError` unless `name` is a plain file name: not empty, not `.` or `..`, no space at either end, none of
 * `BAD_NAME_CHARACTERS` (a slash among them, so no folder part), at most 255 bytes (the usual limit of a name on disk).
 */
export declare function assertArtifactName(name: unknown): asserts name is string;
/**
 * Two names with the same key are one file on a file system that ignores letter case or accent form. Upper case
 * first, then lower: that is a full fold, so "ß" meets "SS", "ﬁ" meets "fi" and "ς" meets "σ".
 */
export declare const nameKey: (name: string) => string;
