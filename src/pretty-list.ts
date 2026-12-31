// The command line's list as a person sees it at a terminal: two lines for each item, a page at a time. A pipe, a
// file and --json never go through here, so a program that reads the list gets the same output as before.
import { spawnSync } from 'node:child_process';
import { styleText } from 'node:util';
import { hasCode } from './files.js';
import { escapeText } from './text.js';
import type { KiListEntry } from './types.js';

export interface PrettyListOptions {
  /** The terminal's width in columns: a summary is cut to stay on its line. */
  width: number;
  /** Where the text will be shown: colors are left out when it does not take them, or when NO_COLOR is set. */
  stream: NodeJS.WritableStream;
}

/** Each item as its slug (bold) and project (dim), its summary on the next line, and an empty line. */
export function prettyList(items: readonly KiListEntry[], { width, stream }: PrettyListOptions): string {
  return items
    .map((item) => {
      const slug = styleText('bold', escapeText(item.slug), { stream });
      const project = styleText('dim', escapeText(item.projectName ?? '-'), { stream });
      return `${slug}  ${project}\n  ${cut(escapeText(item.summary ?? '-'), width - 2)}\n\n`;
    })
    .join('');
}

/** At most `room` characters, the last one "…" when something was cut. Whole code points, so no emoji is halved. */
function cut(text: string, room: number): string {
  const characters = Array.from(text);
  return characters.length <= room ? text : `${characters.slice(0, Math.max(room - 1, 0)).join('')}…`;
}

/**
 * Shows the text through PAGER, else `less`, and says whether it did. False means nothing was shown, so the caller
 * prints it: there is no pager, or PAGER is set to nothing, which turns it off as for git.
 */
export function showInPager(text: string, env: NodeJS.ProcessEnv): boolean {
  if (env.PAGER === '' || process.platform === 'win32') return false;
  const [command, args] = env.PAGER === undefined ? ['less', []] : ['/bin/sh', ['-c', env.PAGER]];
  const { error, status } = spawnSync(command, args, {
    input: text,
    stdio: ['pipe', 'inherit', 'inherit'],
    // For less: show colors, exit at once when the text fits on the screen, and leave it there. The person's own
    // options come last.
    env: { ...env, LESS: `-RFX ${env.LESS ?? ''}` },
  });
  if (hasCode(error, 'ENOENT')) return false;
  // What a shell exits with when it cannot run the command it was given.
  return status !== 126 && status !== 127;
}
