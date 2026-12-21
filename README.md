# knowledge-items

A plain-folder store for knowledge items: the decisions, findings and notes
that coding agents write down so the next session can read them. It comes as a
library, a command line and a small MCP server, and it works the same for every
editor and every model.

- No network, no telemetry, no keys. It reads and writes one folder.
- Node 22.5 or later. One direct runtime dependency, the MCP SDK, used only by
  the MCP server. With what the SDK needs, `npm ci --omit=dev` installs 95 packages.
  The library and the command line use none of them.
- The format is written down: [`spec/format-v1.md`](./spec/format-v1.md).
- How it is built: [`ARCHITECTURE.md`](./ARCHITECTURE.md). How to check it:
  [`AUDIT.md`](./AUDIT.md).

## The store

One folder holds every item. It is the folder named by the `KI_HOME`
environment variable (an absolute path), or `~/.knowledge-items` when `KI_HOME`
is not set.

```text
~/.knowledge-items/
  database-choice/            the slug: the item's name
    metadata.json             summary, project, dates, tags, approval
    artifacts/
      decision.md             the item's text, as Markdown
```

A slug must match `^[a-z0-9][a-z0-9-]{0,99}$`: lowercase letters, digits and
hyphens. Anything else is refused.

## Set it up

```bash
git clone https://github.com/zenithfoundry/knowledge-items.git
cd knowledge-items
npm ci --omit=dev
```

The compiled files are already in `dist/`, so there is no build step. Below,
`/path/to/knowledge-items` stands for the folder you cloned into.

## Connect it as an MCP server

The server speaks MCP over stdio. It offers four tools: `list_knowledge_items`,
`read_knowledge_item`, `create_knowledge_item` and `approve_knowledge_item`.

Every client needs the same three things:

| Setting   | Value                                                         |
| --------- | ------------------------------------------------------------- |
| `command` | `node`                                                        |
| `args`    | `["/path/to/knowledge-items/dist/mcp-server.js"]`             |
| `env`     | optional: `{ "KI_HOME": "/path/to/your/store" }`              |

Leave `env` out to use `~/.knowledge-items`.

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

Anyone who can call this package can set an item to `human-approved`: an
agent through the MCP tool, a script through the command line. The package
does not check who is calling. An update also keeps the approval: when the
summary or the artifacts of an approved item change, it stays approved. If
`human-approved` must mean that a person looked at this exact text, the caller
has to make sure of it: keep the approve tool away from agents, or set the
item back to `draft` after a change.

An approval and an update of the same item take turns: every write holds the
item's lock (a folder `.lock-<slug>` in the store, gone when the write is
done). So an approval that was reported as done is not undone by an update
that started before it. A write that cannot get the lock within 10 seconds
fails with a message that says another process is writing the item.

## The command line

```bash
cd /path/to/knowledge-items
node dist/cli.js list [--project <name>] [--json]
node dist/cli.js read <slug> [--json]
node dist/cli.js create <slug> --summary "..." --project <name> --artifact notes.md [--tag <tag>] [--json]
node dist/cli.js approve <slug> --status human-approved [--by <who>] [--json]
node dist/cli.js validate [<slug>] [--json]
node dist/cli.js --help
```

`create` on a slug that exists updates it and keeps every field and artifact
you did not name. Exit code 0 means done, 1 means the call failed, 2 means the
command line was wrong.

## The library

Add it to a project as a git dependency. Nothing is published to the npm
registry.

```bash
npm install github:zenithfoundry/knowledge-items#v1.0.0
```

```js
import { KiService } from 'knowledge-items';

const items = new KiService(); // the store in KI_HOME, or pass { home: '/abs/path' }

await items.upsertKnowledgeItem({
  slug: 'database-choice',
  summary: 'Which database the project uses, and why',
  projectName: 'my-project',
  artifacts: [{ name: 'decision.md', content: '# Database choice\n...' }],
});
await items.setApproval('database-choice', 'human-approved', 'project-lead');

await items.listKnowledgeItems('my-project');
await items.readKnowledgeItem('database-choice');
await items.validateKnowledgeItem('database-choice');
```

To move items from an older folder into the store, name the folder yourself:

```js
import { copyItemsFromRoots, formatCopyReport } from 'knowledge-items';

const report = await copyItemsFromRoots({ roots: ['/path/to/an/old/folder'] });
console.error(formatCopyReport(report));
```

It copies items the store does not have yet, never overwrites one, and leaves
the old folder as it is.

## Check it

```bash
npm ci
npm run verify
```

See [`AUDIT.md`](./AUDIT.md) for what that checks.

## License

MIT. See [`LICENSE`](./LICENSE).
