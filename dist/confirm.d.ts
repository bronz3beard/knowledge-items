/** What each command that needs a person does once it runs, for the refusal. */
declare const ASKS: {
    readonly approve: "it asks you to type the slug of the item";
    readonly review: "it opens the item in your editor";
};
/** Throws unless both streams are a terminal. The review command follows the same rule. */
export declare function assertTerminal(streams: {
    stdin: {
        isTTY?: boolean;
    };
    stdout: {
        isTTY?: boolean;
    };
}, command: keyof typeof ASKS): void;
/** Asks the person to type the slug, and says whether they did. Spaces around the answer do not count. */
export declare function confirmBySlug(o: {
    slug: string;
    status: string;
    input: NodeJS.ReadableStream;
    output: NodeJS.WritableStream;
}): Promise<boolean>;
export {};
