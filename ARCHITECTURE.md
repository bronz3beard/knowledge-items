# Architecture

One folder on disk is the store. One library is the only code that writes it.
The command line and the MCP server are thin wrappers around that library.

```mermaid
flowchart LR
  subgraph callers["Who calls it"]
    toolbox["An agent toolbox"]
    editor["Any editor or MCP client"]
    orchestrator["A local-model orchestrator"]
    person["A person or a script"]
  end

  toolbox -- "imports" --> library
  editor -- "MCP over stdio" --> server["MCP server<br/>dist/mcp-server.js"]
  person -- "runs" --> cli["CLI<br/>dist/cli.js"]
  orchestrator -- "MCP over stdio" --> server
  orchestrator -- "runs" --> cli
  server --> library["Library<br/>dist/index.js"]
  cli --> library
  library -- "write to temp, then rename" --> store[("Store folder<br/>KI_HOME")]
  orchestrator -. "reads the plain files" .-> store
```

## The parts

| Part       | File                 | What it does                                                        |
| ---------- | -------------------- | ------------------------------------------------------------------- |
| Store      | `KI_HOME`            | One folder per item. Default `~/.knowledge-items`. It need not exist: with no folder, every reader sees an empty store, and the first create makes it. A file or a link to nothing at its path is reported by every call as "not a folder", and a file above it as "a part of its path is a file". `KI_HOME` is read by each call, not when a `KiService` is made: a bad value fails that call only, with a `KiHomeError` (a kind of `KiError`). |
| Library    | `src/store.ts` and the files below it | List (one page, with search and filters), read, create or update, approve, history and restore, validate. Checks every slug. See "Inside the library". |
| Copy       | `src/copy.ts`        | Copies items from folders the caller names into the store. One bad entry is reported and skipped, never fatal. Makes the store folder only when it has an item to copy; a store folder that cannot be made stops the run with an error that says why. A store item with other files is `storeNewer` when its `updatedAt` is later than the old copy's (changed since the copy), else a conflict. Each run first removes the temp folders a stopped copy or create left (see "What a crash leaves"). |
| CLI        | `src/cli.ts`         | The library's calls as commands, with `--json`. At a terminal, `list` is laid out for a person and paged (`src/pretty-list.ts`); in a pipe it is one line per item, with tabs. `open` opens the store folder or an item's folder in the person's editor (`src/editor.ts`, shared with `review`). `approve` runs only at a terminal and asks for the slug (`src/confirm.ts`). `review` (`src/review.ts`), at a terminal too, writes the item to a private temp file outside the store, opens it in the person's editor and reads back one decision line; approve and reject go through `setApprovalIfUnchanged`. |
| MCP server | `src/mcp-server.ts`  | The library's calls as three MCP tools, over stdio: list, read and create. A fourth, approve, only when it is started with `--allow-approve`. Its texts never hold the store's path, which holds the user's home folder name: they say "the store folder (KI_HOME)", and name a lock folder as `".lock-<slug>" in the store folder (KI_HOME)` (`KiError.withoutPath`). The command line shows the path. |

## Inside the library

`KiService` in `src/store.ts` is the library's front. Each of its methods is one
line that hands the call to the file that does that job. The files below it
share one `StoreContext`: the store folder, the clock, the name rule of the
disk and the lock settings.

```mermaid
flowchart TD
  service["store.ts<br/>KiService"] --> read["read.ts<br/>list, read"]
  service --> write["write.ts<br/>create or update"]
  service --> approve["approve.ts<br/>set the approval"]
  service --> restore["restore.ts<br/>put a version back"]
  service --> validate["validate.ts<br/>check items and leftovers"]
  service --> paths["paths.ts<br/>store folder, names"]
  write --> history["history.ts<br/>save a version"]
  restore --> history
  restore --> write
  restore --> itemlock
  history --> read
  read --> content["content.ts<br/>content hash, words"]
  write --> content
  approve --> content
  validate --> content
  approve --> write
  approve --> itemlock
  approve --> read
  write --> read
  validate --> read
  write --> itemlock["item-lock.ts<br/>hold an item's lock"]
  itemlock --> lock["lock.ts<br/>the lock folder"]
  validate --> lock
  write --> metadata["metadata.ts<br/>check metadata and input"]
  approve --> metadata
  read --> metadata
  validate --> metadata
  read --> files["files.ts<br/>shared file steps"]
  write --> files
  approve --> files
  validate --> files
  approve --> paths
  read --> paths
  validate --> paths
  metadata --> paths
```

Every file also uses `types.ts`, and most use `text.ts`; those edges are left
out.

| File           | Its one job                                                                 |
| -------------- | --------------------------------------------------------------------------- |
| `types.ts`     | The shared types, the limits, `KiError`, `KiHomeError`, and `StoreContext`. |
| `paths.ts`     | The store folder (`KI_HOME`), the slug rule and the artifact name rule.     |
| `metadata.ts`  | Checks `metadata.json` and a caller's input. `validateMetadata` lives here. |
| `files.ts`     | Small file calls every writer needs: place a file only if its name is free, refuse an item folder that is a link, make the store folder, say when its path holds something else. |
| `read.ts`      | List and read. A missing store is an empty list. A store path that is not a folder, or that cannot be read, is an error that says so. Also the search, filters and pages of a list, the `supersedes` lookup, the similar items, and an item's saved versions. |
| `content.ts`   | The content hash of an item, and the words that search and the near-duplicate check compare. No disk. |
| `write.ts`     | Create or update one item under its lock, with the undo. Stores `contentHash`; saves the old version first. |
| `history.ts`   | Save the item as it is into `<slug>/.history/<version>/` and keep the last five. |
| `restore.ts`   | Put a saved version back under the item's lock, as a draft.                 |
| `approve.ts`   | Set the approval of one item under its lock, with `write.ts`'s safe write. A `human-approved` record holds `approvedHash`. For `review`, it first checks that the item still has the `contentHash` and `updatedAt` the person was shown. |
| `item-lock.ts` | Takes an item's lock around a write and turns lock errors into messages.    |
| `lock.ts`      | The lock folder itself: take it, wait, give it back, clear a dead one.      |
| `validate.ts`  | Checks items and reports what a crash left in the store.                    |
| `text.ts`      | The one escaping function for text printed to a person or a model.          |
| `format.ts`    | The plain text of `read`, and the note about folders that are not items.    |

The split follows the jobs, not the size. Reading is in `read.ts`, but
`write.ts`, `approve.ts` and `validate.ts` use its reads (an item's
`metadata.json`, the folders in the store, why an item is not there), so a
change to one of those reads is a change to them too. Only `src/index.ts` is
the public surface; the files above are internal and may move.

## Who calls it

- **An agent toolbox** imports the library and offers the items through its own
  tools.
- **Any editor or MCP client** starts the MCP server and gets three tools, or
  four when the person who set it up added `--allow-approve`.
- **A local-model orchestrator** can use the server or the command line, or
  read the store's plain files itself. The format keeps what a strict reader
  needs; a test holds it to that.

An assistant that sets the package up follows the prompt in
[`docs/ai-setup.md`](./docs/ai-setup.md), which `AGENTS.md`, the command's
`--help` and the server's `instructions` point to.

## The item format

```text
<store>/<slug>/metadata.json         one JSON object
<store>/<slug>/artifacts/*.md        the item's text
<store>/<slug>/.history/<version>/   earlier versions; readers do not look here
```

`metadata.json` needs `summary`, `createdAt` and `updatedAt`. It may hold
`projectName`, `references`, `tags`, `approval`, `contentHash`, `supersedes`,
and any other field. Every addition since the first version of the format is
optional and ignored by a reader that does not know it, and
`test/reader-compat.test.ts` holds the package to that.

**What an item says can be checked.** Every write stores `contentHash`, a
SHA-256 over the summary and the artifacts in a byte format the spec writes
down, so another program can compute it too. An approval to `human-approved`
stores the hash it approved as `approval.approvedHash`. `read` and `list`
compare the files with both, without changing the file: content that differs
from `contentHash` is marked `integrity: "mismatch"`, and an approval whose
content differs is reported as `approvalStale` and not treated as approved.

**An item keeps its last five versions.** Before an update or a restore
replaces an item, `history.ts` copies `metadata.json` and the artifacts into
`.history/<version>/`, built in a temp folder there and renamed into place,
and deletes the oldest beyond five. A restore reads the version whole, saves
the item as it is, then places the version's files with the same undo as an
update, removing the artifacts the version did not have, and sets the
approval to `draft`.

**Finding items.** A list reads every item's `metadata.json`, filters by
project and tags, and, with a query, keeps the items that hold at least one
of its words and ranks them: a word in the slug counts 3, in a tag 2, in the
summary 1, and a tie goes to the item updated last. Then it leaves out the
items another item `supersedes` (unless asked), but only where that is
safe: the superseder must be in the same list and not in a supersedes cycle,
and a human-approved item is hidden only by a superseder that is itself
human-approved and unchanged (its content matches `contentHash` and
`approvedHash`). Otherwise both are listed, and the command line and the MCP
server say in one line which items are listed although superseded. A write
keeps each slug of `supersedes` once; `validate` warns about a slug named
twice, a slug that is not in the store, and a cycle. The format has no title field: the slug is
the item's name. Then it cuts out one page: 50 items unless the caller asks
for another number, at most 200. A create compares the new item's words (slug
and summary) with every item's, and names those that share at least half of
them (Jaccard over lower-case words, `SIMILAR_THRESHOLD` 0.5).

**The project name is an optional tag, worked out, never asked for.** Items
are shared across all projects: the tag helps to find an item again, a list
can be filtered by it, and a list without a filter shows every item. What
holds for one project only belongs in that project's `AGENTS.md`, not in an
item. The tag is the `name` in the
nearest `package.json` that has one, going up from a folder, else the name
of that folder. The root of the disk and the home folder are not looked at
and get no tag: the home folder's name is often the user's name. The
folder is the first one the MCP client names (its "roots"), else the
folder the server runs in; for the command line it is the folder the
command runs in, unless a person types `--project`. The MCP
tool takes no project name, and one that a caller sends anyway is not used.
A caller of the library passes `projectName` itself (`deriveProjectName` is
exported for it). The name is written only when the item has none yet: a
new item, or an older one without. An update from another project's folder
keeps the tag the item has; only a typed `--project` replaces it. The
full rules are in [`spec/format-v1.md`](./spec/format-v1.md), with a JSON
Schema beside it.

## Four rules the library keeps

1. **Slugs are checked.** A slug must match `^[a-z0-9][a-z0-9-]{0,99}$` before
   it is joined to a path, so no call can reach outside the store. Artifact
   names must be plain file names for the same reason.
2. **An update merges.** The library reads `metadata.json`, changes only the
   fields the caller gave, and writes the rest back as it found it. A field
   another program added, such as `decision`, survives every update.
3. **Write to temp, then rename.** A file is written as `.tmp-<id>` in the
   store root and renamed over its target. A new item is built whole in a
   `.tmp-<id>` folder and renamed to its slug. A reader sees a new item whole
   or not at all, and a replaced file old or new. An update places its files
   one by one, so a reader may see part of an update: see "Limits".
4. **One writer per item.** A create, an update, an approval and a restore
   each take the item's lock for the whole call: the checks, the files, `metadata.json` and
   any undo. Two calls for one item run one after the other, never mixed.
   Readers (`list`, `read`, `validate`, the copy) take no lock. See "The lock"
   below.

Two more things follow from these rules. Text printed for a person or a model
(`list`, `read`, `validate`, and every result and error line of the command
and of the MCP tools) passes every stored or caller-given value through one
escaping function, so a line break, a tab or an invisible character in a
summary, a project or a file name cannot fake a line or a column. The function
escapes exactly these: control characters (line breaks and tabs among them),
format characters (zero-width characters, bidi controls, the byte order mark),
line and paragraph separators, every code point Unicode marks as
"default ignorable" (variation selectors, Hangul fillers, the combining
grapheme joiner and the like), the blank braille pattern U+2800, and half of a
surrogate pair. Each shows as `\n`, `\r`, `\t` or `\u{hex}`. The text of an
artifact in `read` goes through the same function, with one difference: its
line breaks and tabs stay. It is printed inside a fence of backticks that is
longer than any run of backticks in it, so the text cannot end its own block;
a line inside the block that looks like a header, such as `Approval:`, is
still inside the block. Spaces are not escaped, also the wide and no-break
ones, so a value can still push text far to the right on its own line. One visible cost: an emoji followed by the
variation selector U+FE0F shows as the emoji and `\u{fe0f}`. JSON output
keeps its values: the same set of characters, where `JSON.stringify` leaves
them raw, is written as JSON `\uXXXX` escapes, which a parser turns back into
the exact stored text. And a write never stores metadata that `validate`
reports as an error:
if an older item holds a broken value the call does not replace, the call
stops and says which field and how to fix it. The one value never touched is
`createdAt`: it is set once, and an older item's date is kept in whatever form
it has.

Names that start with a dot are never items, so what a crash leaves there is
ignored by every reader. "What a crash leaves" below says what each one is.

## The lock

The lock of an item is a folder, `.lock-<slug>`, in the store root. A slug
cannot start with a dot, so no item can have that name, and every reader
passes over dot names.

- **Taking it.** The writer makes a temp folder that holds one file,
  `owner.json` (process id, machine name, time taken, a random token), and
  renames it to `.lock-<slug>`. A rename onto a folder that holds something
  fails on every file system, local or networked, so exactly one process gets
  the name, and a lock this package made always says whose it is. The time in
  that file is for people; nothing is decided by it.
- **Waiting.** A writer that finds the lock taken tries again every 20 to 40
  milliseconds, for 10 seconds at most, measured with a clock that does not
  step when the machine's time is set. Then the call fails (see "A lock that
  was left behind").
- **Giving it back.** Always, also when the call fails or its undo fails. The
  holder checks that the lock is still its own, renames it to a temp name,
  checks what it moved, and deletes it. If that does not work, the write that
  is already done does not fail: the process writes one line to stderr,
  `knowledge-items: the lock of "<slug>" could not be given back when its
  write ended: it was no longer held by this process, or it could not be
  read, or it could not be removed. Another process may have written the item
  at the same time.` A lock the holder could not read or remove stays in the
  store.
- **Not a folder.** If `.lock-<slug>` is a link or a plain file, this package
  did not make it. It is never read, followed, moved or deleted, and every
  write of that item fails at once with a message that gives its full path
  and says to remove it.

### A lock that was left behind

A process that is killed leaves its lock. This package removes a lock it
does not hold in **one case only**: the owner file can be read, it names this
machine, and that process is gone (checked by process id). The next writer
then removes the lock and goes on.

Every other lock stays where it is, however old: one from another machine,
one with no owner file or with one that is not an owner (not JSON, a field
missing, a process id that is not a positive whole number, a link, a pipe,
a socket, a folder), one whose owner file cannot be
read, and one whose process id is in use on this machine. A writer waits its
10 seconds, then fails with a message that says what it saw and names the
folder to delete:

```
"<slug>" was not written: its lock folder was not free within 10 seconds.
It has no owner file this package can use, so nobody can tell whose it is.
Nothing was changed. If another program is writing this item, try again when
it is done. If no program is, delete the folder "<store>/.lock-<slug>" and
try again.
```

The command line prints it on stderr; the MCP server returns it as the
tool's error, with the folder named `".lock-<slug>" in the store folder
(KI_HOME)` instead of by its path. There is no age after which a lock counts as stale, and no
clock decides whether a lock is left behind, so clocks that differ or jump
cannot clear a live lock.

The owner file is opened without following a link and without waiting on a
pipe, and at most 4 KB of it are read.

**Two writers that find the same dead lock.** Looking at a lock and moving
it away are two file calls. If both writers did that, the second could move
the new lock the first has just taken. So one thing is kept from the earlier
design, in its smallest form: before it removes a dead process's lock, a
writer makes the empty folder `.clear-<slug>` in the store root. Only one
process can make it. That writer looks at the lock again, removes it only if
it is still the same one (same folder, same token), checks what it moved
before it deletes it, and removes `.clear-<slug>`. The other writer finds
the folder taken, does nothing, and tries again a moment later. After a
clearing every writer takes the lock the normal way.

### What a crash leaves

- `.lock-<slug>`: removed by the next writer if its process ran on this
  machine and is gone; otherwise it stays until a person deletes it, and
  writes of that item fail with the message above.
- `.clear-<slug>`: an empty folder, left only when a writer is killed in the
  moment it removes a dead process's lock. While it is there, this package
  removes no lock of that item by itself: a write that meets a dead lock
  fails and names both folders to delete, and `validate` warns about the
  folder by name. It is safe to delete when no write is going on.
- `.tmp-<id>`: half of a new item, one file on its way, or a lock that was
  being removed (it then holds an `owner.json`). Ignored by every reader,
  safe to delete when no write is going on. The next copy removes such a
  folder once it is 10 minutes old (the age rule of the copy this package
  replaces), and lists it in `removedTemps`. It leaves a file, a link (never
  followed) and a folder that holds an `owner.json`: a lock being removed is
  renamed to a temp name and may be renamed back, and a rename keeps the
  folder's old time, so its age says nothing. It also leaves a folder when it
  cannot tell whether an `owner.json` is in it. Before removing a folder, a
  run renames it to `.sweep-<id>`: of runs at once, only the one whose rename
  works removes and reports it.
- `.sweep-<id>`: a leftover temp folder a copy claimed and then could not
  delete. Safe to delete.
- `<slug>/.history/.tmp-<id>`: a version that was being saved when the writer
  was killed. No list of versions shows it. Safe to delete when no write is
  going on; nothing removes it by itself.
- `.tmp-<slug>.<id>`: the temp folder of an update. If its `old/` folder holds
  files, the update was killed after it had replaced those artifacts, and
  these are **the only copies of their old text**. The item then has some new
  artifacts beside the old `metadata.json`. `validate` reports the folder by
  name: as an error when nobody seems to hold the item's lock, and as a
  warning ("an update of this item is going on, or was stopped in the
  middle") while somebody seems to. For `validate` a lock seems held unless
  its process was on this machine and is gone, or it has no owner; a lock
  that cannot be read seems held too. A `.tmp-<slug>.<id>` name, or its
  `old` entry, that is a link is passed over without a word (see "Limits"
  for a link swapped in between the check and the read). Nothing removes
  the folder: a person compares the copies with the item and deletes it.

### The windows that remain

- **A process id can be given to a new process.** After a restart, or on a
  machine that has run for long, the id in a dead process's lock can belong
  to another program. The lock then looks held: it is not removed, writes of
  that item fail with the message that names the folder, and a person
  deletes it. This is the price of never guessing by age.
- **"This machine" means the same machine name.** Containers that share a
  name and a volume but not a process table see each other's live processes
  as gone, and remove each other's live locks. Give each its own name, or do
  not write one store from them.
- A person who deletes a lock folder while its writer is still at work lets a
  second writer in. The message says to delete it only if no program is
  writing.
- The lock is between users of this package. A program that writes the store's
  files by other means is not held back by it.
- The copy from other folders takes no lock. It only adds items that are not
  in the store, each with one rename that fails if the slug was taken
  meanwhile.

## Limits

- **Approval is guarded, not protected.** The MCP server offers no approve
  tool without `--allow-approve`, and the command line approves only at a
  terminal, after the slug is typed (`approve`) or in the person's editor
  (`review`), with no flag to skip that. The MCP server has no review tool.
  That stops accidents, scripts and CI jobs, not a determined agent with
  shell access: `script`, `expect` or tmux give a program a terminal, and
  `EDITOR` can name a program that writes the decision. The library's
  `setApproval` does what its caller says. Anything that can write the store
  folder can edit `metadata.json` by hand, and no local tool can prevent
  that. The hashes make such an edit visible: content that no longer matches
  `approvedHash` is reported as `approvalStale` and not treated as approved,
  and content that no longer matches `contentHash` is marked
  `integrity: "mismatch"` by `read` and `list`, never treated as approved,
  refused by `approve` and reported by `validate`. Someone who edits the files and computes a new
  `contentHash` and `approvedHash` as well is not caught. A change to the
  summary or to an artifact of an approved item through this package makes
  it a draft again; saving the same text again keeps the approval.
- **A writer that keeps a stale `contentHash`.** A program that follows the
  format's first rules (merge, keep fields you do not know) but changes the
  summary or an artifact without updating `contentHash` (tls's own writer
  today, or a person editing by hand) leaves the item readable but marked:
  `read` and `list` return it with `integrity: "mismatch"` and a one-line
  warning, it is not approved, `approve` refuses it and `validate` reports
  it, until the item is saved again with this package (which hashes the
  content as it is) or the field is removed. The spec asks writers to keep
  the hash true or drop it.
- The MCP server refuses a summary over 2,000 characters and an artifact over
  256 KB with a plain error. Its transport gives up on a request line over
  10 MB; the server then writes one line to stderr and exits with code 1.
- Writers of one item take turns. Each reads the item as the one before left
  it, so an approval that reported success is not undone by an update that
  started earlier, and two updates do not mix. When two calls give the same
  field or the same artifact name, the later one wins; both report success.
- Two artifact names that a file system treats as one file (letter case,
  accent form, `ß` and `SS`) are refused before anything is written, also
  when the first name is already in the item. Three checks do this: a rule on
  the names; a count of the files after the call's artifacts are written to a
  temp folder; and the disk itself, because a name that is not yet in the item
  is placed with a hard link, which fails when the disk holds a file it treats
  as the same. After placing, the folder is read again and a reported name
  that is not an entry of its own fails the call. On a disk that tells letter
  case apart only the name rule applies.
- Readers take no lock. An update writes the artifacts first and
  `metadata.json` last, so a reader in between may see a new artifact with the
  old metadata. A read of one item checks the files against `contentHash`;
  when they differ it looks again after 25, 50, 100 and 200 ms (about 0.4 s in
  all). If they still differ it returns the item as it is on disk, marked
  `integrity: "mismatch"`; the text form adds one warning line that names
  `validate` and `restore`. A read never refuses an item for its hash: another
  writer may have changed it on purpose. An item without `contentHash` cannot
  be checked and is read as it is. A list filters and ranks on the
  `metadata.json` of every item, then checks the artifacts of the items on its
  page, all at once, with the same waits as a read before it marks one.
- **Every list, read and create scans the whole store: O(N) in the number of
  items.** A list reads every item's `metadata.json`; a read of one item does
  too (to find the items that supersede it), and so does a create (to find
  similar items). There is no index. Measured on one laptop with small items:
  about 50 ms per call at 1,000 items, 300 ms at 5,000, and 1.2 to 2.3 s at
  20,000. Up to a few thousand items that is fine for a person or an agent;
  beyond about 5,000, expect each call to take a noticeable part of a
  second, and more.
- Search matches parts of words (`data` finds `database`) and knows no
  synonyms. The near-duplicate check compares words, not meaning: two items
  that say the same thing in other words are not found, and two short items
  that share common words may be named.
- An update that fails on the way (a file or folder that cannot be written)
  undoes what it already did: replaced artifacts get their old file back, new
  ones are removed, and `metadata.json` is untouched. A process that is killed
  in the middle undoes nothing: see "What a crash leaves".
- If the undo fails too, the item may be partly updated. The old files are
  then not deleted: they are moved to `.kept.<slug>.<id>` in the store root,
  and the error names the item and that folder. `validate` reports the item
  as long as the folder is there. Nothing removes it: a person compares the
  copies with the item and deletes the folder.
- On a disk without hard links, a new artifact is placed with an exclusive
  copy instead. A reader may then see that one new file half-written for a
  moment.
- Disks that store names in another accent form than the one given are not
  covered by a test. There, a name with a composed accent may be refused when
  it is added to an existing item.
- An artifact whose place in the item is taken by a link or a folder is
  refused, not replaced: remove it first.
- A link is never written. A link found in the store is passed over: each
  file is checked before it is read. Only the lock's owner file is opened
  with a no-follow flag. A link swapped in at the last name between that
  check and the read is followed, so a process that can write to the store
  at that moment can make a read return another file's content. A file named
  on the command line (`--artifact`) is read through a link.
  A link swapped in higher in the path, at the lock's own name, while its
  owner file is read is seen by the second look at the lock: the write ends
  with the "not a folder made by this package" refusal, and nothing that was
  read through the link is used.
- Windows has no "do not follow links" flag for opening a file, so the guard
  on the lock's owner file does not apply there.
- On macOS, a mount that answers "operation not supported" when a regular
  owner file is opened would make every lock look as if it had no owner, so
  no lock of a dead process would be removed. This is not tested on network
  or FUSE mounts.

## What it deliberately does not do

- **No network.** It opens no connection. The MCP server talks only over its
  own stdin and stdout.
- **No telemetry.** It records nothing about its use.
- **No keys.** It needs no account, token or API key, and reads no environment
  variable except `KI_HOME` (and the home folder, for the default).
- **No editor knowledge.** It names no editor and no editor's folder. A caller
  that wants to copy items from somewhere passes the folder.
- **No delete.** Removing an item is left to the person who owns the folder.
- **No database, no index, no background process.**
- **No contradiction detection.** Telling that two items disagree needs an
  understanding of what they mean, which takes a model call, and this
  package makes no network or model calls. It names items that share words
  (`validate`, and a create) and leaves the judgement to a person or to the
  agent that reads them.
