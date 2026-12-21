import type { KnowledgeItem } from './types.js';
import { escapeBlock, escapeText as oneLine } from './text.js';

/** A fence of backticks longer than any run of backticks in the content, so the content cannot close it. */
function fenceFor(content: string): string {
  const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  return '`'.repeat(Math.max(3, longest + 1));
}

/** A value on one line: "-" when it is not set, and JSON when a hand-written file holds something that is not text. */
const shown = (value: unknown): string => oneLine(value === undefined || value === null ? '-' : typeof value === 'string' ? value : JSON.stringify(value));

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

/**
 * What a list with no store folder says. The command line names the folder; the MCP tool passes no `home` and says
 * "(KI_HOME)", as its texts never hold the store's path. The folder may not be makeable there.
 */
export const noStoreNote = (home?: string): string =>
  `No knowledge items yet. The store folder ${home === undefined ? '(KI_HOME)' : oneLine(home)} does not exist; the first create makes it, if that folder can be made.`;

/** An item as text for a person or a model: the header lines, the references, then each artifact in a code fence. */
export function formatKnowledgeItem(item: KnowledgeItem): string {
  const { metadata } = item;
  let text = `# ${oneLine(item.slug)}\n\n`;
  text += `Summary: ${shown(metadata.summary)}\n`;
  text += `Project: ${shown(metadata.projectName || 'global')}\n`;
  text += `Created: ${shown(metadata.createdAt)}\n`;
  text += `Updated: ${shown(metadata.updatedAt)}\n`;
  if (metadata.approval?.status) {
    text += `Approval: ${shown(metadata.approval.status)}${metadata.approval.by ? ` by ${shown(metadata.approval.by)}` : ''}\n`;
  }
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
