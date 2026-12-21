/** The store folder: `KI_HOME` when set, else `.knowledge-items` in the home folder. */
export declare function resolveKiHome(env?: Record<string, string | undefined>): string;
/** The store folder must be absolute: a relative one would depend on where the caller happens to run. */
export declare function assertAbsoluteHome(home: unknown): asserts home is string;
export declare function isValidSlug(slug: unknown): slug is string;
export declare function assertSlug(slug: unknown): asserts slug is string;
export declare function assertArtifactName(name: unknown): asserts name is string;
/**
 * Two names with the same key are one file on a file system that ignores letter case or accent form. Upper case
 * first, then lower: that is a full fold, so "ß" meets "SS", "ﬁ" meets "fi" and "ς" meets "σ".
 */
export declare const nameKey: (name: string) => string;
