// Opens a file or a folder in the person's own editor, for the command line's open and review.
import { spawn } from 'node:child_process';
import { plainFsReason } from './text.js';
import { KiError } from './types.js';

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
export async function openInEditor({ target, env, consequence }: EditorOptions): Promise<{ waited: boolean }> {
  const editor = [env.VISUAL, env.EDITOR].find((value) => value !== undefined && value.trim() !== '');
  if (editor !== undefined) {
    // The path is passed as an argument, never pasted into the command line, except on Windows, where it is quoted.
    const child =
      process.platform === 'win32'
        ? spawn(`${editor} "${target}"`, { shell: true, stdio: 'inherit', env })
        : spawn('/bin/sh', ['-c', `${editor} "$@"`, 'editor', target], { stdio: 'inherit', env });
    await finished(child, consequence);
    return { waited: true };
  }
  const child =
    process.platform === 'win32'
      ? spawn('cmd', ['/c', 'start', '""', `"${target}"`], { stdio: 'ignore', env, windowsVerbatimArguments: true })
      : spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [target], { stdio: 'ignore', env });
  await finished(child, consequence);
  return { waited: false };
}

/** Resolves when the editor exits with code 0; refuses otherwise. */
function finished(child: ReturnType<typeof spawn>, consequence?: string): Promise<void> {
  const end = consequence === undefined ? '.' : `, ${consequence}.`;
  return new Promise((resolve, reject) => {
    child.once('error', (error) => reject(new KiError(`The editor could not be started (${plainFsReason(error)})${end} Set VISUAL or EDITOR.`)));
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new KiError(`The editor ${signal === null ? `exited with code ${code}` : `was stopped by ${signal}`}${end}`));
    });
  });
}
