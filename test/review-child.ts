// The child process that review.test.ts starts and then stops with a signal while the editor is open: one review of
// the item "x" in the store in KI_HOME, with the editor in EDITOR, at streams that say they are a terminal.
import { PassThrough } from 'node:stream';
import { KiService } from '../src/index.js';
import { reviewItem } from '../src/review.js';

const stdin = Object.assign(new PassThrough(), { isTTY: true });
await reviewItem({ service: new KiService(), slug: 'x', env: process.env, terminal: { stdin, stdout: { isTTY: true } }, messages: process.stderr });
