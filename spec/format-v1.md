# Knowledge item format, version 1

A knowledge item is a small piece of saved context: a decision, a finding, a
checklist. It is a folder of plain files, so any program can read it.

## Layout

```text
<store>/
  <slug>/
    metadata.json
    artifacts/
      <name>.md
      ...
    .history/            optional: earlier versions, see "History" below
      <version>/
        metadata.json
        artifacts/...
```

- **The store** is one folder. This package uses the folder named by the
  `KI_HOME` environment variable, or `~/.knowledge-items` when it is not set.
- **The slug** is the item's folder name. It must match
  `^[a-z0-9][a-z0-9-]{0,99}$`: lowercase letters, digits and hyphens, starting
  with a letter or digit, at most 100 characters.
- **An item is a real folder**, never a link. `metadata.json` and each artifact
  are regular files, never links.
- **Artifacts** are the item's text, as Markdown files named `*.md` in
  `artifacts/`. A file with another ending is stored, but a reader may skip it.
  A name is a plain file name: no folder part, no control or invisible
  characters, no space at either end. Two names in one item must differ in
  more than letter case or accent form, because some file systems treat such
  names as one file.
- **Names that start with a dot** in the store root are not items. This package
  uses four kinds: `.tmp-<id>` and `.tmp-<slug>.<id>` while it writes,
  `.lock-<slug>` while one writer has the item, `.clear-<slug>` while the
  lock of a process that is gone is removed, and `.kept.<slug>.<id>` for old copies
  it could not put back after a failed update. Plain files in the store root are not items
  either.

## metadata.json

One JSON object, UTF-8, written with two-space indentation. The JSON Schema is
[`metadata.schema.json`](./metadata.schema.json).

| Field         | Type            | Required | Meaning                                                   |
| ------------- | --------------- | -------- | --------------------------------------------------------- |
| `summary`     | string          | yes      | Short summary of the item.                                |
| `createdAt`   | string          | yes      | When the item was created. Set once. See "Dates" below.   |
| `updatedAt`   | string          | yes      | When the item was last written. See "Dates" below.        |
| `projectName` | string          | no       | An optional tag: the project the item was written in.     |
| `references`  | list of strings | no       | Where the knowledge came from: conversation ids or URLs.  |
| `tags`        | list of strings | no       | Free labels.                                              |
| `approval`    | object          | no       | See below.                                                |
| `contentHash` | string          | no       | `sha256:` and 64 hex digits. See "Content hash" below.    |
| `supersedes`  | list of slugs   | no       | The items this item replaces.                             |
| anything else | any             | no       | Kept as it is by every write. `decision` is one such field. |

`approval`:

| Field       | Type   | Required | Meaning                                         |
| ----------- | ------ | -------- | ----------------------------------------------- |
| `status`    | string | yes      | `draft`, `human-approved` or `rejected`.        |
| `by`        | string | no       | Who set the status. Never an empty string.      |
| `timestamp` | string | no       | When the status was set, ISO 8601.              |
| `approvedHash` | string | no    | Set with `human-approved`: the `contentHash` of what was approved. |
| `note`      | string | no       | Why the status was set, as the person wrote it. Never an empty string. |

Only `human-approved` means a person signed the item off. When `approvedHash`
is set and the item's content no longer matches it, the item is not treated
as approved: this package reports it as `approvalStale` and does not change
the file. An approval without `approvedHash` (written before this field) is
taken as it is.

Setting the approval (this package's `approve` and `review`)
replaces the whole `approval` record with `status`, `by`, `timestamp`, `note`
(from `review` only) and, for `human-approved`, `approvedHash`. Any
other field inside `approval` is not kept. Fields beside `approval` are kept, as in every write.

### Dates

Writers write `createdAt` and `updatedAt` as an ISO 8601 date and time in UTC
with milliseconds, such as `2026-01-02T03:04:05.000Z`. Readers are looser, so
that older items still read: a value is accepted when it starts with a date and
a `T` (`^\d{4}-\d{2}-\d{2}T`) and parses as a date and time, with or without
a time zone. The JSON Schema checks the first half of that; this package's
`validate` checks both.

`createdAt` is set once and never rewritten. An older item whose `createdAt`
is in another form (a bare date, a number) keeps it as it is; `validate`
warns about it and no write is refused because of it.

Here the JSON Schema is stricter than `validate`: the schema rejects such an
older `createdAt` (it must be a string that starts with a date and a `T`),
while `validate` only warns. Use `validate` to decide whether an item can be
read and written; use the schema to check what a writer produces.

`projectName` is an optional tag. Items are shared across all projects, and a
list without a filter shows every item. A list filtered by project does not
show an item without the tag, and a strict reader may pass over it.

## Content hash

`contentHash` lets a reader notice that the files of an item changed after
the last write: by a person, by another program, or by an update that was
stopped half-way. It is optional; readers that do not know it ignore it.

It is `sha256:` followed by the lowercase hex SHA-256 of these bytes:

1. the line `ki-content-v1\n`;
2. a record for the summary, with the label `summary`;
3. for each regular file in `artifacts/`, sorted by the UTF-8 bytes of its
   name: a record with the label `name` holding the file name, then a record
   with the label `content` holding the file's bytes as they are on disk.

A record is `<label> <byte length>\n<bytes>\n`: the label, one space, the
length of the bytes as a decimal number, a line feed, the bytes, and a line
feed. The summary and the names are UTF-8. Links and folders in `artifacts/`
are not part of it. For example, the summary `s` and one artifact `a.md`
holding `A` give the bytes

```text
ki-content-v1
summary 1
s
name 4
a.md
content 1
A
```

each line ending in a line feed.

A writer that changes the summary or an artifact writes the new
`contentHash` in the same `metadata.json`, or removes the field. A writer that
keeps the old value while it changes the content makes this package mark the
item `integrity: "mismatch"`: still readable, but never approved, refused by
approve and reported by validate (see "Rules for writers").

## History

Before this package replaces an item, it copies `metadata.json` and the
artifacts as they were into `<slug>/.history/<version>/`, and keeps the last
five. A version's name is the time it was saved, with `-` for `:` and `.`
(and `-2`, `-3` when two saves share a millisecond). Readers never look
inside an item's folder beyond `metadata.json` and `artifacts/`, so this
folder is invisible to them. Its name starts with a dot, so it cannot be an
artifact or a slug.

## Example

```json
{
  "summary": "Which database the example project uses, and why",
  "createdAt": "2026-01-02T03:04:05.000Z",
  "updatedAt": "2026-02-03T04:05:06.000Z",
  "projectName": "example-project",
  "tags": ["architecture"],
  "approval": {
    "status": "human-approved",
    "by": "project-lead",
    "timestamp": "2026-02-03T04:05:06.000Z"
  },
  "decision": { "answer": "Use PostgreSQL", "by": "owner", "on": "2026-02-03" }
}
```

## Rules for writers

1. **Merge, never rebuild.** To change an item, read `metadata.json`, change
   only the fields you mean to change, and write the whole object back. Keep
   fields you do not know.
2. **Write to a temp name, then rename.** Write a new file under a temp name in
   the store, then rename it over the old one. Build a new item in a temp
   folder, then rename the folder to its slug. A reader then sees a new item
   whole or not at all, and a replaced file old or new. An update places its
   files one by one, so a reader may see part of an update.
3. **Check the slug and every artifact name** before joining them to a path.
4. **Never write a link.**
5. **Keep `contentHash` true.** When you change the summary or an artifact,
   write the new hash or remove the field. With a stale value this package
   still reads the item, but marks it as changed outside it and never treats
   it as approved, until it is saved again.

## Rules for readers

- Pass over anything in the store root that is not a real folder with a valid
  slug and a readable `metadata.json`.
- Do not follow links.
- Ignore fields you do not know, and anything in an item's folder other than
  `metadata.json` and `artifacts/` (such as `.history/`).
- Accept a `metadata.json` that starts with a UTF-8 byte order mark. Writers
  do not write one.
- A reader that hides superseded items hides one only behind a superseder it
  shows, that is not in a `supersedes` cycle, and, for a `human-approved`
  item, that is itself `human-approved` and unchanged. `supersedes` is never
  a reason to lose sight of both items.

## What a strict reader needs

Some readers copy only the items they trust. This is guidance for staying
visible to such a reader, not part of the format. An item needs:

- `summary`, `projectName` and `updatedAt` as strings;
- a valid slug, real folders and regular files;
- Markdown artifacts: at most 50 `.md` files in `artifacts/`;
- small files: `metadata.json` and each `.md` artifact at most 256 KB.

Such a reader refuses the whole item when one of the last two limits is
passed. It treats an item as approved only when `approval.status` is
`human-approved`. This package's `validate` warns about every point in this
list, and the tests in `test/reader-compat.test.ts` hold the package to these
rules.
