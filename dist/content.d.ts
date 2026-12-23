/** The form of `contentHash` and `approval.approvedHash`. */
export declare const HASH_PATTERN: RegExp;
/** Two items whose words overlap by at least this much (Jaccard: shared words / all their words) are similar. */
export declare const SIMILAR_THRESHOLD = 0.5;
/** An artifact as bytes, for the hash. */
export interface ArtifactBytes {
    name: string;
    bytes: Buffer;
}
/**
 * The content hash of an item, in the byte format of "Content hash" in spec/format-v1.md: the line `ki-content-v1`,
 * then a record for the summary and, for each artifact sorted by the UTF-8 bytes of its name, a record for the name
 * and one for the content. A record is `<label> <byte length>\n<bytes>\n`.
 */
export declare function contentHash(summary: string, artifacts: readonly ArtifactBytes[]): string;
/** The words of a text: runs of letters and digits, in lower case. A slug's hyphens part its words. */
export declare function words(text: string): string[];
/** Shared words over all words of the two sets: 0 when both are empty. */
export declare function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number;
/** The words the near-duplicate check compares: the slug's and the summary's. The format has no title: the slug is it. */
export declare const itemWords: (slug: string, summary: unknown) => Set<string>;
