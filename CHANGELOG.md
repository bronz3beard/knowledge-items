# Changelog

## 1.0.0

First release.

- Format v1 for knowledge items: `<slug>/metadata.json` and
  `<slug>/artifacts/*.md` in one store folder, with a written spec and a JSON
  Schema.
- A library: list, read, create or update, approve, validate.
- The store folder is `KI_HOME`, or `~/.knowledge-items` when it is not set.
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
  store, without overwriting anything.
- A command line: `knowledge-items list | read | create | approve | validate`,
  each with `--json`.
- A stdio MCP server with four tools: `list_knowledge_items`,
  `read_knowledge_item`, `create_knowledge_item`, `approve_knowledge_item`.
  It refuses a summary over 2,000 characters and an artifact over 256 KB.
- `validate` warns about what a strict reader refuses: no `projectName`, more
  than 50 `.md` artifacts, a file over 256 KB.
