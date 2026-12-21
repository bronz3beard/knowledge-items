/** A slug is the item's folder name. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;
export const APPROVAL_STATUSES = ['draft', 'human-approved', 'rejected'];
export const REQUIRED_FIELDS = ['summary', 'createdAt', 'updatedAt'];
/** What a strict outside reader accepts: larger files, or more Markdown artifacts, make it refuse the item. */
export const READER_MAX_FILE_BYTES = 256 * 1024;
export const READER_MAX_ARTIFACTS = 50;
/** Temp files and folders in the store root start with this. */
export const TEMP_PREFIX = '.tmp-';
/** Old copies that a failed update could not put back: `.kept.<slug>.<id>` in the store root. A dot is not in any slug. */
export const KEPT_PREFIX = '.kept.';
/** An error whose message is meant to be shown to the caller as it is. */
export class KiError extends Error {
    name = 'KiError';
}
