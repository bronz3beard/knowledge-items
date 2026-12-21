// The publish scan: looks in every file of a folder for things that must not be published.
//   - secret-like strings and absolute home paths (the patterns below);
//   - extra private words, which this repository does not hold: they come from the environment variable
//     KI_VERIFY_PRIVATE_WORDS (comma-separated) and from an untracked file .verify-private-words in the scanned
//     folder (one word per line), when present. A word is matched in any letter case, in file contents and in file
//     names. It is never printed.
// Used by verify.mjs. On its own: `node scripts/scan.mjs [folder]`, exit code 1 when something is found.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const WORDS_FILE = '.verify-private-words';
const NOT_SCANNED = new Set(['node_modules', '.git', '.test-build', '.verify-build', WORDS_FILE]);

/** Each pattern is written so that its own text here does not match it. */
const PATTERNS = [
  ['an absolute home path', /[/]Users[/]/],
  ['an absolute home path', /(?<![\w.-])[/]home[/][^/\s"'`<>]+/],
  ['an absolute home path', /(?<![\w.-])[/]root[/]/],
  ['an absolute home path', /[A-Za-z]:[\\]{1,2}Users[\\]/i],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['a secret-like string (cloud access key)', /\bAKIA[0-9A-Z]{16}\b/],
  ['a secret-like string (cloud API key)', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['a secret-like string (code host token)', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})/],
  ['a secret-like string (registry token)', /\bnpm_[A-Za-z0-9]{36}\b/],
  ['a secret-like string (chat token)', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['a secret-like string (API key)', /\bsk-[A-Za-z0-9_-]{20,}/],
  ['a secret-like string (a value assigned to a key, secret, token or password)', /(?:api[_-]?key|secret|token|passw(?:or)?d)["']?\s*[:=]\s*["'][^"'\s]{12,}["']/i],
];

/** Relative paths of every file under `dir`, sorted, leaving out the top-level names in `skip`. */
export function filesUnder(dir, skip = new Set()) {
  const out = [];
  const walk = (rel) => {
    for (const entry of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (rel === '' && skip.has(entry.name)) continue;
      const relPath = path.join(rel, entry.name);
      if (entry.isDirectory()) walk(relPath);
      else out.push(relPath);
    }
  };
  walk('');
  return out.sort();
}

/** The extra private words for a scan of `root`: from the environment and from the words file, lowercased, no repeats. */
export function loadPrivateWords(root, env = process.env) {
  const fromEnv = (env.KI_VERIFY_PRIVATE_WORDS ?? '').split(',');
  const file = path.join(root, WORDS_FILE);
  const fromFile = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  return [...new Set([...fromEnv, ...fromFile].map((word) => word.trim().toLowerCase()).filter((word) => word !== ''))];
}

/** Scans `root`. Each finding is "file:line: what"; the matched text is never included. */
export function scan(root, words) {
  const files = filesUnder(root, NOT_SCANNED);
  const findings = [];
  for (const file of files) {
    // A private word in a file name: the name is shown with the word masked.
    const hit = words.filter((word) => file.toLowerCase().includes(word));
    if (hit.length > 0) {
      const masked = hit.reduce((name, word) => name.replace(new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '***'), file);
      findings.push(`${masked}: a private word in the file name`);
    }
    readFileSync(path.join(root, file), 'utf8')
      .split('\n')
      .forEach((line, index) => {
        for (const [what, pattern] of PATTERNS) {
          if (pattern.test(line)) findings.push(`${file}:${index + 1}: ${what}`);
        }
        const lower = line.toLowerCase();
        if (words.some((word) => lower.includes(word))) findings.push(`${file}:${index + 1}: a private word`);
      });
  }
  return { count: files.length, findings };
}

/** Runs the scan and prints the result. True when nothing was found. */
export function runScan(root) {
  const words = loadPrivateWords(root);
  const checked = `${words.length} extra private word${words.length === 1 ? '' : 's'} checked`;
  const result = scan(root, words);
  if (result.findings.length > 0) {
    console.error(result.findings.join('\n'));
    console.error(`${result.findings.length} line(s) hold something that must not be published (${checked}).`);
    return false;
  }
  console.log(`ok: ${result.count} files, nothing found (${checked})`);
  return true;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(runScan(path.resolve(process.argv[2] ?? path.join(import.meta.dirname, '..'))) ? 0 : 1);
}
