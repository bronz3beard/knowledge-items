import type { KiService } from './store.js';
import { type ApprovalStatus, type KnowledgeItem } from './types.js';
/** The values the decision line takes. An empty decision is `pending`. */
export declare const REVIEW_DECISIONS: readonly ["approve", "reject", "pending"];
export type ReviewDecision = (typeof REVIEW_DECISIONS)[number];
/** The most artifact text, in bytes, a review file shows. Artifacts past it are named as left out. */
export declare const REVIEW_TEXT_LIMIT: number;
/** What a review did. `status` is set only when the approval was changed. */
export interface ReviewOutcome {
    decision: ReviewDecision;
    /** False when the file was saved as it was written (or not saved): nothing is changed then. */
    fileChanged: boolean;
    status?: ApprovalStatus;
}
export interface ReviewOptions {
    service: KiService;
    slug: string;
    /** Who reviews, stored as `approval.by`. */
    by?: string;
    /** VISUAL and EDITOR are read from it, and the editor runs with it. */
    env: NodeJS.ProcessEnv;
    /** Both must be a terminal. `stdin` also gives the Enter when the editor cannot be waited for. */
    terminal: {
        stdin: NodeJS.ReadableStream & {
            isTTY?: boolean;
        };
        stdout: {
            isTTY?: boolean;
        };
    };
    /** Where messages for the person go: stderr. */
    messages: NodeJS.WritableStream;
}
/** Runs one review: write the file, open the editor, read the decision back, and remove the file whatever happens. */
export declare function reviewItem(o: ReviewOptions): Promise<ReviewOutcome>;
/** The review file: the decision block first, then the item, indented, for reading only. */
export declare function reviewText(item: KnowledgeItem): string;
/**
 * The decision and note lines of an edited review file. Only the decision block is read: the lines before the item
 * marker, so no line of the item can count. Keys and the value may be in any letter case, with spaces around them.
 * Refuses a file without the marker, without a single decision line, or with an unknown value.
 */
export declare function readDecision(text: string): {
    decision: ReviewDecision;
    note?: string;
};
