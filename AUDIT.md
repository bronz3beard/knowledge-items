# Audit guide

Read this to check the package before it goes public. It takes about fifteen
minutes.

## Before you start: give the scan your private words

The scan looks for secret-like strings and absolute home paths on its own. It
holds no names. Words that are private to you (your user name, your account
names, the names of private projects) are yours to give it, and the
pre-public check is not complete without them. Do one of these first:

```bash
export KI_VERIFY_PRIVATE_WORDS="first-word,second-word"
```

or write them, one per line, into a file named `.verify-private-words` in this
folder. That file is in `.gitignore`: check with `git status` that it is not
staged. A word is matched in any letter case, anywhere in a line, and is never
printed. The last line of the scan says how many extra words it checked; `0`
means you gave none.

## The one command

The package needs Node 26 or later (`.nvmrc` holds `26`). The tests run on
Node's built-in test runner, `node --test`. There is no vitest and no jest: a
tool that looks for either finds nothing to run.

```bash
npm ci
npm run verify
```

It does five things and stops at the first that fails:

1. compiles `src/` into a scratch folder;
2. compares that output with `dist/`, file by file;
3. lints `src/`, `test/` and `scripts/` with ESLint and typescript-eslint
   (recommended and type-checked rules, `eslint.config.mjs`); any warning
   fails it;
4. runs the tests with Node's built-in coverage of `src/`, and fails below
   95% of lines, 90% of branches or 88% of functions;
5. scans every file for secret-like strings, absolute home paths and your
   extra private words. It leaves out `node_modules`, `.git`, build scratch
   folders and the words file.

Each step is also an npm script of its own:

| Command            | What it does                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`         | Compiles `src/` and `test/` into `.test-build/` and runs every test with `node --test`.                                                                   |
| `npm run lint`     | ESLint with typescript-eslint on `src/`, `test/` and `scripts/`. Any warning fails it.                                                                    |
| `npm run coverage` | The tests again, with Node's built-in coverage (`--experimental-test-coverage`) of `src/`. Fails below 95% of lines, 90% of branches or 88% of functions. |
| `npm run verify`   | All five steps above.                                                                                                                                     |

CI (`.github/workflows/ci.yml`) runs `npm ci` and then `npm run verify` on
every push and pull request, on ubuntu-latest, with the Node
version in `.nvmrc` (26).

Expected output, shortened (the test and coverage lines in the middle are
left out):

```text
[1/5] Compile the sources into a scratch folder
ok

[2/5] Compare the fresh compile with dist/
ok: 46 files, identical

[3/5] Lint the sources, the tests and the scripts
ok

[4/5] Run the tests and check coverage
...
ℹ tests 360
ℹ pass 360
ℹ fail 0
...
ℹ all files       |  98.50 |    92.48 |   91.80 |

[5/5] Scan the files for secrets, home paths and extra private words
ok: 138 files, nothing found (0 extra private words checked)

verify: all 5 checks passed
```

With your words set, the count in the last scan line is the number of words
you gave. The exit code is 0. Any failure prints `verify: FAILED:` with the reason and
exits with 1.

## Every file

```text
.gitignore                      node_modules and build scratch; dist/ is NOT ignored
.nvmrc                          the Node version for nvm and CI: 26
AGENTS.md                       for coding agents: offer the guided setup, never approve, what to run after a code change
CLAUDE.md, GEMINI.md            one line each, so that Claude Code and Gemini CLI load AGENTS.md
docs/ai-setup.md                the guided setup: the line to paste, the prompt an assistant follows, what has been tried
ARCHITECTURE.md                 the diagrams, the library's files, the four rules, the lock, the limits, what it does not do
AUDIT.md                        this file
CHANGELOG.md                    the 1.0.0 entry; release-please adds the next ones
LICENSE                         MIT
README.md                       the user guide: what an item is, the store, a first item, how to connect and use it, running the checks
SECURITY.md                     how to report a vulnerability privately, and the supported versions
package.json                    name, version, entry points, five scripts (compile, test, coverage, lint, verify), one direct runtime dependency
package-lock.json               exact versions of every dependency
tsconfig.json                   compiler settings for dist/
tsconfig.test.json              the same, plus the tests, into .test-build/
eslint.config.mjs               the lint rules: typescript-eslint recommended and type-checked, on src/, test/ and scripts/
release-please-config.json      release-please: one Node package at the root, its CHANGELOG.md, tags without a component
.release-please-manifest.json   release-please: the version last released, 1.0.0

.github/workflows/ci.yml        npm ci and npm run verify on every push and pull request, ubuntu-latest, Node from .nvmrc
.github/workflows/codeql.yml    CodeQL analysis of the JavaScript and TypeScript, on push, pull request and weekly
.github/workflows/release-please.yml  on each push to main, opens or updates the release pull request (with RELEASE_PLEASE_TOKEN when set, so CI runs on it); when a merge creates a release, its publish job checks out the tag, checks npm is 11.5.1 or later, runs npm ci and npm run verify, and runs npm publish through trusted publishing (id-token: write, no npm token)
.github/dependabot.yml          weekly updates of npm packages and GitHub Actions, minor and patch grouped

spec/format-v1.md               the item format in words
spec/metadata.schema.json       the same as a JSON Schema

src/index.ts                    what the library exports
src/project.ts                  the project name of a folder
src/store.ts                    KiService: the library's front, one line per call into the files below
src/types.ts                    the shared types, the limits, KiError
src/paths.ts                    the store folder (KI_HOME), the slug and artifact name rules
src/metadata.ts                 checks of metadata.json and of a caller's input
src/files.ts                    small file calls the writers share
src/read.ts                     list (search, filters, pages) and read; the saved versions of an item
src/content.ts                  the content hash, and the words search and the near-duplicate check compare
src/write.ts                    create or update one item, with the undo; stores contentHash
src/history.ts                  saves an item's previous version in <slug>/.history/, keeps the last five
src/restore.ts                  puts a saved version back, as a draft, under the item's lock
src/approve.ts                  set the approval of one item; a human-approved record holds approvedHash
src/confirm.ts                  the command line's approve: a terminal on both ends, and the slug typed
src/review.ts                   the command line's review: a private temp file outside the store, the editor, one decision line read back
src/editor.ts                   opens a file or folder in VISUAL, EDITOR or the system's default app, for open and review
src/pretty-list.ts              the command line's list at a terminal: layout, colors, and the pager
src/item-lock.ts                a write under the item's lock, and the lock's refusal messages
src/validate.ts                 checks items and reports what a crash left
src/copy.ts                     copies items from folders the caller names into the store
src/format.ts                   an item as text, for the CLI and the MCP server
src/cli.ts                      the knowledge-items command
src/mcp-server.ts               the stdio MCP server: three tools, and approve with --allow-approve
src/lock.ts                     the per-item lock for writers
src/text.ts                     the one escaping function for text output, safe JSON, and plain words for file errors
src/version.ts                  the version, read from package.json at run time, for --version and the MCP handshake

dist/*.js, dist/*.d.ts          src/ compiled by tsc: 26 .js and 26 .d.ts files, nothing else; cli.js and mcp-server.js are executable

scripts/clean.mjs               removes a build folder before a build
scripts/verify.mjs              the one command above
scripts/scan.mjs                step 5 of it: the publish scan; holds patterns, no names

test/helpers.ts                 points HOME at a temp folder for every test; passes NODE_OPTIONS on to the processes tests start; typed JSON readers
test/store.test.ts              the library
test/ki-home.test.ts            KI_HOME read by each call, and its own error type
test/guards.test.ts             absolute store paths, no invalid writes, invisible characters, reader limits
test/format.test.ts             the text form of an item
test/older-items.test.ts        items from older tools: creation date kept, refusals that say what to do
test/artifact-names.test.ts     names that collide on some file systems, names that hide what they are
test/text-output.test.ts        no stored value can fake a line or a column in text output
test/unreadable.test.ts         unreadable entries: plain reasons, and the rest is still checked
test/odd-items.test.ts          a closed pipe, no permission, fields not set, a byte order mark
test/concurrent.test.ts         writers at the same moment, as real processes
test/lock.test.ts               one writer per item: the lock, a lock left behind, the wait
test/lock-steps.test.ts         the lock step by step: one caller stopped at chosen file calls; links and files at the lock's name
test/lock-leftover.test.ts      a lock left behind: the one kind that is removed, and the refusal that names the folder for every other
test/project.test.ts            the project name worked out from a folder: library, command line, MCP server
test/approval-reset.test.ts     a change to an approved item makes it a draft again
test/approve-gate.test.ts       approval is for a person: no MCP approve tool without --allow-approve, the command needs a terminal and the slug
test/review.test.ts             approval in the person's editor: the review file, each decision, the refusals, the clean-up
test/open.test.ts               the store folder or an item's folder in the person's editor, and what is refused
test/pretty-list.test.ts        the list at a terminal: layout, width, colors, escaping, the pager
test/content-hash.test.ts       contentHash at every write, approvedHash, a stale approval, older items without a hash
test/history.test.ts            the last five versions of an item, history and restore
test/torn-read.test.ts          a read that lands in an update, on what a killed one left, or on another writer's edit
test/list-page.test.ts          list pages: limit, offset, total, nextOffset
test/search.test.ts             query ranking and the tag and project filters
test/similar.test.ts            near-duplicates named at create and by validate
test/supersedes.test.ts         superseded items hidden from a list; items due for review
test/review-child.ts            the child process that review.test.ts stops with a signal while its editor is open
test/writer-child.ts            the child process that lock.test.ts starts; it can slow its own lock reads and renames
test/failed-update.test.ts      an update that fails half-way leaves the item as it was
test/copy.test.ts               the copy from other folders; which copy is newer
test/copy-robust.test.ts        the copy when an entry is bad; temp folders a stopped run left
test/reader-compat.test.ts      the format against a strict outside reader
test/no-store.test.ts           no store folder: every call works, says why, and creates nothing
test/skipped-items.test.ts      folders that are not complete items: left out of the list, and counted
test/store-path.test.ts         a store path that holds a file or a link to nothing, or where the store cannot be made or read
test/validate-advice.test.ts    validate's way out of a link, a wrong entry or an entry it cannot read, each followed once
test/cli.test.ts                the command, run as a real process
test/mcp-server.test.ts         the server, over real stdio with a real MCP client
test/mcp-limits.test.ts         the server's size limits
test/mcp-text.test.ts           every text the server returns, with hostile values
test/mcp-no-path.test.ts        no text the server returns holds the store's path, also of a lock, or a relative KI_HOME
test/scan.test.ts               the publish scan, run on temp folders with invented words
test/spec.test.ts               spec, schema, code and version say the same thing
test/version.test.ts            the version read from package.json at run time, from dist/ and from an installed copy
test/ai-setup.test.ts           the guided setup, and what points to it, in step with the command, the server and the README
test/fixtures/store/            two example items, invented for the tests (release-checklist with a contentHash, database-choice without, approved, with an approval.note)
  release-checklist/metadata.json, artifacts/checklist.md
  database-choice/metadata.json, artifacts/decision.md
```

## What each test proves

Every test file runs with `HOME` set to a new temp folder and `KI_HOME` unset.
No test touches a real store or a real home folder, and no test uses the
network or git.

| Test file                | What it proves                                                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `store.test.ts`          | `KI_HOME` overrides the default; a relative `KI_HOME` is refused. A new item is written byte for byte like the fixture. An update keeps `decision`, unknown fields, and known fields it was not given. A list without a filter holds the items of every project and of none. `../x`, `Bad_Slug` and five more bad slugs are refused in every call and write nothing. Artifact names cannot leave the folder. Links are not followed; a link in the store is counted by the list as passed over and reported by `validate` of every item. No temp entry is left behind. Four creates of one slug at once leave one whole item. Approval and validation behave as documented. An item folder with no `metadata.json` is reported as that, not as "not found", by read and approve, and a create fills it in. |
| `ki-home.test.ts`        | Making a `KiService` never reads `KI_HOME`: with a relative one, each call fails and the same service works once `KI_HOME` is fixed. A bad `KI_HOME` is a `KiHomeError`, also a `KiError`, from `resolveKiHome`, `home`, every method and the copy; a relative folder given in code is a plain `KiError`. An empty `KI_HOME` means the default store, as an unset one does. |
| `copy.test.ts`           | Items are copied from every folder given. Plain files are skipped. An incomplete item is copied byte for byte and counted. A slug already in the store is never overwritten. When its files differ, a store item with the later `updatedAt` is reported as newer (`storeNewer`) on every run, never as a conflict; an old copy that is newer, as old, or has no date is a conflict. A second run copies nothing. Three runs at once leave one whole copy of each item, each copied by exactly one run. The sources are unchanged. Links and bad folder names are skipped and reported. A run with nothing to copy makes no store folder. |
| `guards.test.ts`         | A relative store folder is refused. `--help` prints whatever `KI_HOME` holds. A write never stores metadata that `validate` rejects: wrong-typed approval fields are refused, and an update on an item with other broken fields stops and names them. Artifact names with invisible or direction-changing characters are refused. `validate` warns on more than 50 `.md` artifacts and on files over 256 KB. The schema promises no stricter date format than the code checks. |
| `older-items.test.ts`    | A `createdAt` that is a bare date, free text or a number is kept as it is by an update and by an approval, and `validate` warns. What an update still refuses (`tags` as a string, `references` or `projectName` null, an unusable approval) is named with the way out. An approval never writes metadata that `validate` reports as an error. |
| `artifact-names.test.ts` | `A.md` with `a.md`, and a composed name with its decomposed twin, are refused in one call. A new name that collides with a different existing file is refused and that file is kept. Names with spaces at either end, a lone surrogate, blank-looking fillers or variation selectors are refused; ordinary names in any script pass. Pairs only a full case fold joins (`ß` with `SS`, the `fi` ligature with `fi`, final sigma with sigma) are refused in one call and across two calls, and the first file keeps its text. With the name rule switched off, two names that land on one file are still refused and the item is left as it was. Characters a display leaves out by default are refused. |
| `text-output.test.ts`    | One escaping function. In `list`, a summary cannot add a row and a tab cannot shift a column. In `validate`, a file or folder name on disk cannot add a line. In `read`, invisible characters are shown. Error lines and the copy report escape what they name. Variation selectors, Hangul fillers, U+034F, U+17B4/17B5, U+180B/180D, U+2065, U+2800 and half of a surrogate pair are escaped; a whole pair is left alone; an emoji with U+FE0F shows the emoji and an escape. JSON text holds none of these raw and parses back to the exact values. A hand-written value that is not text prints as JSON in `read`. Artifact text in `read`: escape sequences, a carriage return, tag characters, bidi controls and variation selectors show escaped, line breaks and tabs stay, the text cannot close its fence, and `--json` returns the exact text. |
| `unreadable.test.ts`     | With one of five items unreadable, `validate` reports that one, checks the other four and exits 1. A `metadata.json` without read permission "cannot be read". An artifact whose place is a folder, and a missing `--artifact` file, give plain messages with no absolute path. |
| `odd-items.test.ts`      | `list` into a pipe whose reader stops ends with exit code 0 and nothing on stderr. An item folder or a store with mode 000 "cannot be read", never "missing" or "not found"; for the store the command line names its path and says to check it. `read` prints `-` for a summary or date that is not set, and an item with no summary is listed. A `metadata.json` with a byte order mark is read, listed and valid, and reading does not rewrite it. The spec says where the schema is stricter than `validate` and that `approve` replaces the whole approval record. An `EPIPE`, `ENOTCONN` or `ECONNRESET` error given to the command's standard output ends it with 0 and nothing on stderr; another error is not swallowed. |
| `concurrent.test.ts`     | Real processes write to one item at the same moment, 10 rounds each: `STRASSE.md` with its sharp-s twin, and `Notes.md`, `notes.md`, `NOTES.md`, on an existing and on a new item. Every call that reports success has a file of its own name holding its own text; every other call is refused with a message; no temp entry is left. Three writers of the same name all succeed and the file holds one whole text. |
| `lock.test.ts`           | Real processes, started at the same moment, 30 rounds each. Four mixes of replacing a file and adding twin names (2, 3, 3 and 6 writers): the disk holds exactly what the successful writers reported, a refused call leaves nothing, and the summary is a successful writer's. An update with an approval: both succeed, and the item ends approved or, when the change came second, as a draft with its record. A lock left by a killed process is removed by the next write. Three processes removing one such lock are never inside it together. With the lock held, a write fails after the stated wait with the message that names the holder and the folder, and changes nothing; `list`, `read`, `validate` and the copy work and do not show the lock. No slug can be a lock name. Four processes go in and out of the lock 15 times each, with their lock reads and renames slowed by up to 10 ms: never two inside, no lock left. |
| `lock-steps.test.ts`     | One caller is stopped at its reads of the owner file, its `.clear-<slug>` folder and its renames of the lock, and the test changes the lock under it there. The lock given back or retaken at every stop: the caller never gets in beside a holder, makes nothing inside a live lock, and no lock without a holder is left. A lock that is gone is not taken for one that was left behind. With a dead owner, a second caller cannot remove the lock while the first is stopped before its rename. A new lock that appears just before the rename is moved back, not deleted. A fresh living owner does not count as left behind. A holder whose lock is gone says so on stderr and does not fail. A link to an outside folder, a dangling link and a plain file at the lock's name: the write is refused at once with the full path of the entry, and nothing outside the store changes. `validate` reports the temp folder of a killed update that holds old copies, and gives a warning that names it while a lock seems held, and it does not look through a temp name or an `old` entry that is a link to a folder outside the store. |
| `lock-leftover.test.ts`  | A lock whose process ran on this machine and is gone is removed and the write goes on. Every other lock stays, with the same inode and nothing added or removed, and the write fails with the exact message that names the folder to delete: a living process on this machine (also with a folder an hour old), another machine, no owner file, an owner file that is not JSON, a process id that is not a positive whole number (1.5, 1e20, 0, -1), a link to a complete owner file outside the store, a named pipe, a socket, an owner file that cannot be read. Deleting the named folder lets the next write through. With a `.clear-x` folder in the way, a dead process's lock is not removed and both folders are named. A dead lock that was moved away and cannot be deleted goes back to its name. The command line (stderr, exit 1) and the MCP server (tool error) give the same message, but the MCP one names the folder as `".lock-x" in the store folder (KI_HOME)`, not by its path. A holder whose lock is gone, cannot be read or cannot be removed says so on stderr and does not fail. A store folder with no permissions gives a refusal in plain words with no path. To `validate`, a lock that cannot be read seems held, and a `.clear-<slug>` folder that was left is a warning that names it. |
| `project.test.ts`        | The project name of a folder is the `name` in the nearest `package.json` that has one, going up (one without a name, or not JSON, is passed over), else the folder's own name; none for the root of the disk or the home folder, whose `package.json` is not looked at, while a folder directly in the home folder keeps its name. The command line and the MCP server started in the home folder write no project. The command line uses the folder it runs in, and a typed `--project` wins. The MCP tool has no project field in its input; the server uses the first folder the client names, else the folder it runs in, and does not use a name the caller sends. An update from another project's folder, over MCP and on the command line, keeps the item's project and its place in the filtered list; an item without a project gets one; a typed `--project` replaces it. |
| `approve-gate.test.ts`   | Without `--allow-approve`, the MCP server lists three tools and refuses a call to `approve_knowledge_item` with a plain error, and nothing is written; with it, the tool is listed and works. The `approve` command, run with stdin and stdout that are not a terminal, is refused with exit code 1 (a made-up `--yes` or `--force` is a usage error), and nothing is written. The slug prompt goes on only when the slug is typed (spaces around it allowed), not for another word or an empty line. |
| `review.test.ts`         | With a fake editor started through `EDITOR` (or `VISUAL`, which wins): the review file is mode 0600, outside the store, starts with the decision block, shows slug, status, project, tags, `updatedAt`, integrity, summary and the artifact list, names an artifact past the 64 KB cap as left out, and is removed with its folder after every run, failed ones included. `approve` sets `human-approved` with `approvedHash`, `--by` and the note; `reject` sets `rejected`. `pending`, an empty decision and an unchanged file change nothing. `  Decision :  APPROVE` approves (keys and value in any case, spaces allowed), and a `decision:` line inside an artifact is never read. An unknown value and two decision lines are refused. An item changed while the file was open, and one whose files do not match `contentHash`, are refused. A failing editor changes nothing. With no `VISUAL` or `EDITOR`, the system opener (a stand-in on `PATH`) is used and the command waits for Enter (not on Windows). A temp folder inside the store is refused. A review stopped by `SIGTERM` or `SIGINT` (a child process, `test/review-child.ts`) exits 143 or 130, with the temp folder removed and nothing changed. The command run without a terminal is refused with exit code 1, opens no editor and writes nothing (`--yes` and `--force` are usage errors). |
| `open.test.ts`          | With a fake editor: `open` gives it the store folder, and `open <slug>` the item's folder, also for an item with no `metadata.json`, and changes nothing. `VISUAL` wins over `EDITOR`; with neither, the system's opener is started. `--json` prints the path. A missing store or item, a store path that is a file, a bad slug and a second slug are refused, and no editor is started. An editor that fails gives exit code 1 and says so. |
| `pretty-list.test.ts`   | At a terminal, each item is its slug and project, then its summary, then an empty line; bold and dim only where the stream takes colors. A summary is cut to the width without halving an emoji. Hidden characters are escaped. The pager is `PAGER`, with the options for `less` before the person's own; with no pager, an empty `PAGER` or one that is not there, the list is left to be printed. |
| `content-hash.test.ts`   | Two known SHA-256 values pin the byte format of the spec. Every write stores `contentHash` over the summary and every artifact the item has after the write, also those the update did not name. An approval stores `approvedHash`; when the content is then changed by hand (with a matching `contentHash`), `read` and `list` report `approvalStale`, the text form says the approval is stale, `validate` advises approving again, and nothing rewrites the file. Content that does not match `contentHash` is a `validate` error with advice. An item written before hashes reads, lists and updates, and `validate` advises saving it again. A `human-approved` item with no `contentHash` or no `approvedHash` gets a `validate` warning to approve it again. |
| `history.test.ts`        | Eight updates keep the last five earlier versions, newest first, each a whole copy; `read`, `list` and `validate` ignore `.history`, and no temp entry is left. A restore puts back the summary and exactly the version's artifacts, makes the approval `draft`, saves the replaced version first, and leaves a valid item. A version that is not there (`../y`) is refused; a restore waits for the item's lock and fails like any write when it is held. The command lists versions (text and JSON) and restores one; `history` of a missing item exits 1. A saved `metadata.json` that is a link is refused, and the item is left as it was. |
| `torn-read.test.ts`      | A read that sees an artifact not matching `contentHash` looks again and returns the item once the writer is done. When the mismatch stays, after a bounded wait (at least 0.3 s, under 3 s) it returns the item as it is on disk, marked `integrity: "mismatch"` and not approved, and writes nothing; its text has one warning line naming `validate` and `restore`. A list looks again too, so an update that ends within the wait is not marked. `list` marks the item; the command line and the MCP server each warn in one line. `approve` refuses the item, `validate` reports it as an error, and saving it again records the new hash. |
| `list-page.test.ts`      | 50 items by default, `total` and `nextOffset` for the next page, `null` on the last; `limit` and `offset` together. A limit of 0, 201, 1.5 or -1 and an offset of -1 or 0.5 are refused with a plain message. The command takes `--limit` and `--offset`, prints `{ items, total, nextOffset }` with `--json` and a line on stderr that gives the next `--offset`, and refuses `--limit ten` with exit code 2. The MCP tool takes `limit` and `offset` and refuses a limit of 500. |
| `search.test.ts`         | A query matches slug, tags and summary in any letter case, ranked slug over tags over summary, ties by newest `updatedAt`; two words rank an item with both above one with one; no match gives an empty list; `total` and `nextOffset` count the matches. `tags` keeps items with every tag given, also with a project and a query. The command's `--query` and `--tag` and the MCP tool's `query`, `tags` and `projectName` give the same. |
| `similar.test.ts`        | The threshold is 0.5. A create of an item that shares 6 of 8 words with another succeeds and names it in `similar`; an unlike item and an update name none. `validate` names the pair on both items, as advice. Over MCP the create gives a second text that names the item and says to consider updating it or `supersedes`. |
| `supersedes.test.ts`     | A list hides an item another item supersedes, and shows it with `supersededBy` when `includeSuperseded` is set (also `--include-superseded`); a read of it says which item replaced it. `supersedes` that is not a list of slugs, or names the item itself, is refused. A write keeps each slug of `supersedes` once. `validate` warns about a slug named twice, one not in the store, and a cycle. A cycle hides neither item; a superseder outside the list's filters hides nothing; an approved item is hidden only by an approved, unchanged superseder, else both are listed with a one-line note. The command's `create` takes `--supersedes`. `validate` advises review at 180 days and not at 179, `staleDays` (and `--stale-days`) changes that, and 0 is refused. |
| `approval-reset.test.ts` | An update of an approved item with the same summary and the same artifact text, also with other tags, references or project, keeps the approval. A new summary, a new text for one artifact, or one more artifact makes it a draft. An approval given with the update is stored as given. A rejected item and an item never approved keep their state. |
| `failed-update.test.ts`  | An update of three artifacts that fails on the way leaves the item exactly as it was, file times included: when a later artifact is locked, when `metadata.json` is locked (both simulated, so they run on every system), and when the item folder is read-only while `artifacts` is writable. When the undo fails too (a file locked right after it was replaced, an `artifacts` folder that turns read-only in the middle), the error names the item and a `.kept.x.<id>` folder, the old text is in it, no lock or temp entry is left, and `validate` reports the item until the folder is deleted. A target that turns into a folder in the middle gives a plain message and the item is put back. |
| `format.test.ts`         | In the text form, a summary, project, approver or reference with a line break stays on one line, so it cannot fake an `Approval:` line. An artifact is fenced with more backticks than it holds. Hidden characters in an artifact's text are escaped in `read` (see `text-output.test.ts`). |
| `copy-robust.test.ts`    | A FIFO inside an item, an unreadable item, a root that is a plain file, an entry that holds the store and a root inside the store are each reported in `skipped`, and everything else is still copied. An empty item folder is copied by exactly one of three runs at once. A store folder that cannot be made (a file at its path, a file above it) stops the run with one plain `KiError`. A run removes a `.tmp-<uuid>` folder older than 10 minutes and lists it in `removedTemps`; it keeps a fresh one, a link to a folder (and what it points to), a file, a folder holding a lock's `owner.json`, an update's `.tmp-<slug>.<uuid>` and any other name. Four runs at once report one old temp folder as removed once in total. A temp folder holding a link to a folder outside is removed and the outside folder is kept. A temp folder it cannot look into (no permission) is kept. |
| `mcp-limits.test.ts`     | A summary over 2,000 characters and an artifact over 256 KB get a plain tool error and write nothing. The tool descriptions and the README state the limits. A request line over 10 MB ends the server with one plain stderr line and a non-zero exit code; a normal end of input exits with 0. An artifact not named `.md` is stored, as the description says. |
| `mcp-text.test.ts`       | With a project name (from a `package.json`), a stored summary, approver and reference that hold a line break, a tab, a bidi override and a zero-width space: the success lines of create and approve stay one line; `read` has one `Approval:` line; `list` is JSON with the same values and no raw format character, line separator or paragraph separator (the wider set is checked in `text-output.test.ts`); nine error paths (bad slug, bad name, big artifact, duplicate name, bad status, missing item, unknown tool) each stay one line. |
| `mcp-no-path.test.ts`    | With no store, a file or a link to nothing at the store's path, a file above it, a store that cannot be made, a link to a folder that cannot be reached, no permission on the store or above it, and a file at the name of the lock, every text of the four tools leaves out the path and says "the store folder (KI_HOME)". A relative `KI_HOME`: every text says "KI_HOME must be an absolute path.", without the value. Removing the file at the lock's name lets the create through. |
| `scan.test.ts`           | The scripts hold no word list and no hash. Extra private words come from the environment variable or the words file, are counted in the output and never printed. Home paths of five shapes are found. The words file is in `.gitignore`. |
| `reader-compat.test.ts`  | A strict outside reader, restated in the test, keeps both fixture items (one approved with an `approval.note`, which this library also reads back) and items this library wrote: required `summary`, `projectName`, `updatedAt`; only `human-approved` counts as approved; `decision` survives; every item is a real folder and every file a regular file; a link at the store root is read, a link per item is refused. A store that uses every optional addition (`contentHash`, `approvedHash`, `supersedes`, `.history/`) gives the reader the same items, artifacts and approvals.                                                                 |
| `no-store.test.ts`       | With no store folder, `list` and `validate` print nothing on stdout, say on stderr that the folder does not exist yet, and exit 0; an empty store folder says nothing. The library lists nothing and reads nothing; `read`, `approve` and `validate` of one item say "not found (the store folder does not exist yet)", in the library, on the command line and, for `read`, in the MCP tool. The MCP tool lists no items as JSON, with no error, and says in a second text that the store folder (KI_HOME) does not exist yet, without its path; with an empty store folder it gives the list alone. None of these makes a folder; the first create makes the store. |
| `skipped-items.test.ts`  | Folders that are not complete items are named by `listKnowledgeItemsReport`. The command lists the good item and says on stderr how many folders it passed over, in the singular for one, and to run the command line's `validate`; the MCP tool gives the count as a second text that says a person runs it. A store with none says nothing. |
| `store-path.test.ts`     | A file, and a link to nothing, at the store's path: list, validate, read, approve and create each say that the store folder is not a folder. A link to a folder that cannot be reached, a folder above the store with no permission (with a store in it or not), and a link above it to such a folder: each names the store and says "cannot be read (permission denied)", never "not a folder" or "cannot be made", and after the permission is given back a create works. A store with mode 000: list, read, approve and validate say the same; create says the store cannot be written. A file above the store's path: each says that a part of its path is a file, and after that file is moved a create works. A link to nothing above it: create says the store cannot be made because a part of its path is not a folder, and after the link's folder is made a create works. The command line gives the same message, and another `KI_HOME` works. `EEXIST` is given in plain words. |
| `validate-advice.test.ts` | `validate` of an item that is a link or a file, a `metadata.json` that is a link, a folder or missing, an `artifacts` that is a link or a file, an artifact that is a link or a folder, a `metadata.json` that is not valid JSON, and an item folder, `metadata.json` or `artifacts` with no permission: each message says what to do, and doing it once leaves a valid item (or, for a file, no item). |
| `cli.test.ts`            | The command creates, lists, reads and validates, as text and as JSON (approval is set through the library, as the command needs a terminal). Bad slugs give a plain message with no stack trace and exit code 1. An unknown command gives the usage text and exit code 2.                                                                                                                                         |
| `mcp-server.test.ts`     | Started with `--allow-approve`, the server offers exactly the four tools; the list tool's options are named. The tool text says that items are shared across all projects and that the project is an optional tag. A real client creates, lists, approves and reads an item. Bad slugs, a missing item, bad input and an unknown tool each give a plain error, and the server keeps running.                                                                                                                                 |
| `version.test.ts`        | `dist/cli.js --version` prints the version in `package.json`. A copy of `dist/` installed under `node_modules/knowledge-items` with a `package.json` that says 9.8.7 reports 9.8.7 from the library and the command, with no rebuild. |
| `spec.test.ts`           | The JSON Schema, the written spec, the README and the code agree on the required fields, the approval states and the slug rule, and on the hash form of `contentHash` and `approvedHash` and the slug form of `supersedes`; the spec writes down the hash's byte format and `.history/`. The version is the same in `package.json`, `package-lock.json`, the code and the changelog, whose heading may be `## 1.0.0` or release-please's `## [x.y.z](link)`. |
| `ai-setup.test.ts`       | The guide's "CLI commands" line holds the commands `--help` lists, and its "MCP tools" line the tools the server offers without `--allow-approve`. Each app's add command in the prompt is the README's, with `SERVER` for the path. The README links to the guide and holds both lines to paste, word for word. The prompt still forbids approving and writing the store by hand, `AGENTS.md` still says to offer first and never approve, and `CLAUDE.md` and `GEMINI.md` still import it. `package.json` publishes `AGENTS.md` and the guide. `--help` ends with the guide's path and web address, in the clone and in an installed copy. The server sends its instructions, and they hold no file path. `dist/cli.js` and `dist/mcp-server.js` are executable (not checked on Windows). It does not show that an assistant follows the prompt: the guide records what has been tried. |

## What the scan does not catch

The scan is a net, not a proof. It finds: home paths that start with the
usual macOS, Linux and Windows home folders (and the root user's), private
keys, common token shapes, a quoted value assigned to a key, secret, token or
password, and your extra words in file contents and file names. It does
**not** find:

- a home path written with `~/`;
- temp paths such as `/var/folders/...`;
- an unquoted `KEY=value` line;
- bearer tokens, and tokens with a vendor prefix it does not know;
- anything in a file that is not UTF-8 text, such as a UTF-16 file.

Read the diff yourself before the first push.

## Look at these before going public

1. **`LICENSE`**: the copyright holder and the year.
2. **`package.json`**:
   - `repository` points at the public address the package will have.
   - The package is published to npm, by the `publish` job of
     `.github/workflows/release-please.yml` only, through trusted publishing.
     It has no `"private": true`. Before the first publish by hand, check
     `npm pack --dry-run`: it lists `dist/`, `spec/`, `README.md`,
     `ARCHITECTURE.md`, `CHANGELOG.md`, `LICENSE`, `package.json`,
     `AGENTS.md` and `docs/ai-setup.md`, and no tests. After it, set up trusted publishing on npmjs.com (README,
     "Releases") and, in the package's Settings, Publishing access, choose
     "Require two-factor authentication and disallow tokens".
   - There is no script named `build`, `prepare`, `prepack`, `install`,
     `preinstall` or `postinstall`, on purpose. npm runs a full install inside
     a git dependency that has one of those. The compile script is called
     `compile` for that reason. Keep it that way.
3. **`dist/`** is committed on purpose, so a git dependency needs no build
   step. Step 2 of `npm run verify` proves it matches `src/`.
4. **Your private words**: set them as the first section says, run
   `npm run verify`, and check that the scan line does not say `0 extra
   private words checked`. The repository holds none of them, in any form.
5. **Dependencies**: one direct runtime dependency, `@modelcontextprotocol/sdk`,
   used only by the MCP server. With everything it needs, `npm ci --omit=dev`
   installs 95 packages (94 come with the SDK). `package-lock.json` pins each.
6. **Approval is guarded, not protected**: the MCP server offers no approve
   tool unless it is started with `--allow-approve`, and the command line's
   `approve` needs a terminal and the typed slug, and `review` a terminal and
   the person's editor, with no bypass flag. That
   stops accidents, scripts and CI jobs, not a determined agent with shell
   access: `script`, `expect` or tmux give a program a terminal. Anything
   that can write the store folder can still edit `metadata.json` by hand; no
   local tool can prevent that. `contentHash` and `approvedHash` make such an
   edit visible (`approvalStale`, and `validate`), unless the editor also
   computes new hashes. A change to the summary or an artifact through this
   package makes an approved item a draft again. The README and
   `ARCHITECTURE.md` say so. Decide whether that is what you want before
   others rely on it.
7. **Other writers of the same store** that keep unknown fields but change
   an item's text without updating `contentHash` (tls's own writer does
   today, and so does a hand edit) leave that item readable but marked: `read`
   and `list` return it with `integrity: "mismatch"` and a one-line warning
   that names `validate` and `restore`, it is never treated as approved,
   `approve` refuses it, and `validate` reports it as an error. Saving it
   again with this package (`create` with the same slug) hashes the content
   as it is. The spec's rules for writers say to keep the hash true or drop
   it. Check every program that writes your store.
8. **`README.md`, the connect commands**: the Claude Code, Codex and Gemini CLI
   add commands, with and without `KI_HOME`, and the list and remove commands in
   `docs/ai-setup.md`, were run on 2026-12-23 in throwaway config folders
   (Gemini CLI at the old version 0.25.2). The Cursor entry follows its
   documentation and was not tried.
9. **`README.md`, the clone and install addresses**: they work only once the
   repository is public and tagged `v1.0.0`.
9. **`test/fixtures/`**: the two items are invented. Check that nothing in them
   reads like real project data.
10. **What it never does**: no network, no telemetry, no keys. To confirm,
    search `src/` for `http`, `fetch` and `process.env`. The only hits are
    `process.env` in `resolveKiHome` (`src/paths.ts`), which reads `KI_HOME`,
    and in `src/cli.ts`, which hands it to `open` and `review` to find `VISUAL`
    or `EDITOR` and to start the editor with, and to `list` to find `PAGER`
    and to start the pager with, and `https` in the server's
    instructions text (`src/mcp-server.ts`) and at the end of `--help`
    (`src/cli.ts`): the repository's public address, which nothing opens.
