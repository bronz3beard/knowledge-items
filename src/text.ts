/**
 * The characters text output never shows raw: control characters (line breaks and tabs among them), format
 * characters (zero-width, bidi controls, BOM), line and paragraph separators, every code point a display leaves out
 * by default (variation selectors, Hangul fillers, the combining grapheme joiner and the like), the blank braille
 * pattern, and half of a surrogate pair. With the "u" flag a whole pair is one character and is not matched.
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}\u2800]/gu;

/**
 * Free text made safe for a line of text output. Each hidden character is shown escaped, so a value stays on its
 * line, cannot shift a column and cannot hide or reorder what is printed. Every text output goes through this.
 */
export function escapeText(value: unknown): string {
  return String(value).replace(HIDDEN, shownAs);
}

function shownAs(ch: string): string {
  if (ch === '\n') return '\\n';
  if (ch === '\r') return '\\r';
  if (ch === '\t') return '\\t';
  return `\\u{${ch.codePointAt(0)?.toString(16)}}`;
}

/** Text of several lines for text output: as escapeText, but its line breaks and tabs stay as they are. */
export function escapeBlock(value: string): string {
  return value.replace(HIDDEN, (ch) => (ch === '\n' || ch === '\t' ? ch : shownAs(ch)));
}

/** A name or value quoted for a message: cut to 120 characters, quoted, and escaped. */
export function quoted(value: unknown): string {
  return typeof value === 'string' ? escapeText(JSON.stringify(value.slice(0, 120))) : escapeText(String(value));
}

/** A file-system error in plain words, without the path. */
export function plainFsReason(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'EACCES' || code === 'EPERM') return 'permission denied';
  if (code === 'ENOENT') return 'not found';
  if (code === 'EISDIR') return 'it is a folder';
  if (code === 'ENOTDIR') return 'not a folder';
  if (code === 'EEXIST') return 'something is already there';
  if (code === 'ENOSPC') return 'the disk is full';
  return typeof code === 'string' ? `error ${code}` : 'unknown error';
}

/**
 * JSON for a text result. The same hidden characters, where JSON leaves them raw, are written as JSON escapes: a
 * parser gives back the same values, and a person or a model sees every character. The line breaks of the layout stay.
 */
export function safeJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(HIDDEN, (ch) =>
    ch === '\n' ? ch : Array.from({ length: ch.length }, (_, i) => `\\u${ch.charCodeAt(i).toString(16).padStart(4, '0')}`).join('')
  );
}
