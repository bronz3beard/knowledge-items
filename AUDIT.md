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

```bash
npm ci
npm run verify
```

It does four things and stops at the first that fails:

1. compiles `src/` into a scratch folder;
2. compares that output with `dist/`, file by file;
3. runs the tests;
4. scans every file for secret-like strings, absolute home paths and your
   extra private words. It leaves out `node_modules`, `.git`, build scratch
   folders and the words file.

Expected output, shortened (the test lines in the middle are left out):

```text
[1/4] Compile the sources into a scratch folder
ok

[2/4] Compare the fresh compile with dist/
ok: 38 files, identical

[3/4] Run the tests
...
ℹ tests 317
ℹ pass 317
ℹ fail 0

[4/4] Scan the files for secrets, home paths and extra private words
ok: 108 files, nothing found (0 extra private words checked)

verify: all 4 checks passed
```

With your words set, the count in the last scan line is the number of words
you gave. The exit code is 0. Any failure prints `verify: FAILED:` with the reason and
exits with 1.

## Every file

```text
.gitignore                      node_modules and build scratch; dist/ is NOT ignored
ARCHITECTURE.md                 the diagrams, the library's files, the four rules, the lock, the limits, what it does not do
AUDIT.md                        this file
CHANGELOG.md                    the Unreleased and 1.0.0 entries
LICENSE                         MIT
README.md                       the user guide: what an item is, the store, a first item, how to connect and use it
package.json                    name, version, entry points, three scripts, one direct runtime dependency
package-lock.json               exact versions of every dependency
tsconfig.json                   compiler settings for dist/
tsconfig.test.json              the same, plus the tests, into .test-build/

spec/format-v1.md               the item format in words
spec/metadata.schema.json       the same as a JSON Schema

src/index.ts                    what the library exports
src/project.ts                  the project name of a folder
src/store.ts                    KiService: the library's front, one line per call into the files below
src/types.ts                    the shared types, the limits, KiError
src/paths.ts                    the store folder (KI_HOME), the slug and artifact name rules
src/metadata.ts                 checks of metadata.json and of a caller's input
src/files.ts                    small file calls the writers share
src/read.ts                     list and read
src/write.ts                    create or update one item, with the undo
src/approve.ts                  set the approval of one item
src/item-lock.ts                a write under the item's lock, and the lock's refusal messages
src/validate.ts                 checks items and reports what a crash left
src/copy.ts                     copies items from folders the caller names into the store
src/format.ts                   an item as text, for the CLI and the MCP server
src/cli.ts                      the knowledge-items command
src/mcp-server.ts               the stdio MCP server and its four tools
src/lock.ts                     the per-item lock for writers
src/text.ts                     the one escaping function for text output, safe JSON, and plain words for file errors
src/version.ts                  the version number, for --version and the MCP handshake

dist/*.js, dist/*.d.ts          src/ compiled by tsc: 19 .js and 19 .d.ts files, nothing else

scripts/clean.mjs               removes a build folder before a build
scripts/verify.mjs              the one command above
scripts/scan.mjs                step 4 of it: the publish scan; holds patterns, no names

test/helpers.ts                 points HOME at a temp folder for every test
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
test/fixtures/store/            two example items, invented for the tests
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
| `approval-reset.test.ts` | An update of an approved item with the same summary and the same artifact text, also with other tags, references or project, keeps the approval. A new summary, a new text for one artifact, or one more artifact makes it a draft. An approval given with the update is stored as given. A rejected item and an item never approved keep their state. |
| `failed-update.test.ts`  | An update of three artifacts that fails on the way leaves the item exactly as it was, file times included: when a later artifact is locked, when `metadata.json` is locked (both with `chflags uchg`, macOS only), and when the item folder is read-only while `artifacts` is writable. When the undo fails too (a file locked right after it was replaced, an `artifacts` folder that turns read-only in the middle), the error names the item and a `.kept.x.<id>` folder, the old text is in it, no lock or temp entry is left, and `validate` reports the item until the folder is deleted. A target that turns into a folder in the middle gives a plain message and the item is put back. |
| `format.test.ts`         | In the text form, a summary, project, approver or reference with a line break stays on one line, so it cannot fake an `Approval:` line. An artifact is fenced with more backticks than it holds. Hidden characters in an artifact's text are escaped in `read` (see `text-output.test.ts`). |
| `copy-robust.test.ts`    | A FIFO inside an item, an unreadable item, a root that is a plain file, an entry that holds the store and a root inside the store are each reported in `skipped`, and everything else is still copied. An empty item folder is copied by exactly one of three runs at once. A store folder that cannot be made (a file at its path, a file above it) stops the run with one plain `KiError`. A run removes a `.tmp-<uuid>` folder older than 10 minutes and lists it in `removedTemps`; it keeps a fresh one, a link to a folder (and what it points to), a file, a folder holding a lock's `owner.json`, an update's `.tmp-<slug>.<uuid>` and any other name. Four runs at once report one old temp folder as removed once in total. A temp folder holding a link to a folder outside is removed and the outside folder is kept. A temp folder it cannot look into (no permission) is kept. |
| `mcp-limits.test.ts`     | A summary over 2,000 characters and an artifact over 256 KB get a plain tool error and write nothing. The tool descriptions and the README state the limits. A request line over 10 MB ends the server with one plain stderr line and a non-zero exit code; a normal end of input exits with 0. An artifact not named `.md` is stored, as the description says. |
| `mcp-text.test.ts`       | With a project name (from a `package.json`), a stored summary, approver and reference that hold a line break, a tab, a bidi override and a zero-width space: the success lines of create and approve stay one line; `read` has one `Approval:` line; `list` is JSON with the same values and no raw format character, line separator or paragraph separator (the wider set is checked in `text-output.test.ts`); nine error paths (bad slug, bad name, big artifact, duplicate name, bad status, missing item, unknown tool) each stay one line. |
| `mcp-no-path.test.ts`    | With no store, a file or a link to nothing at the store's path, a file above it, a store that cannot be made, a link to a folder that cannot be reached, no permission on the store or above it, and a file at the name of the lock, every text of the four tools leaves out the path and says "the store folder (KI_HOME)". A relative `KI_HOME`: every text says "KI_HOME must be an absolute path.", without the value. Removing the file at the lock's name lets the create through. |
| `scan.test.ts`           | The scripts hold no word list and no hash. Extra private words come from the environment variable or the words file, are counted in the output and never printed. Home paths of five shapes are found. The words file is in `.gitignore`. |
| `reader-compat.test.ts`  | A strict outside reader, restated in the test, keeps both fixture items and items this library wrote: required `summary`, `projectName`, `updatedAt`; only `human-approved` counts as approved; `decision` survives; every item is a real folder and every file a regular file; a link at the store root is read, a link per item is refused.                                                                 |
| `no-store.test.ts`       | With no store folder, `list` and `validate` print nothing on stdout, say on stderr that the folder does not exist yet, and exit 0; an empty store folder says nothing. The library lists nothing and reads nothing; `read`, `approve` and `validate` of one item say "not found (the store folder does not exist yet)", in the library, on the command line and, for `read`, in the MCP tool. The MCP tool lists no items as JSON, with no error, and says in a second text that the store folder (KI_HOME) does not exist yet, without its path; with an empty store folder it gives the list alone. None of these makes a folder; the first create makes the store. |
| `skipped-items.test.ts`  | Folders that are not complete items are named by `listKnowledgeItemsReport`. The command lists the good item and says on stderr how many folders it passed over, in the singular for one, and to run the command line's `validate`; the MCP tool gives the count as a second text that says a person runs it. A store with none says nothing. |
| `store-path.test.ts`     | A file, and a link to nothing, at the store's path: list, validate, read, approve and create each say that the store folder is not a folder. A link to a folder that cannot be reached, a folder above the store with no permission (with a store in it or not), and a link above it to such a folder: each names the store and says "cannot be read (permission denied)", never "not a folder" or "cannot be made", and after the permission is given back a create works. A store with mode 000: list, read, approve and validate say the same; create says the store cannot be written. A file above the store's path: each says that a part of its path is a file, and after that file is moved a create works. A link to nothing above it: create says the store cannot be made because a part of its path is not a folder, and after the link's folder is made a create works. The command line gives the same message, and another `KI_HOME` works. `EEXIST` is given in plain words. |
| `validate-advice.test.ts` | `validate` of an item that is a link or a file, a `metadata.json` that is a link, a folder or missing, an `artifacts` that is a link or a file, an artifact that is a link or a folder, a `metadata.json` that is not valid JSON, and an item folder, `metadata.json` or `artifacts` with no permission: each message says what to do, and doing it once leaves a valid item (or, for a file, no item). |
| `cli.test.ts`            | The command creates, lists, reads, approves and validates, as text and as JSON. Bad slugs give a plain message with no stack trace and exit code 1. An unknown command gives the usage text and exit code 2.                                                                                                                                         |
| `mcp-server.test.ts`     | The server offers exactly the four tools. The tool text says that items are shared across all projects and that the project is an optional tag. A real client creates, lists, approves and reads an item. Bad slugs, a missing item, bad input and an unknown tool each give a plain error, and the server keeps running.                                                                                                                                 |
| `spec.test.ts`           | The JSON Schema, the written spec, the README and the code agree on the required fields, the approval states and the slug rule. The version is the same in `package.json`, `package-lock.json`, the code and the changelog.                                                                                                                          |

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
   - `"private": true` stops an accidental `npm publish`. The plan is to
     install from git, not from the npm registry. The name `knowledge-items`
     was free on the npm registry when this was written; anyone could take it.
     Do not tell users to run it by that bare name through `npx`.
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
6. **Approval is a label, not a lock**: any caller, an agent included, can set
   `human-approved`. A change to the summary or an artifact makes an approved
   item a draft again.
   The README and `ARCHITECTURE.md` say so. Decide whether that is what you
   want before others rely on it.
7. **`README.md`, the connect commands**: the Codex command was checked
   against that tool's own `--help`. The Claude Code and Gemini CLI commands
   were checked against each tool's official documentation, not run. The
   Cursor entry follows its documentation. Try each one once.
8. **`README.md`, the clone and install addresses**: they work only once the
   repository is public and tagged `v1.0.0`.
9. **`test/fixtures/`**: the two items are invented. Check that nothing in them
   reads like real project data.
10. **What it never does**: no network, no telemetry, no keys. To confirm,
    search `src/` for `http`, `fetch` and `process.env`. The only hit is
    `process.env` in `resolveKiHome` (`src/paths.ts`), which reads `KI_HOME`.
