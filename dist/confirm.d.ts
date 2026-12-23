/** Throws unless both streams are a terminal. */
export declare function assertTerminal(streams: {
    stdin: {
        isTTY?: boolean;
    };
    stdout: {
        isTTY?: boolean;
    };
}): void;
/** Asks the person to type the slug, and says whether they did. Spaces around the answer do not count. */
export declare function confirmBySlug(o: {
    slug: string;
    status: string;
    input: NodeJS.ReadableStream;
    output: NodeJS.WritableStream;
}): Promise<boolean>;
