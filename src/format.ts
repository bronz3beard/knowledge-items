import type { KnowledgeItem } from './types.js';
import { escapeBlock, escapeText as oneLine } from './text.js';

/** A fence of backticks longer than any run of backticks in the content, so the content cannot close it. */
function fenceFor(content: string): string {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** A value on one line: "-" when it is not set, and JSON when a hand-written file holds something that is not text. */
export const shown = (value: unknown): string => oneLine(value === undefined || value === null ? '-' : typeof value === 'string' ? value : JSON.stringify(value));

/**
 * One line when a list passed over folders that are not items; undefined when it passed over none. The package is
 * not on PATH and the MCP server has no validate tool, so the line names the command line, and for `mcp` it says
 * that a person runs it.
 */
export function skippedNote(skipped: readonly string[], reader: 'cli' | 'mcp'): string | undefined {
  if (skipped.length === 0) return undefined;
  const what =
    skipped.length === 1
      ? '1 folder in the store is not a complete item, so it is not listed.'
      : `${skipped.length} folders in the store are not complete items, so they are not listed.`;
  const command = 'the validate command of the knowledge-items command line';
  return reader === 'cli' ? `${what} Run ${command} to see why.` : `${what} A person can see why by running ${command}.`;
}

/** What a create that looks like existing items says: their slugs, and what to consider instead. */
export const similarNote = (similar: readonly string[], reader: 'cli' | 'mcp'): string =>
  `Similar items already in the store: ${similar.map(oneLine).join(', ')}. Consider updating one of them instead, or marking this item as superseding them (${reader === 'cli' ? '--supersedes' : 'supersedes'}).`;

/**
 * What a list with no store folder says. The command line names the folder; the MCP tool passes no `home` and says
 * "(KI_HOME)", as its texts never hold the store's path. The folder may not be makeable there.
 */
export const noStoreNote = (home?: string): string =>
  `No knowledge items yet. The store folder ${home === undefined ? '(KI_HOME)' : oneLine(home)} does not exist; the first create makes it, if that folder can be made.`;

/** What a list says about items it shows although another item supersedes them; undefined when there are none. */
export function supersededNote(entries: ReadonlyArray<{ slug: string; supersededBy?: readonly string[] }>): string | undefined {
  const kept = entries.filter((entry) => entry.supersededBy !== undefined && entry.supersededBy.length > 0);
  if (kept.length === 0) return undefined;
  const names = kept.map((entry) => `${oneLine(entry.slug)} (by ${(entry.supersededBy ?? []).map(oneLine).join(', ')})`).join(', ');
  return `Listed although superseded: ${names}. A superseder hides an item only when it is in the same list, is not in a supersedes cycle, and, for an approved item, is approved and unchanged itself.`;
}

/** The command line's name for itself in the texts. */
const COMMAND = 'knowledge-items';

/** The one line that a read of an item marked `integrity: 'mismatch'` shows. */
export const mismatchWarning = (slug: string): string =>
  `Warning: changed outside knowledge-items, or an update was cut short; run validate; "${COMMAND} restore ${oneLine(slug)} <version>" brings back the last good version (validate names it).`;

/** What a list says when items on its page are marked `integrity: 'mismatch'`; undefined when none are. */
export function mismatchNote(slugs: readonly string[], reader: 'cli' | 'mcp'): string | undefined {
  if (slugs.length === 0) return undefined;
  const what = `${slugs.length === 1 ? '1 item was' : `${slugs.length} items were`} changed outside knowledge-items, or an update was cut short: ${slugs.map(oneLine).join(', ')}.`;
  return reader === 'cli' ? `${what} Run validate.` : `${what} A person can check it with the validate command of the ${COMMAND} command line.`;
}

/** An item as text for a person or a model: the header lines, the references, then each artifact in a code fence. */
export function formatKnowledgeItem(item: KnowledgeItem): string {
  const { metadata } = item;
  let text = `# ${oneLine(item.slug)}\n\n`;
  text += `Summary: ${shown(metadata.summary)}\n`;
  text += `Project: ${shown(metadata.projectName || 'global')}\n`;
  text += `Created: ${shown(metadata.createdAt)}\n`;
  text += `Updated: ${shown(metadata.updatedAt)}\n`;
  if (metadata.approval?.status) {
    const stale = item.approvalStale ? ' (stale: the content changed after it was approved, so it is not approved)' : '';
    text += `Approval: ${shown(metadata.approval.status)}${metadata.approval.by ? ` by ${shown(metadata.approval.by)}` : ''}${stale}\n`;
    if (metadata.approval.note) text += `Approval note: ${shown(metadata.approval.note)}\n`;
  }
  if (item.supersededBy !== undefined && item.supersededBy.length > 0) text += `Superseded by: ${item.supersededBy.map(shown).join(', ')}\n`;
  if (item.integrity === 'mismatch') text += `${mismatchWarning(item.slug)}\n`;
  text += '\n';
  if (Array.isArray(metadata.references) && metadata.references.length > 0) {
    text += `## References\n${metadata.references.map((r) => `- ${shown(r)}`).join('\n')}\n\n`;
  }
  text += '## Artifacts\n\n';
  for (const artifact of item.artifacts) {
    // Hidden characters in the text are shown escaped; the fence is longer than any run of backticks in it.
    const content = escapeBlock(artifact.content);
    const fence = fenceFor(content);
    text += `### ${oneLine(artifact.name)}\n\n${fence}\n${content}\n${fence}\n\n`;
  }
  return text;
}
