/**
 * A slug is the item's folder name: lowercase letters, digits and hyphens, starting with a letter or digit, at most
 * 100 characters. No dot is allowed, so a temp entry, a lock or kept copies (all dot names) can never be an item.
 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;
/**
 * The approval labels, in this order. `draft`: nobody has checked it. `human-approved`: a person read it and it can
 * be relied on. `rejected`: a person read it and it is wrong or of no use. The package hides or blocks nothing by it.
 */
export const APPROVAL_STATUSES = ['draft', 'human-approved', 'rejected'];
/** The fields every metadata.json must have. The JSON Schema in spec/ lists the same; a test keeps them equal. */
export const REQUIRED_FIELDS = ['summary', 'createdAt', 'updatedAt'];
/** What a strict outside reader accepts: larger files, or more Markdown artifacts, make it refuse the item. */
export const READER_MAX_FILE_BYTES = 256 * 1024;
/** The most `.md` artifacts a strict outside reader accepts in one item. `validate` warns above it. */
export const READER_MAX_ARTIFACTS = 50;
/** Temp files and folders in the store root start with this. */
export const TEMP_PREFIX = '.tmp-';
/** Old copies that a failed update could not put back: `.kept.<slug>.<id>` in the store root. A dot is not in any slug. */
export const KEPT_PREFIX = '.kept.';
/** A leftover temp folder the copy has claimed for removal: `.sweep-<id>` in the store root. No other code makes one. */
export const SWEEP_PREFIX = '.sweep-';
/** The folder in an item that keeps its earlier versions: `<slug>/.history/<version>/`. Readers do not look in it. */
export const HISTORY_DIR = '.history';
/** How many earlier versions an item keeps. The oldest beyond this are deleted at the next update. */
export const KEEP_VERSIONS = 5;
/** A list returns at most this many items when no limit is given. */
export const DEFAULT_LIST_LIMIT = 50;
/** The largest limit a list accepts. */
export const MAX_LIST_LIMIT = 200;
/** `validate` says an item is due for review when it was not updated in this many days. */
export const DEFAULT_STALE_DAYS = 180;
/**
 * An error whose message is meant to be shown to the caller as it is: plain words, no stack, no absolute path
 * unless the person needs it to act. The command line prints it on stderr; the MCP server returns it as the tool's
 * error. Any other error is a bug or a file-system failure, and callers word those themselves.
 */
export class KiError extends Error {
    /** Set so that `String(error)` and a log name the type. */
    name = 'KiError';
    /**
     * The same message without the store's path, which holds the user's home folder name: it says "the store folder
     * (KI_HOME)" instead. The MCP server shows this one to the model. Undefined when the message holds no path.
     */
    withoutPath;
    /** `message` is for the command line and the library; `options.withoutPath`, when the message holds a path, for the MCP server. */
    constructor(message, options = {}) {
        super(message);
        this.withoutPath = options.withoutPath;
    }
}
/**
 * The `KI_HOME` setting itself cannot be used, for example it is not an absolute path. A caller for whom items are
 * optional can tell it from every other refusal and go on without items. A store folder that cannot be made or read
 * is a plain `KiError`: that happens with a folder given in code too.
 */
export class KiHomeError extends KiError {
    name = 'KiHomeError';
}
