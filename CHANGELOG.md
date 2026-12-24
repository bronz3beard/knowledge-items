# Changelog

## [1.3.1](https://github.com/bronz3beard/knowledge-items/compare/v1.3.0...v1.3.1) (2026-12-24)


### Bug Fixes

* run the failed-update tests on every system and CI on Ubuntu only ([#8](https://github.com/bronz3beard/knowledge-items/issues/8)) ([46a8f26](https://github.com/bronz3beard/knowledge-items/commit/46a8f26dcaf65dfc72d8fd7eaaf7648f2dc6bdd3))

## [1.3.0](https://github.com/bronz3beard/knowledge-items/compare/v1.2.1...v1.3.0) (2026-12-24)


### Features

* add guided setup with AI assistant and update documentation ([#6](https://github.com/bronz3beard/knowledge-items/issues/6)) ([3d45755](https://github.com/bronz3beard/knowledge-items/commit/3d45755a744be4ac097075399c187eae42b24c47))

## [1.2.1](https://github.com/bronz3beard/knowledge-items/compare/v1.2.0...v1.2.1) (2026-12-23)


### Bug Fixes

* the copy ignores Antigravity's timestamps.json, so an item that was only opened is not a conflict ([#4](https://github.com/bronz3beard/knowledge-items/issues/4)) ([c661d2d](https://github.com/bronz3beard/knowledge-items/commit/c661d2d2cb7a28d5eae7efe8b13351e8d59eb13f))

## [1.2.0](https://github.com/bronz3beard/knowledge-items/compare/v1.1.0...v1.2.0) (2026-12-23)


### Features

* enhance package.json description and add keywords, homepage, and bugs section ([4af8537](https://github.com/bronz3beard/knowledge-items/commit/4af8537d52ae13725777f514d0edffb4ae2d979e))

## [1.1.0](https://github.com/bronz3beard/knowledge-items/compare/v1.0.0...v1.1.0) (2026-12-23)


### Features

* **cli:** add review command to approve or reject an item in your editor; publish releases to npm ([#1](https://github.com/bronz3beard/knowledge-items/issues/1)) ([22b18d0](https://github.com/bronz3beard/knowledge-items/commit/22b18d00ce6f50d15463ba1a0e0f14edc83ada1d))

## 1.0.0

First release.

- Format v1 for knowledge items: `<slug>/metadata.json` and
  `<slug>/artifacts/*.md` in one store folder, with a written spec and a JSON
  Schema.
- A library: list, read, create or update, approve, history and restore,
  validate. Node 26 or later.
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
- Approval is for a person. The MCP server offers no approve tool unless it
  is started with `--allow-approve`. The command line's `approve` runs only
  when stdin and stdout are a terminal, and asks the person to type the
  slug; there is no flag to skip that. This stops accidents, scripts and CI
  jobs, not a determined agent with shell access, which can get a terminal
  from `script`, `expect` or tmux. Anything that can write the store folder
  can still edit its files; the hashes below make that visible.
- Every write stores an optional `contentHash`, a SHA-256 over the summary
  and the artifacts in a byte format the spec writes down. An approval to
  `human-approved` stores `approval.approvedHash`. An item whose content no
  longer matches it is reported as `approvalStale` by read and list and is
  not treated as approved; the file is not rewritten.
- A read checks an item's files against `contentHash`. When they differ (an
  update in progress, a killed update, a hand edit, another writer that kept
  the old hash), it looks again a few times over about 0.4 s. If they still
  differ, the item is returned as it is on disk, marked
  `integrity: "mismatch"`, and never treated as approved; its text adds one
  warning line that names `validate` and `restore <slug> <version>`. A list
  marks such items too, and the command line and the MCP server say so in
  one line. `approve` refuses them, `validate` reports them, and saving the
  item again records its content. Items written before hashes read as before.
- History: before an update replaces an item, the item as it was is kept in
  `<slug>/.history/<version>/`, the last five versions. `history <slug>` lists
  them and `restore <slug> <version>` puts one back as a draft, under the
  item's lock. Readers ignore `.history`.
- A list returns one page: `limit` (default 50, at most 200) and `offset`,
  with `total` and `nextOffset`, in the library, the command line and the MCP
  tool. `query` finds items by the words of their slug, tags and summary,
  best first (slug over tags over summary, then the newest); `tags` keeps the
  items that carry every tag given.
- A create names existing items that share at least half of its words
  (slug and summary) in `similar`, and the MCP text says to consider updating
  one of them or marking the new item as superseding them.
- `supersedes`: an item can name the items it replaces; a write keeps each
  slug once. A list hides those unless `includeSuperseded` is set, but only
  when the superseder is in the same list and not in a supersedes cycle, and,
  for a human-approved item, when the superseder is itself human-approved and
  unchanged; otherwise both are listed, with a one-line note. A read of one
  says which item replaced it.
- `copyItemsFromRoots`: copies items from folders the caller names into the
  store, without overwriting anything. A store item changed since it was
  copied is reported as newer (`storeNewer`), not as a conflict, so it is not
  named on every run. It first removes the temp folders a stopped copy or
  create left, once they are 10 minutes old (`removedTemps`). Runs at once
  report each removed folder once.
- A command line: `knowledge-items list | read | create | approve | history |
  restore | validate`, each with `--json`.
- A stdio MCP server with three tools, `list_knowledge_items`,
  `read_knowledge_item` and `create_knowledge_item`, and
  `approve_knowledge_item` only with `--allow-approve`. It refuses a summary
  over 2,000 characters and an artifact over 256 KB.
- `validate` warns about what a strict reader refuses: no `projectName`, more
  than 50 `.md` artifacts, a file over 256 KB. It reports files that do not
  match `contentHash`, and gives advice that breaks nothing: an item without
  a hash (save it again), an approval the content has outgrown, an item not
  updated in 180 days (`--stale-days`), and pairs of items that look alike.
  It warns about a `human-approved` item with no `contentHash` or
  `approvedHash`, and about `supersedes` that names a slug twice, a slug not
  in the store, or forms a cycle.
- Items are optional: everything works with no store folder and with an empty
  one. `list` and `validate` on the command line say on stderr that the store
  folder does not exist yet and that the first create makes it, if that
  folder can be made, and exit with code 0. The MCP tool
  `list_knowledge_items` says the same in a second text; its first text is
  always the JSON page `{ items, total, nextOffset }`. `read`, `approve` and
  `validate` of one item, and the MCP tool `read_knowledge_item`, add "(the
  store folder does not exist yet)" to "not found".
- The MCP server's texts never show the store's path to the model, as the
  path holds the user's home folder name: they say "the store folder
  (KI_HOME)", and name a lock folder as `".lock-<slug>" in the store folder
  (KI_HOME)`. A `KI_HOME` that is not an absolute path is reported as
  "KI_HOME must be an absolute path.", without its value. The command line
  shows the path and the value. A `KiError` has an optional `withoutPath`
  text for this.
- A command run in the home folder, or an MCP server started there by a
  client that names no folder, gives a new item no project tag, rather than
  the home folder's name, which is often the user's name. A `package.json` in
  the home folder is not looked at. `deriveProjectName` returns `undefined`
  for the home folder, as for the root of the disk.
- A copy with nothing to copy makes no store folder. A copy whose store
  folder cannot be made stops with one `KiError` that says why.
- When the store's path holds a file or a link to nothing, every call says
  that the store folder is not a folder. A store folder that cannot be made
  is named with the reason. A link to a folder that cannot be reached, for
  example for lack of permission, is said as that ("cannot be read"). A file
  above the store's path is named by every call: "a part of its path is a
  file". A store folder that cannot be read, or whose path cannot be
  followed, gets one message from list, read, approve and validate, with its
  path and a way out: "cannot be read (permission denied). Check that path
  and its permissions, or use another store folder (KI_HOME)."
- `readKnowledgeItem` throws a `KiError` for a folder in the store that has no
  `metadata.json`, and says how to fix it; it returns `null` only for an item
  that does not exist. `read` and `approve` on the command line and in the
  MCP server show the same message.
- `KiService.listKnowledgeItemsReport` returns one page of items, the slugs
  of the folders that are not complete items, the `total` and the
  `nextOffset` (type `KiListReport`). `list` on the command line says on
  stderr how many folders it left out; the MCP tool says it in a second text.
  Both point to the `validate` command of the command line, which says why.
  The MCP tool's description says that an empty list is normal.
- A link in the store folder is never read as an item. The list counts it as
  passed over and `validate` reports it ("the item is a link, not a folder").
- `validate` says what to do when an item, its `metadata.json`, its
  `artifacts` folder or an entry in that folder is a link (replace the link
  with what it points to, or delete it) or not the kind of entry it should be
  (move it out, or delete it), when `metadata.json` is missing (create the
  item again with the same slug, or delete its folder), when it is not valid
  JSON (fix the file, or remove the item), and when the item's folder,
  `metadata.json` or `artifacts` cannot be read (check its permissions, or
  remove the item).
- The README is a user guide: what an item is, why use one, where the store
  is and how to move it, how to work with no items, a first item step by
  step, approving, deleting, how these items differ from Antigravity's, and
  running the checks. It says never to put a secret in an item.
- The library has one file per job; see "Inside the library" in
  `ARCHITECTURE.md`. Every exported function and type has a JSDoc comment.
- `spec/format-v1.md` and `ARCHITECTURE.md` say that a reader may see part of
  an update, as an update places its files one by one.
- Checks: `npm run verify` compiles, compares `dist/` with a fresh compile,
  lints with typescript-eslint, runs the tests on Node's built-in runner with
  coverage thresholds, and scans for secrets and home paths. CI runs it on
  ubuntu-latest and macos-latest; CodeQL, Dependabot and release-please are
  set up.
- The version is read from `package.json` at run time, so a release that
  bumps `package.json` needs no rebuild of `dist/`.
- Releases: release-please opens the release pull request. An optional
  `RELEASE_PLEASE_TOKEN` secret lets CI run on it; see "Releases" in the
  README.
