import type { KiListEntry } from './types.js';
export interface PrettyListOptions {
    /** The terminal's width in columns: a summary is cut to stay on its line. */
    width: number;
    /** Where the text will be shown: colors are left out when it does not take them, or when NO_COLOR is set. */
    stream: NodeJS.WritableStream;
}
/** Each item as its slug (bold) and project (dim), its summary on the next line, and an empty line. */
export declare function prettyList(items: readonly KiListEntry[], { width, stream }: PrettyListOptions): string;
/**
 * Shows the text through PAGER, else `less`, and says whether it did. False means nothing was shown, so the caller
 * prints it: there is no pager, or PAGER is set to nothing, which turns it off as for git.
 */
export declare function showInPager(text: string, env: NodeJS.ProcessEnv): boolean;
