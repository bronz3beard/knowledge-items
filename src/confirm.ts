// The command line's approve is for a person: it runs only at a terminal, and only after the person types the slug.
// A program that runs the command has no terminal on stdin and stdout, so it is refused; no option turns this off.
// This keeps an agent that can run commands from approving by itself. It does not stop anything that can write the
// store folder: see "Approval is a label, not a lock" in README.md.
import { createInterface } from 'node:readline/promises';
import { KiError } from './types.js';

/** What each command that needs a person does once it runs, for the refusal. */
const ASKS = {
  approve: 'it asks you to type the slug of the item',
  review: 'it opens the item in your editor',
} as const;

/** Throws unless both streams are a terminal. The review command follows the same rule. */
export function assertTerminal(streams: { stdin: { isTTY?: boolean }; stdout: { isTTY?: boolean } }, command: keyof typeof ASKS): void {
  if (streams.stdin.isTTY === true && streams.stdout.isTTY === true) return;
  throw new KiError(
    `${command} needs a person at a terminal: stdin and stdout must both be a terminal. Run it yourself in a terminal; ${ASKS[command]}. No option turns this off.`
  );
}

/** Asks the person to type the slug, and says whether they did. Spaces around the answer do not count. */
export async function confirmBySlug(o: { slug: string; status: string; input: NodeJS.ReadableStream; output: NodeJS.WritableStream }): Promise<boolean> {
  o.output.write(`Type the slug "${o.slug}" to set its approval to ${o.status}: `);
  const lines = createInterface({ input: o.input, terminal: false });
  try {
    for await (const line of lines) return line.trim() === o.slug;
    return false;
  } finally {
    lines.close();
  }
}
