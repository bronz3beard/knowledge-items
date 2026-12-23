# Changelog

## Unreleased

Items stay optional: everything works with no store folder and with an empty
one.

- `list` and `validate` on the command line say on stderr that the store
  folder does not exist yet and that the first create makes it, if that
  folder can be made. They still exit with code 0, and stdout (also with
  `--json`) is unchanged. The MCP tool `list_knowledge_items` says the same
  in a second text; the first text is still the JSON list. `read`, `approve`
  and `validate` of one item, and the MCP tool `read_knowledge_item`, add
  "(the store folder does not exist yet)" to "not found".
- The MCP server's texts do not show the store's path to the model, as the
  path holds the user's home folder name: they say "the store folder
  (KI_HOME)", and name a lock folder as `".lock-<slug>" in the store folder
  (KI_HOME)`. A `KI_HOME` that is not an absolute path is reported as
  "KI_HOME must be an absolute path.", without its value. The command line
  still shows the path and the value. New: the optional `withoutPath` text of
  a `KiError`.
- A command run in the home folder, or an MCP server started there by a
  client that names no folder, gives a new item no project tag, where it used
  the home folder's name, often the user's name. A `package.json` in the home
  folder is not looked at. `deriveProjectName` returns `undefined` for the
  home folder, as for the root of the disk.
- A copy with nothing to copy no longer makes an empty store folder.
- A copy whose store folder cannot be made stops with one `KiError` that says
  why, where it reported every item as skipped ("could not be copied (error
  EEXIST)") or threw a raw `ENOTDIR` error.
- When the store's path holds a file or a link to nothing, every call says
  that the store folder is not a folder, where `read`, `approve` and
  `validate` of one item said "not found" (`readKnowledgeItem` returned
  `null`) and a create gave a raw error code. A store folder that cannot be
  made is named with the reason. A link to a folder that cannot be reached,
  for example for lack of permission, is said as that ("cannot be read"),
  not as "not a folder". A file above the store's path is named by every
  call: "a part of its path is a file". A store folder that cannot be read,
  or whose path cannot be followed, for example for lack of permission on it
  or on a folder above it, gets one message from list, read, approve and
  validate, with its path and a way out: "cannot be read (permission
  denied). Check that path and its permissions, or use another store folder
  (KI_HOME)." They said "The store folder cannot be read" with neither, and
  a create said "cannot be made" for a store that may well be there.
- `readKnowledgeItem` now throws a `KiError` for a folder in the store that has
  no `metadata.json`, and says how to fix it, where it returned `null` as for
  an item that does not exist. `read` and `approve` on the command line and in
  the MCP server show the same message.
- New: `KiService.listKnowledgeItemsReport` returns the items and the slugs of
  the folders that are not complete items (type `KiListReport`). `list` on the
  command line says on stderr how many folders it left out; the MCP tool says
  it in a second text block. Both point to the `validate` command of the
  command line, which says why. The MCP tool's description says that an empty
  list is normal.
- A link in the store folder, which is never read as an item, is now counted
  by the list as passed over and reported by `validate` of every item ("the
  item is a link, not a folder"), where both left it out without a word.
- `validate` says what to do when an item, its `metadata.json`, its
  `artifacts` folder or an entry in that folder is a link (replace the link
  with what it points to, or delete it) or not the kind of entry it should be
  (move it out, or delete it), when `metadata.json` is missing (create the
  item again with the same slug, or delete its folder), when it is not valid
  JSON (fix the file, or remove the item), and when the item's folder,
  `metadata.json` or `artifacts` cannot be read (check its permissions, or
  remove the item).
- The README is now a user guide: what an item is, why use one, where the
  store is and how to move it, how to work with no items, a first item step by
  step, approving, deleting, and how these items differ from Antigravity's.
  It says never to put a secret in an item.
- `src/store.ts` is split into one file per job; see "Inside the library" in
  `ARCHITECTURE.md`. The split changes no export and no behaviour.
- Every exported function and type has a JSDoc comment.
- `spec/format-v1.md` and `ARCHITECTURE.md` now say that a reader may see
  part of an update, as an update places its files one by one. They said a
  reader never sees half of one.

## 1.0.0

First release.

- Format v1 for knowledge items: `<slug>/metadata.json` and
  `<slug>/artifacts/*.md` in one store folder, with a written spec and a JSON
  Schema.
- A library: list, read, create or update, approve, validate.
- The store folder is `KI_HOME`, or `~/.knowledge-items` when it is not set
  or is empty. `KI_HOME` is read by each call, not when a `KiService` is made, so a bad
  value fails that call only. It throws a `KiHomeError`, a kind of
  `KiError`, so a caller for whom items are optional can go on without them.
- An update merges: it keeps every metadata field and every artifact it was not
  asked to change.
- Every slug must match `^[a-z0-9][a-z0-9-]{0,99}$`, and every artifact name
  must be a plain file name. Anything else is refused with a plain message.
  Two names that a file system treats as one file are refused, also between
  writers at the same moment. An update that fails on the way is undone.
- Every write goes to a temp name and is renamed into place.
- One writer per item: create, update and approve hold the item's lock and
  wait up to 10 seconds for it. A lock left by a process of this machine
  that is gone is removed. Any other leftover lock makes the write fail with
  a message that names the folder to delete.
- Items are shared across all projects. The project name of an item is an
  optional tag, worked out from the folder: the `name` in
  the nearest `package.json`, else the folder's name. The MCP tool takes none.
- A change to the summary or to an artifact of an approved item makes it a
  draft again.
- `copyItemsFromRoots`: copies items from folders the caller names into the
  store, without overwriting anything. A store item changed since it was
  copied is reported as newer (`storeNewer`), not as a conflict, so it is not
  named on every run. It first removes the temp folders a stopped copy or
  create left, once they are 10 minutes old (`removedTemps`). Runs at once
  report each removed folder once.
- A command line: `knowledge-items list | read | create | approve | validate`,
  each with `--json`.
- A stdio MCP server with four tools: `list_knowledge_items`,
  `read_knowledge_item`, `create_knowledge_item`, `approve_knowledge_item`.
  It refuses a summary over 2,000 characters and an artifact over 256 KB.
- `validate` warns about what a strict reader refuses: no `projectName`, more
  than 50 `.md` artifacts, a file over 256 KB.
