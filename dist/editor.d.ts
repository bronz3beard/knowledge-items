export interface EditorOptions {
    /** The file or folder to open. */
    target: string;
    /** VISUAL and EDITOR are read from it, and the editor runs with it. */
    env: NodeJS.ProcessEnv;
    /** What a failure means for the caller, added to the message, such as "so nothing was changed". */
    consequence?: string;
}
/**
 * Opens `target` in VISUAL, else EDITOR, and waits until it closes. The value is a command line, as for git: it may
 * carry options, such as "code --wait". With neither set, the system's default app opens it; that cannot be waited
 * for, so `waited` is false.
 */
export declare function openInEditor({ target, env, consequence }: EditorOptions): Promise<{
    waited: boolean;
}>;
