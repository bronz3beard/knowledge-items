/**
 * Free text made safe for a line of text output. Each hidden character is shown escaped, so a value stays on its
 * line, cannot shift a column and cannot hide or reorder what is printed. Every text output goes through this.
 */
export declare function escapeText(value: unknown): string;
/** Text of several lines for text output: as escapeText, but its line breaks and tabs stay as they are. */
export declare function escapeBlock(value: string): string;
/** A name or value quoted for a message: cut to 120 characters, quoted, and escaped. */
export declare function quoted(value: unknown): string;
/** A file-system error in plain words, without the path. */
export declare function plainFsReason(error: unknown): string;
/**
 * JSON for a text result. The same hidden characters, where JSON leaves them raw, are written as JSON escapes: a
 * parser gives back the same values, and a person or a model sees every character. The line breaks of the layout stay.
 */
export declare function safeJson(value: unknown): string;
