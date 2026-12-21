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
| Store      | `KI_HOME`            | One folder per item. Default `~/.knowledge-items`.                  |
| Library    | `src/store.ts`       | List, read, create or update, approve, validate. Checks every slug. |
| Copy       | `src/copy.ts`        | Copies items from folders the caller names into the store. One bad entry is reported and skipped, never fatal. |
| CLI        | `src/cli.ts`         | The library's calls as commands, with `--json`.                     |
| MCP server | `src/mcp-server.ts`  | The library's calls as four MCP tools, over stdio.                  |

## Who calls it

- **An agent toolbox** imports the library and offers the items through its own
  tools.
- **Any editor or MCP client** starts the MCP server and gets the four tools.
- **A local-model orchestrator** can use the server or the command line, or
  read the store's plain files itself. The format keeps what a strict reader
  needs; a test holds it to that.

## The item format

```text
<store>/<slug>/metadata.json      one JSON object
<store>/<slug>/artifacts/*.md     the item's text
```

`metadata.json` needs `summary`, `createdAt` and `updatedAt`. It may hold
`projectName`, `references`, `tags` and `approval`, and any other field. The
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
   `.tmp-<id>` folder and renamed to its slug. A reader sees the old state or
   the new one, never a half.
4. **One writer per item.** A create, an update and an approval each take the
   item's lock for the whole call: the checks, the files, `metadata.json` and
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
  renames it to `.lock-<slug>`. The time in that file is for people; nothing
  is decided by it. A rename onto a folder that holds something
  fails on every file system, local or networked, so exactly one process gets
  the name, and a lock this package made always says whose it is. A plain
  `mkdir` would be as atomic, but would leave a moment with a lock and no
  owner.
- **Waiting.** A writer that finds the lock taken tries again every 20 to 40
  milliseconds, for 10 seconds at most. Then the call fails: `"<slug>" is
  being written by another process, and it did not finish within 10 seconds.
  Nothing was changed. Try again.` The wait is measured with a clock that
  does not step when the machine's time is set.
- **A lock that cannot be read.** If the owner file is there but cannot be
  read (no permission, an I/O error), nobody can say whose the lock is or if
  it is held. It is not judged and never deleted. (If a lock without an owner
  turns unreadable in the very moment a clearer moves it, the clearer moves
  it back.) The writer looks again until
  its wait ends, then fails: `The store holds ".lock-<slug>", and it could not
  be read (permission denied). Nothing was changed. If no write is going on,
  remove it, then try again.` Such a lock stays until a person removes it or
  makes it readable.
- **Giving it back.** Always, also when the call fails or its undo fails. The
  holder checks that the lock is still its own, renames it to a temp name,
  checks what it moved, and deletes it. If the lock is not its own any more
  (see the windows below), the write that is already done does not fail: the
  process writes one line to stderr, `knowledge-items: the lock of "<slug>"
  could not be given back when its write ended: it was no longer held by this
  process, or it could not be read, or it could not be removed. Another
  process may have written the item at the same time.` A lock the holder
  could not read or remove stays in the store.
- **Not a folder.** If `.lock-<slug>` is a link or a plain file, this package
  did not make it. It is never read, followed, moved or deleted, and every
  write of that item fails at once with a message that names the entry and
  says to remove it. Moving it aside would also be safe for a link (a rename
  moves the link, not what it points to), but would hide something a person or
  another program put there on purpose.

### A lock that was left behind

A process that is killed leaves its lock. A lock counts as left behind when:

- the process that took it is gone (same machine name, checked by process
  id); or
- its folder is more than 30 seconds old by the clock of the file system the
  store is on; or
- it has no owner file, or the file does not hold an owner (not JSON, a field
  missing, or not a plain file: a link, a pipe, a socket, a folder), and the
  same folder has stayed like that for one second. The owner file is opened without
  following a link and without waiting on a pipe, and at most 4 KB of it are
  read. A lock
  made by this package always has its owner from the first moment, so such a
  folder was made or changed by a person or another program.

**Age is asked of one clock only.** The waiting writer makes one temp folder
in the store root, reads the time the file system gave it, removes it, and
counts on from there with a clock that does not step. It compares that with
the lock folder's own times (the later of its birth time and its modified
time). The clock of the waiting process and the time in `owner.json` play no
part, so two machines whose clocks differ, by seconds or by hours, do not
clear each other's live locks. Before a lock is called old the file system
is asked a second time, and the lock must be old by both readings, so a
clock that was set back in between does not make a new lock old. A write
that finds the lock free makes no such folder. A writer that waits makes one
when it meets a lock whose process it cannot show to be gone, one more
before it calls a lock old, and likewise when it finds a clearing right
that another process made (also beside a dead-process lock).

**A time that cannot be trusted never makes a lock stale.** A file system
that gives no birth time (0) gives no age: such a lock is cleared only when
its process is gone on the same machine, and otherwise stays until a person
deletes it. Where Node cannot ask for the real birth time (Linux with an old
kernel or with `statx` blocked) it gives the time of the last change to the
folder instead, which every rename moves. The age of a lock then counts from
the moment it was renamed into place, or from a later change to it; it never
looks older than it is. That time is used for the age only, not to tell one
lock from another. A lock whose times lie in the future of the file system
is not old either.

From another machine only the 30 seconds count, so calls for that item fail
with the "is being written" message until they have passed.

Looking at a lock and then removing it are two file calls, and a plain file
system has no way to make them one. Between the two, the lock that was looked
at may be given back and a new one taken under the same name. So clearing
follows four rules:

1. **A lock is known by what cannot repeat:** the inode of its folder and
   the token in its owner file. A folder without an owner is known by its
   inode and modified time, and one that cannot be read never has the same
   id as one that could. A lock that is gone, or that changed while it was
   read, is never "stale": the writer just tries again.
2. **One process may clear one lock.** The right is a folder in the store
   root, `.clear-<slug>.<lock id>.1`, which only one process can make. It is
   made beside the lock, never inside it, and is removed when the clearing is
   over. If its maker died, the right is 30 seconds old at some point (by the
   file system's clock, as above); then, and only then, one process can make
   `.2`, and so on. Only names that end in a plain number from 1 to
   999999999, written without a leading zero, are rights; any other
   `.clear-...` name is ignored.
3. **Look again, then move.** With the right in hand, the writer looks at the
   lock again. Only if it is the same lock does it rename it to a temp name.
4. **Delete only what was proved.** The moved folder is looked at once more.
   If it is the stale lock, it is deleted. If it is any other lock, or it
   cannot be read, or the delete fails, it is renamed back and the lock is
   not taken.

After a clearing the writer takes the lock the normal way, in line with
everyone else.

For a lock whose process is dead, nothing but the one holder of the right
ever removes that lock, so the name cannot change between rule 3 and the
rename. What is left open is listed under "The windows that remain".

### What a crash leaves

- `.lock-<slug>`: cleared by the next writer, as above.
- `.clear-<slug>...`: an empty folder, the right to clear one lock. A clearer
  killed just after it made its right blocks writes of that item until the
  right is 30 seconds old: they fail with the "is being written" message.
  Deleting the folder frees the item at once. A clearer killed just after it
  deleted the lock leaves its right for good, one empty folder per such
  crash, because no later lock has the same id. It is safe to delete.
- `.tmp-<id>`: half of a new item, one file on its way, the folder a waiting
  writer made to read the file system's clock, or a lock that was being
  removed (it then holds an `owner.json`). Ignored by every reader, safe to
  delete when no write is going on.
- `.tmp-<slug>.<id>`: the temp folder of an update. If its `old/` folder holds
  files, the update was killed after it had replaced those artifacts, and
  these are **the only copies of their old text**. The item then has some new
  artifacts beside the old `metadata.json`. `validate` reports the folder by
  name: as an error when nobody seems to hold the item's lock, and as a
  warning ("an update of this item is going on, or was stopped in the
  middle") while somebody seems to. `validate` writes nothing, so it does not
  ask the file system's clock: for it a lock seems held unless its process
  was on this machine and is gone, or it has no owner. A lock that cannot be
  read seems held too. A
  lock left by another machine, or one whose process id belongs to another
  process after a restart, therefore gives the warning until the next write
  of the item has cleared it. A `.tmp-<slug>.<id>` name, or its `old`
  entry, that is a link is passed over without a word: `validate` checks
  each of them before it reads (see "Limits" for a link swapped in between
  the check and the read). Nothing removes the
  folder: a person compares the copies with the item and deletes it.

### The windows that remain

Each needs a process to stand still for more than 30 seconds while it holds a
lock or a right, a clock of the file system to jump, or a process id to be
reused or not to be seen.

- A writer that holds the lock for more than 30 seconds (a stopped process, a
  very slow disk) loses it to the next writer, and the two can then write the
  same item at once. When the first one ends it prints the stderr line above.
- That same slow holder gives its lock back in two steps (check, then
  rename). If the lock is cleared and a new one taken between them, it moves
  the new lock, sees that it is not its own, and renames it back. If a third
  writer took the free name in that moment, the rename back fails: the moved
  folder stays as a `.tmp-<id>` entry, the writer it belonged to goes on
  without a lock, and prints the stderr line when it ends. The same can
  happen to a clearer when the old lock it judged is given back by its
  still-living holder between rule 3 and the rename.
- A process that got the right to clear and then stands still for more than
  30 seconds lets a second process get the next right. Both can then try to
  move the lock; rule 4 keeps either from deleting a lock that is not the
  stale one, with the same "rename back fails" case as above.
- **Clocks.** The clocks of the processes do not matter. What matters is the
  one clock that stamps the store's folders: the machine's own for a local
  disk, the server's for most network shares. If that clock is set forward by
  more than 30 seconds while a lock is held, a writer that starts waiting
  after the jump takes the live lock for an old one and clears it. A writer
  that was already waiting is not fooled by the jump itself. If the clock is
  set back, the jump itself clears no live lock either, also not for a
  writer that was already waiting, because a lock must be old by a fresh
  reading too; a lock that was left behind is cleared that much later. But
  a lock taken while the clock was set back carries that early time: when
  the clock is set right again while that lock is held, every writer that
  read the clock before it was set back, or that starts after it is set
  right, takes it for old and clears it. On a
  share where each machine stamps new folders with its
  own clock, machines whose clocks are more than 30 seconds apart are in the
  same position as before a jump; keep their clocks in step, or do not write
  one store from them.
- A process id can be given to a new process. A lock of a dead process then
  looks alive to writers until it is 30 seconds old, and to `validate` until
  a write has cleared it (see the warning under "What a crash leaves").
- "Same machine" means the same machine name. Containers that share a name
  and a volume but not a process table see each other's live processes as
  gone, and clear each other's live locks. Give each its own name, or do not
  write one store from them.
- A lock that cannot be read is never cleared by this package (see "A lock
  that cannot be read"). Writes of that item fail until a person removes it.
- The lock is between users of this package. A program that writes the store's
  files by other means is not held back by it.
- The copy from other folders takes no lock. It only adds items that are not
  in the store, each with one rename that fails if the slug was taken
  meanwhile.

## Limits

- **Approval is not protected.** Any caller can set `human-approved`,
  including an agent through the MCP tool; nothing checks who calls. An update
  keeps the approval record, so an approved item stays approved when its
  summary or artifacts change. A caller that needs more must add it itself.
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
  old metadata.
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
  owner file is opened would make every lock look ownerless. This is not
  tested on network or FUSE mounts.
- A folder without an owner is known by its inode and its modified time. A
  file system that gives a new folder the inode of one just deleted, with
  the same modified time as the id records it (whole milliseconds where the
  disk keeps them), could make two such folders look the same.
  This cannot reach a lock made by this package, which always has a token.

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
