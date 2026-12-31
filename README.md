# knowledge-items

A plain-folder store for knowledge items: the decisions, findings and notes
that coding agents write down so the next session can read them. It comes as a
library, a command line and a small MCP server, and it works the same for every
editor and every model.

- No network, no telemetry, no keys. It reads and writes one folder.
- Node 26 or later. One direct runtime dependency, the MCP SDK, used only by
  the MCP server. With what the SDK needs, `npm ci --omit=dev` installs 95 packages.
  The library and the command line use none of them.
- The format is written down: [`spec/format-v1.md`](./spec/format-v1.md).
- How it is built: [`ARCHITECTURE.md`](./ARCHITECTURE.md). How to check it:
  [`AUDIT.md`](./AUDIT.md).

**Want help setting this up?** Your AI assistant can do it with you: see
["Set it up with an AI assistant"](#set-it-up-with-an-ai-assistant).

## What a knowledge item is

A knowledge item is one short note on one topic, saved so that a later
session can read it. An agent writes it, or you do. It has:

- a slug: its name, such as `database-choice`;
- a summary: one or two sentences that say what it is about;
- artifacts: one or more Markdown files that hold the detail;
- a few facts about it: when it was made and last changed, an optional
  project tag, tags, where the knowledge came from, and an approval label.

Each item is a folder of plain files. You can open them in any editor.

## Why use them

An agent forgets everything when its session ends. An item keeps what was
worth learning: a decision and its reason, a finding, a hand-off note. The
next session, in any editor and with any model, can look at the summaries
and read the items that matter to its task.

## You do not need any items

Many people who install this have no items, and some never will. That is
fine.

- **No folder, no items.** Installing the package or starting the MCP server
  makes no folder. The store folder is made by the first `create`. Until
  then, `list` shows no items, says on stderr that the folder does not exist
  yet, and exits with 0.
- **Nothing happens on its own.** There is no background process. No item is
  saved unless an agent or a person asks to create one.
- **Nothing needs an item.** `list` and `validate` work with no folder and
  with an empty one: they show no items and exit with 0, and with no folder
  they say so on stderr. `read`, `approve` and `review` say that the item is not found
  and that the store folder does not exist yet. The MCP tool tells the agent
  that an empty list is normal.

To not use items at all:

- Do not add the MCP server to your editor. Then no agent can make an item.
- If you added it, remove its `knowledge-items` entry from your client's MCP
  settings. Your client's own documentation says how.
- To remove the items too, delete the store folder (see "The store" below).
  This package writes nothing anywhere else.

## What belongs in an item

Knowledge items are global: one store, shared by every project on the
machine. Write down what is worth reading again from anywhere: a decision, a
finding, a hand-off note.

What holds for one project only (its rules, its conventions, its setup)
belongs in that project's `AGENTS.md`, not in a knowledge item.

Never put a secret in an item: no password, key, token or personal data.
Items are plain, unencrypted files, and every agent that is connected to the
store can read every item, from any project.

The project name on an item is an optional tag. It helps to find a hand-off
again, and a list can be filtered by it. It never hides an item: a list
without a filter shows every item, with any project name or with none.

## The store

One folder holds every item. It is the folder named by the `KI_HOME`
environment variable (an absolute path), or `~/.knowledge-items` when `KI_HOME`
is not set or is empty.

```text
~/.knowledge-items/
  database-choice/            the slug: the item's name
    metadata.json             summary, dates, tags, approval, optional project tag
    artifacts/
      decision.md             the item's text, as Markdown
```

A slug must match `^[a-z0-9][a-z0-9-]{0,99}$`: lowercase letters, digits and
hyphens. Anything else is refused.

To use another folder, set `KI_HOME` to its absolute path before you run the
command, or in the `env` of the MCP server (see below). A relative path is
refused:

```text
KI_HOME must be an absolute path, but it is "ki-demo".
```

The folder does not have to exist. It is made by the first `create`.

## Antigravity's knowledge items, and these

Google Antigravity, a coding tool built around AI agents, has its own
"knowledge items". This package takes the idea and a similar folder shape,
as third parties describe it. It is not Google's code. It does not read or
write Antigravity's folder, and its code names no editor's folder.

What the sources say about Antigravity's items:

- Google's launch post says its agents learn from their work and your
  feedback, and make knowledge items that you can view in the Agent Manager.
- Google's own docs page for knowledge items is gone: the address
  `https://antigravity.google/docs/knowledge` returned "not found" on
  2026-12-21. Its older text survives only in a copy made by a third party.
  That copy says items are made automatically from your conversations, the
  agent sees the summary of every item, and it reads the files of the ones
  that look relevant. It describes no approval step.
- Where the items are kept, and the files in each, is written down only by
  third parties, not by Google. They give `~/.gemini/antigravity/knowledge/`,
  with a `metadata.json` and an `artifacts/` folder of Markdown files in each
  item. They disagree on whether items are shared by all projects or kept per
  repository.
- The approval step that Google does document is for `/learn`: it saves
  rules and skills only after you approve them. It does not mention knowledge
  items.

How this package compares. The Antigravity column comes from the sources
above, so most of it is not confirmed by Google.

| | Antigravity | This package |
| --- | --- | --- |
| Where items live | `~/.gemini/antigravity/knowledge/` (third parties only) | `~/.knowledge-items`, or the folder in `KI_HOME` |
| How an item is made | automatically, from your conversations | only when an agent or a person calls create |
| How an agent uses them | it sees every summary and reads the relevant items | nothing is loaded on its own: an agent calls list and read when it chooses |
| Approval | none described | an optional label: `draft`, `human-approved` or `rejected` |
| Projects | the sources disagree | one store for all projects; the project is an optional tag |

Sources:

- Google, launch post: https://antigravity.google/blog/introducing-google-antigravity/
- Google, `/learn`: https://antigravity.google/docs/commands/learn
- Third party, a copy of the older Antigravity docs:
  https://github.com/AlphaPerseii3000/google-antigravity-docs/blob/master/google-antigravity-docs.md
- Third party, an AI-written guide its author did not check:
  https://kerrick.blog/posts/2026/a-power-user-guide-for-google-antigravity/
- Third party, community notes:
  https://github.com/damadorPL/agent-memories/blob/main/google/antigravity.md

## Set it up with an AI assistant

Your assistant checks your computer, installs the `knowledge-items` command,
connects your apps, and explains knowledge items and the commands. It asks
before every change, and it never approves items.

Paste one of these lines into Claude Code, Gemini CLI, Codex, Cursor or
another assistant. If you cloned the repository, start the assistant in that
folder:

```
Follow the prompt in docs/ai-setup.md.
```

If you use npm, in any folder:

```
Run npm install -g knowledge-items, then follow the prompt in docs/ai-setup.md inside the folder that npm root -g prints, under knowledge-items.
```

What the assistant follows is in [`docs/ai-setup.md`](./docs/ai-setup.md).

## Set it up

This is the manual route. For the guided one, see
["Set it up with an AI assistant"](#set-it-up-with-an-ai-assistant).

```bash
git clone https://github.com/bronz3beard/knowledge-items.git
cd knowledge-items
npm ci --omit=dev
```

The compiled files are already in `dist/`, so there is no build step. Below,
`/path/to/knowledge-items` stands for the folder you cloned into. The same
files are on npm (`npm install knowledge-items`, see "The library"), where
the folder is `node_modules/knowledge-items`.

## A first item, step by step

This tries the command line on a new folder, so a real store is not
touched. `/path/to/ki-demo` is any folder that does not exist yet. Run it in
a project folder: a new item gets the project's name as its tag. Here that
folder is called `my-project` and has no `package.json`.

```bash
ki() { node /path/to/knowledge-items/dist/cli.js "$@"; }
export KI_HOME=/path/to/ki-demo
ki list
```

```text
No knowledge items yet. The store folder /path/to/ki-demo does not exist; the first create makes it, if that folder can be made.
```

Add an item: write its text in a Markdown file, then create the item.

```bash
printf '# Database choice\n\nWe use PostgreSQL: it has the JSON support we need.\n' > decision.md
ki create database-choice --summary "Which database we use, and why" --artifact decision.md
ki list
```

```text
Created or updated knowledge item: database-choice
database-choice  my-project
  Which database we use, and why
```

The store folder now exists and holds one folder, `database-choice`. Read
the item, then check it:

```bash
ki read database-choice
ki validate
```

````text
# database-choice

Summary: Which database we use, and why
Project: my-project
Created: 2026-12-21T17:23:23.012Z
Updated: 2026-12-21T17:23:23.012Z

## Artifacts

### decision.md

```
# Database choice

We use PostgreSQL: it has the JSON support we need.

```

database-choice: ok
````

## Approving an item

An item that an agent wrote is advice, not fact, until a person has read
it. When you have read it and it is right, approve it. Run this yourself, in a
terminal: `approve` asks you to type the item's slug, and it refuses to run
when its input or output is not a terminal, as when a script or a CI job runs
it. No option turns that off. This stops accidents and runs that nobody is
watching; it does not stop an agent that has a shell, as tools such as
`script`, `expect` or tmux give a program a terminal. See "Approval is a
label, not a lock" below.

```bash
ki approve database-choice --status human-approved --by "Sam"
```

```text
Type the slug "database-choice" to set its approval to human-approved: database-choice
Approval of database-choice is now human-approved.
```

`ki read database-choice` then shows the line
`Approval: human-approved by Sam`. The labels are:

- `human-approved`: a person read it and it can be relied on.
- `draft`: nobody has checked it yet. An item with no label is not
  approved either.
- `rejected`: a person read it and it is wrong or of no use. It is still
  listed and read; delete it if you do not want to keep it.

The label is a field in `metadata.json`. This package hides or blocks no
item because of it. A program that reads items, such as an agent toolbox,
can choose to trust only `human-approved` ones. An approval is for the text
that was read: when the summary or an artifact changes later, the item is a
`draft` again. The MCP server offers no approve tool unless you start it with
`--allow-approve`: see "Approval is a label, not a lock" below.

### Approving in your editor

If you would rather read the item and decide in your own editor than answer
a prompt, use `review`:

```bash
ki review database-choice --by "Sam"
```

It writes a review file in a new private temp folder (readable only by you,
never inside the store) and opens it in your editor. The file starts with
the decision block, then shows the item: its slug, approval status, project,
tags, `updatedAt` and whether its files match `contentHash`, its summary, the
list of its artifacts, and their text up to 64 KB in all. Artifacts past
that are named as left out; read them with `ki read`.

```text
decision: pending
note:
```

Change `pending` to `approve` or `reject`, write a note if you like, save the
file and close the editor. Letter case and spaces around the words do not
matter. Only these two lines, above the item, are read: editing the summary
or the artifacts in the file changes nothing in the store, and a line in an
artifact that says `decision:` is never taken as yours.

- `approve` sets `human-approved`, exactly as `approve` does: it records the
  hash of the content you read as `approvedHash` and holds the item's lock.
- `reject` sets `rejected`.
- `pending`, an empty decision, or a file you did not change changes
  nothing, and the command says so.
- Any other value is refused with the allowed values, and nothing changes.
- The note is stored as `approval.note`; `ki read` shows it.

`approve` and `reject` are refused when the item changed after the file was
written (another write, or another approval), and when its files do not
match `contentHash`. The temp folder is removed afterwards, also when the
command fails or is stopped with Ctrl-C, `SIGTERM` or `SIGHUP`. A forced
stop (`SIGKILL`) or a power cut can leave it in your system's temp folder,
readable only by you.

The editor is `$VISUAL`, else `$EDITOR`, else the system's default app for
the file (`open` on macOS, `xdg-open` on Linux, `start` on Windows). The
command waits until the editor closes. A window editor returns at once
unless you give it its wait flag, so set it with that flag, for example
`EDITOR="code --wait"` or `EDITOR="subl -w"`. The system's default app cannot
be waited for: the command then asks you to save the file and press Enter.

`review` follows the same rule as `approve`: it runs only when its input and
its output are a terminal, and no option turns that off. Like `approve`, this
stops accidents and runs that nobody is watching, not a determined agent with
shell access. It is a label, not a lock. The MCP server has no review tool.

## Looking at the files

```bash
ki open
ki open database-choice
```

The first opens the whole store folder, the second the folder of one item,
with its `metadata.json` and its `artifacts`. The editor is found as for
`review`: `$VISUAL`, else `$EDITOR`, else the system's default app, which for
a folder is the file manager. To see them in VS Code, set
`VISUAL="code --wait"`; the command then waits until you close the window.
Set an editor that can open a folder.

These are the real files, not a copy. After you change a summary or an
artifact by hand, the item no longer matches its `contentHash` and is marked
as changed outside knowledge-items; `ki validate` names such items. To change
an item use `create`, and to approve one use `review` or `approve`.

## Deleting an item

There is no delete command. An item is a folder, so delete the folder. Do
it when no agent is writing to the item.

```bash
rm -r "$KI_HOME/database-choice"
ki list
```

`list` now prints nothing: the store folder is there, and it is empty. To
delete every item, delete the whole store folder (`~/.knowledge-items` when
`KI_HOME` is not set):

```bash
rm -r "$KI_HOME"
```

## Connect it as an MCP server

The [guided setup](#set-it-up-with-an-ai-assistant) can do this step for you.

The server speaks MCP over stdio. It offers three tools: `list_knowledge_items`,
`read_knowledge_item` and `create_knowledge_item`. A fourth,
`approve_knowledge_item`, is offered only when the server is started with
`--allow-approve` (add it to `args`). Without it, a model cannot set an
item to `human-approved` through the server; a call to the tool is refused.

- `list_knowledge_items` returns one page as JSON:
  `{ "items": [...], "total": 120, "nextOffset": 50 }`. Its options:
  `projectName`, `query` (words to look for in the slug, tags and summary;
  the best matches come first), `tags` (every one must be on the item),
  `limit` (1 to 200, default 50), `offset` (pass `nextOffset` to get the
  next page; it is `null` on the last) and `includeSuperseded`. An entry with
  `"approvalStale": true` was approved, but its content changed since: it is
  not approved.
- `read_knowledge_item` shows `Superseded by: <slug>` on an item another one
  replaced, and marks an approval the content has outgrown as stale.
- `create_knowledge_item` takes `supersedes`, a list of the slugs this item
  replaces. When a new item looks like items already in the store, it is still
  created, and a second text names them, so the model can update one of them
  instead or mark the new one as superseding them.

Every client needs the same three things:

| Setting   | Value                                                         |
| --------- | ------------------------------------------------------------- |
| `command` | `node`                                                        |
| `args`    | `["/path/to/knowledge-items/dist/mcp-server.js"]`             |
| `env`     | optional: `{ "KI_HOME": "/path/to/your/store" }`              |

Leave `env` out to use `~/.knowledge-items`.

The server's texts never show the store folder's path, which holds your home
folder's name: they say "the store folder (KI_HOME)". The command line shows
the path.

Size limits of the server: a summary of at most 2,000 characters, each
artifact at most 256 KB, and a whole request under 10 MB. The first two are
refused with a plain error. A request over 10 MB cannot be answered: the
server writes one line to stderr and exits, and the client must start it
again.

### Claude Code

```bash
claude mcp add --scope user knowledge-items -- node /path/to/knowledge-items/dist/mcp-server.js
```

With another store folder:

```bash
claude mcp add --scope user --env KI_HOME=/path/to/your/store --transport stdio knowledge-items -- node /path/to/knowledge-items/dist/mcp-server.js
```

### Gemini CLI

```bash
gemini mcp add --scope user knowledge-items node /path/to/knowledge-items/dist/mcp-server.js
```

With another store folder, add `-e KI_HOME=/path/to/your/store` before the
name.

### Codex

```bash
codex mcp add knowledge-items -- node /path/to/knowledge-items/dist/mcp-server.js
```

With another store folder, add `--env KI_HOME=/path/to/your/store` before the
`--`.

### Cursor

Add the entry to `~/.cursor/mcp.json` (every project) or `.cursor/mcp.json`
(one project):

```json
{
  "mcpServers": {
    "knowledge-items": {
      "type": "stdio",
      "command": "node",
      "args": ["/path/to/knowledge-items/dist/mcp-server.js"]
    }
  }
}
```

### A local-model runner

A runner that speaks MCP uses the same entry as any other client (next
section). A runner that does not can call the command line and read JSON:

```bash
node /path/to/knowledge-items/dist/cli.js list --project my-project --json
node /path/to/knowledge-items/dist/cli.js read database-choice --json
```

A runner can also read the store folder directly. The format is plain files;
see [`spec/format-v1.md`](./spec/format-v1.md).

### Any other stdio MCP client

Most clients take a JSON entry of this shape. Where the entry goes is up to the
client; see its own documentation.

```json
{
  "mcpServers": {
    "knowledge-items": {
      "command": "node",
      "args": ["/path/to/knowledge-items/dist/mcp-server.js"],
      "env": { "KI_HOME": "/path/to/your/store" }
    }
  }
}
```

## Approval is a label, not a lock

Two doors to `human-approved` are narrowed by default:

- The MCP server has no approve tool unless you start it with
  `--allow-approve`. Leave that flag out of every client a model drives. An
  agent that only has the MCP tools cannot approve.
- The command line's `approve` runs only when both its input and its output
  are a terminal, and only after you type the slug. `review` has the same
  terminal rule and waits for your editor. There is no flag to get round
  either. This stops accidents, scripts and CI jobs. It does not stop a
  determined agent with shell access: `script`, `expect` or tmux give a
  program a terminal, the agent can type the slug, and it can set `EDITOR`
  to a program that writes the decision.

The setup guide and `AGENTS.md` tell assistants not to approve items; that is
an instruction, not a safeguard.

The limit that remains: anything that can write the store folder can edit
its files, `metadata.json` included, and so can write `human-approved` by
hand. No local tool can prevent that, and neither does this one; the
library's `setApproval` also does what its caller says. What this package
does is make such edits visible. Every write stores `contentHash`, a hash of
the summary and the artifacts, and an approval stores the hash it approved
as `approvedHash`. When an item's content no longer matches what was
approved, `read` and `list` report it as `approvalStale` and do not treat it
as approved, and `validate` says so. A file changed without a matching
`contentHash` (a hand edit, another program that writes the store, or an
update that was cut short) does not make the item unreadable: `read` returns
it as it is on disk, marked `integrity: "mismatch"`, never approved, with one
warning line; `list` marks it too. `validate` reports it with the saved
version to restore, `approve` refuses it, and saving the item again (`create`
with the same slug) records the content as it now is.

An approval is for the text that was approved. When a later `create` changes
the summary or an artifact of an approved item, the item goes back to
`draft`. Saving the same text again keeps the approval.

An approval and an update of the same item take turns: every write holds the
item's lock (a folder `.lock-<slug>` in the store, gone when the write is
done). So an approval that was reported as done is not undone by an update
that started before it. A lock left by a process of this machine that is
gone is removed by the next write. Any other lock that is still there after
10 seconds makes the write fail with a message that names the lock folder;
delete that folder only if no other program is writing the item.

## The command line

`npm install -g knowledge-items` (or `npm install -g .` in a clone) makes
`knowledge-items` a command in any folder: write it where the lines below say
`node dist/cli.js`. In a project that depends on the package, run it with
`npx knowledge-items`. `--help` ends with the setup guide for an AI assistant:
its path on your computer and its web address.

```bash
cd /path/to/knowledge-items
node dist/cli.js list [--query <words>] [--tag <tag>]... [--project <name>] [--limit <n>] [--offset <n>] [--include-superseded] [--json]
node dist/cli.js read <slug> [--json]
node dist/cli.js open [<slug>] [--json]
node dist/cli.js create <slug> --summary "..." [--project <name>] --artifact notes.md [--tag <tag>] [--supersedes <slug>]... [--json]
node dist/cli.js approve <slug> --status human-approved [--by <who>] [--json]
node dist/cli.js review <slug> [--by <who>] [--json]
node dist/cli.js history <slug> [--json]
node dist/cli.js restore <slug> <version> [--json]
node dist/cli.js validate [<slug>] [--stale-days <n>] [--json]
node dist/cli.js --help
```

- `list` prints 50 items at a time (`--limit` up to 200). When there are
  more, a line on stderr says which `--offset` gives the next page; with
  `--json` it prints `{ "items", "total", "nextOffset" }`. `--query` looks
  for its words, in any letter case, in the slug, the tags and the summary,
  and lists the best matches first: a word in the slug counts 3, in a tag 2,
  in the summary 1; on a tie the item updated last comes first. `--tag`
  keeps only items with every tag you give. Items another item supersedes
  are left out unless you add `--include-superseded`, but only when the
  superseder is in the same list and not in a supersedes cycle, and, for a
  human-approved item, when the superseder is itself human-approved and
  unchanged. Otherwise both are listed, and a line on stderr names the items
  listed although superseded.
  At a terminal, `list` shows each item on two lines, with the summary cut to
  the width of the window, and a long list opens in `$PAGER`, else `less`
  (`PAGER=` turns that off, `NO_COLOR=1` the colors). In a pipe or a file it
  is one line per item, with a tab between slug, project and whole summary.
- `open` opens the store folder in your editor, or one item's folder when you
  give its slug, to look through `metadata.json` and the artifacts by hand;
  see "Looking at the files" below. With `--json` it prints `{ "path" }`.
- `review` approves or rejects an item by a decision line you edit in your
  editor; see "Approving in your editor" above. With `--json` it prints
  `{ "slug", "decision", "fileChanged", "status" }`; `status` only when the
  approval was changed.
- `create` of a new item that looks like existing ones (half or more of the
  words of their slugs and summaries are shared) still creates it, and says
  on stderr which items it looks like.
- `history` lists the versions an item kept: before each update, the item as
  it was is saved in its `.history` folder, and the last five are kept.
  `restore` puts one back. The item's approval becomes `draft`, and the item
  as it was before the restore is saved first, so a restore can be undone.
- `read` of an item whose files do not match `contentHash` still prints it,
  with one line: `Warning: changed outside knowledge-items, or an update was
  cut short; run validate; "knowledge-items restore <slug> <version>" brings
  back the last good version (validate names it).` `list` names such items
  in one line on stderr, and `--json` marks them `"integrity": "mismatch"`.
- `validate` exits 1 on an error. Besides the format, it reports files that
  do not match `contentHash` (an update that was stopped half-way, or a hand
  edit). It warns about a `human-approved` item with no `contentHash` or
  `approvedHash` (approve it again to bind the approval to its content), and
  about `supersedes` that names a slug twice, a slug not in the store, or
  forms a cycle. It gives advice that breaks nothing: an item written before content
  hashes (save it again), an approval the content has outgrown, an item not
  updated in 180 days (`--stale-days` to change), and pairs of items that look
  alike.

`create` on a slug that exists updates it and keeps every field and artifact
you did not name, its project tag included. A new item, or one that has no
project yet, gets one: the `name` in the nearest `package.json`, starting in
the folder you run the command in and going up, else the name of that
folder. A `--project` you type is written as given, also over a project the
item has. The MCP server works the name out the same way, from the folder
the client names, else the folder it runs in, and takes no project name
from the caller. The home folder is not a project, as its name is often
your user name: a command run there, or a server started there by a client
that names no folder, gives a new item no project tag. A `package.json` in
the home folder is not looked at either. A project folder in the home
folder keeps its own name. Exit code 0 means done, 1 means the call failed, 2 means the
command line was wrong.

## The library

Add it to a project from npm:

```bash
npm install knowledge-items
```

Or, as an alternative, straight from GitHub at a release tag:

```bash
npm install github:bronz3beard/knowledge-items#v1.0.0
```

```js
import { KiService } from 'knowledge-items';

const items = new KiService(); // the store in KI_HOME, read at each call, or pass { home: '/abs/path' }

await items.upsertKnowledgeItem({
  slug: 'database-choice',
  summary: 'Which database the project uses, and why',
  projectName: 'my-project',
  artifacts: [{ name: 'decision.md', content: '# Database choice\n...' }],
});
await items.setApproval('database-choice', 'human-approved', 'project-lead');
// Only when the item is still what the person read; review uses it:
// await items.setApprovalIfUnchanged({ slug, status, by, note, seen: { contentHash, updatedAt } });

await items.listKnowledgeItems({ projectName: 'my-project' });
await items.listKnowledgeItemsReport({ query: 'database', tags: ['architecture'], limit: 20 }); // { items, total, nextOffset, skipped }
await items.readKnowledgeItem('database-choice'); // approvalStale and supersededBy when they apply
await items.listHistory('database-choice');
await items.restoreKnowledgeItem('database-choice', '2026-12-21T17-23-23-012Z');
await items.validateKnowledgeItem('database-choice', { staleDays: 90 }); // { ok, errors, warnings, advice }
```

A create gives back `similar`, the slugs of items that look like the new one,
when there are any. The library does not ask who calls `setApproval`: the
command line and the MCP server decide that.

Making a `KiService` never fails on `KI_HOME`. A call does: when `KI_HOME` is
not an absolute path, it throws a `KiHomeError`. If your program works without
items, catch that one and go on:

```js
import { KiHomeError } from 'knowledge-items';

const found = await items.readKnowledgeItem('database-choice').catch((error) => {
  if (error instanceof KiHomeError) return null; // KI_HOME is wrong: no items
  throw error;
});
```

To move items from an older folder into the store, name the folder yourself:

```js
import { copyItemsFromRoots, formatCopyReport } from 'knowledge-items';

const report = await copyItemsFromRoots({ roots: ['/path/to/an/old/folder'] });
console.error(formatCopyReport(report));
```

It copies items the store does not have yet, never overwrites one, and leaves
the old folder as it is. When both places hold an item with different files,
the report says which is newer: `storeNewer` lists the ones you changed in the
store after copying (nothing to do), `conflicts` the ones where the old copy is
newer, as old, or has no date (compare them yourself). It also removes temp
folders a stopped copy left in the store, once they are 10 minutes old, and
lists them in `removedTemps`.

## Running the checks

The package needs Node 26 or later (`.nvmrc` holds `26`). The tests run on
Node's built-in test runner, `node --test`. There is no vitest and no jest: a
tool that looks for either finds nothing to run. Use the npm scripts:

| Command            | What it does                                                                                                                                                                            |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`         | Compiles `src/` and `test/` into `.test-build/` and runs every test with `node --test`.                                                                                                 |
| `npm run lint`     | ESLint with typescript-eslint (recommended and type-checked rules) on `src/`, `test/` and `scripts/` (`eslint.config.mjs`). Any warning fails it.                                       |
| `npm run coverage` | The tests again, with Node's built-in coverage (`--experimental-test-coverage`) of `src/`. Fails below 95% of lines, 90% of branches or 88% of functions.                               |
| `npm run verify`   | The one command for everything: compiles, checks that `dist/` is what the sources compile to, lints, runs the tests with the coverage thresholds, and scans for secrets and home paths. |

```bash
npm ci
npm run verify
```

CI (`.github/workflows/ci.yml`) runs `npm ci` and then `npm run verify` on
every push and pull request, on ubuntu-latest, with the Node
version in `.nvmrc` (26). See [`AUDIT.md`](./AUDIT.md) for what each step
checks and what its output looks like.

## Releases

release-please (`.github/workflows/release-please.yml`) opens a release pull
request from the Conventional Commits on `main`. Merging it bumps the version
in `package.json` and `package-lock.json`, writes the `CHANGELOG.md` entry,
tags the release and creates the GitHub release. The code reads its version
from `package.json` at run time, so `dist/` needs no rebuild for a release.

The repository needs one setting: Settings, Actions, General, "Allow GitHub
Actions to create and approve pull requests".

Merging a release pull request also publishes that release to npm: the
workflow's `publish` job checks out the release tag, runs `npm ci` and
`npm run verify`, and runs `npm publish`. It uses npm's trusted publishing:
npm accepts a short-lived token that GitHub gives this workflow, so no npm
token is stored in the repository. Trusted publishing needs npm 11.5.1 or
later; the Node 26 that `.nvmrc` names comes with a newer one, and the job
checks.

Trusted publishing is set up once, after the first publish by hand: on
npmjs.com, open the `knowledge-items` package, then Settings, then Trusted
publishing, then GitHub Actions. Enter the owner `bronz3beard`, the
repository `knowledge-items` and the workflow file `release-please.yml`.
Until that is done, the `publish` job fails and nothing is published.

A pull request that the workflow opens with its own `GITHUB_TOKEN` starts no
other workflow, so CI does not run on the release pull request. Two ways
round it:

- Add an optional repository secret `RELEASE_PLEASE_TOKEN`: a fine-grained
  personal access token for this repository only, with Contents and Pull
  requests set to read and write. The workflow then opens the release pull
  request with it, and CI runs.
- Without the secret, close the release pull request and open it again; that
  starts CI.

## License

MIT. See [`LICENSE`](./LICENSE).
