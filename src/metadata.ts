// Checking values: what a caller gives a write, and what metadata.json holds. Nothing here touches the disk.
import { HASH_PATTERN } from './content.js';
import { assertArtifactName, assertSlug, isValidSlug } from './paths.js';
import { quoted } from './text.js';
import {
  APPROVAL_STATUSES,
  KiError,
  MAX_LIST_LIMIT,
  type ApprovalStatus,
  type KiApproval,
  type KiListOptions,
  type KiValidateOptions,
  type MetadataCheck,
  type UpsertKiInput,
} from './types.js';

/** A plain object: not null, not an array. JSON objects from disk and call inputs are checked with it. */
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');
const isIsoTime = (value: unknown): boolean => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value) && !Number.isNaN(Date.parse(value));

/** JSON text, with or without a byte order mark in front. */
export const parseJson = (text: string): unknown => JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** One sentence per problem a write would leave in metadata.json, each with the way out. */
export function refusal(o: { slug: string; problems: string[]; call: 'update' | 'approve' }): string {
  const edit = `edit ${o.slug}/metadata.json`;
  const sentences = o.problems.map((problem) => {
    const field = problem.split(/[ .]/)[0] ?? '';
    let wayOut: string | undefined;
    if (['projectName', 'references', 'tags', 'supersedes'].includes(field)) wayOut = o.call === 'update' ? `give ${field} in the update` : `give ${field} in an update first`;
    else if (field === 'approval') wayOut = 'run approve for this item first';
    else if (o.call === 'approve') wayOut = 'update the item first (create with the same slug)';
    return `${problem}: ${wayOut === undefined ? edit : `${wayOut}, or ${edit}`}.`;
  });
  return `"${o.slug}" was not changed, because its metadata.json holds values this call does not replace. ${sentences.join(' ')}`;
}

/** The approval record as it is stored: status, by, timestamp and note only, each of the right type. */
export function cleanApproval(approval: unknown): KiApproval {
  if (!isRecord(approval) || !APPROVAL_STATUSES.includes(approval.status as ApprovalStatus)) {
    const shown = quoted(isRecord(approval) ? approval.status : approval);
    throw new KiError(`Not a valid approval status: ${shown}. Use ${APPROVAL_STATUSES.slice(0, -1).join(', ')} or ${APPROVAL_STATUSES.at(-1)}.`);
  }
  for (const field of ['by', 'timestamp', 'note'] as const) {
    if (approval[field] !== undefined && typeof approval[field] !== 'string') throw new KiError(`approval.${field} must be a string.`);
  }
  // An empty "by" means "not given": a reader that wants a name must never see "".
  const by = typeof approval.by === 'string' && approval.by.trim() !== '' ? approval.by : undefined;
  const note = typeof approval.note === 'string' && approval.note.trim() !== '' ? approval.note : undefined;
  return { status: approval.status as ApprovalStatus, by, timestamp: approval.timestamp as string | undefined, ...(note !== undefined ? { note } : {}) };
}

/**
 * Refuses a create or update input that is not well formed, before anything is read or written: a bad slug, a bad
 * artifact name, a name given twice, or two names that `key` says are one file on some disks.
 */
export function checkInput(input: UpsertKiInput, key: (name: string) => string): void {
  if (!isRecord(input)) throw new KiError('The item must be an object with slug, summary and artifacts.');
  assertSlug(input.slug);
  if (typeof input.summary !== 'string') throw new KiError('summary must be a string.');
  if (!Array.isArray(input.artifacts)) throw new KiError('artifacts must be a list of { name, content }.');
  const seen = new Map<string, string>();
  for (const artifact of input.artifacts) {
    if (!isRecord(artifact) || typeof artifact.content !== 'string') throw new KiError('artifacts must be a list of { name, content }.');
    assertArtifactName(artifact.name);
    const twin = seen.get(key(artifact.name));
    if (twin === artifact.name) throw new KiError(`The artifact name ${quoted(artifact.name)} is given twice.`);
    if (twin !== undefined) {
      throw new KiError(
        `The artifact names ${quoted(twin)} and ${quoted(artifact.name)} are the same file on some file systems. Use names that differ in more than letter case or accents.`
      );
    }
    seen.set(key(artifact.name), artifact.name);
  }
  if (input.projectName !== undefined && typeof input.projectName !== 'string') throw new KiError('projectName must be a string.');
  if (input.defaultProjectName !== undefined && typeof input.defaultProjectName !== 'string') throw new KiError('defaultProjectName must be a string.');
  if (input.references !== undefined && !isStringList(input.references)) throw new KiError('references must be a list of strings.');
  if (input.tags !== undefined && !isStringList(input.tags)) throw new KiError('tags must be a list of strings.');
  if (input.supersedes !== undefined) {
    if (!Array.isArray(input.supersedes) || !input.supersedes.every(isValidSlug)) throw new KiError('supersedes must be a list of slugs.');
    if (input.supersedes.includes(input.slug)) throw new KiError('An item cannot supersede itself.');
  }
}

const isWhole = (value: unknown, min: number, max = Infinity): boolean => typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;

/** Refuses list options of the wrong type or out of range, before anything is read. */
export function checkListOptions(options: KiListOptions): void {
  if (!isRecord(options)) throw new KiError('The list options must be an object.');
  if (options.projectName !== undefined && typeof options.projectName !== 'string') throw new KiError('projectName must be a string.');
  if (options.tags !== undefined && !isStringList(options.tags)) throw new KiError('tags must be a list of strings.');
  if (options.query !== undefined && typeof options.query !== 'string') throw new KiError('query must be a string.');
  if (options.limit !== undefined && !isWhole(options.limit, 1, MAX_LIST_LIMIT)) throw new KiError(`limit must be a whole number from 1 to ${MAX_LIST_LIMIT}.`);
  if (options.offset !== undefined && !isWhole(options.offset, 0)) throw new KiError('offset must be a whole number of 0 or more.');
  if (options.includeSuperseded !== undefined && typeof options.includeSuperseded !== 'boolean') throw new KiError('includeSuperseded must be true or false.');
}

/** Refuses validate options out of range. */
export function checkValidateOptions(options: KiValidateOptions): void {
  if (options.staleDays !== undefined && !isWhole(options.staleDays, 1)) throw new KiError('staleDays must be a whole number of 1 or more.');
}

/** Checks a parsed metadata.json against format v1. Errors break the format; warnings hide the item from some readers. */
export function validateMetadata(value: unknown): MetadataCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRecord(value)) return { errors: ['metadata.json must hold a JSON object'], warnings };

  if (value.summary === undefined) errors.push('summary is missing');
  else if (typeof value.summary !== 'string') errors.push('summary must be a string');
  // A creation date is never rewritten, so one in another form is a warning: an error would be one no write can fix.
  if (value.createdAt === undefined) errors.push('createdAt is missing');
  else if (!isIsoTime(value.createdAt)) warnings.push('createdAt is not an ISO 8601 date and time: it is kept as it is');
  if (value.updatedAt === undefined) errors.push('updatedAt is missing');
  else if (!isIsoTime(value.updatedAt)) errors.push('updatedAt must be a date and time in ISO 8601 form');
  if (value.projectName === undefined) warnings.push('projectName is not set: it is an optional tag, but a list filtered by project does not show this item and a strict reader may pass over it. Saving the item again from a project folder sets it');
  else if (typeof value.projectName !== 'string') errors.push('projectName must be a string');
  for (const field of ['references', 'tags'] as const) {
    if (value[field] !== undefined && !isStringList(value[field])) errors.push(`${field} must be a list of strings`);
  }
  if (value.supersedes !== undefined && !(Array.isArray(value.supersedes) && value.supersedes.every(isValidSlug))) errors.push('supersedes must be a list of slugs');
  if (value.contentHash !== undefined && !(typeof value.contentHash === 'string' && HASH_PATTERN.test(value.contentHash))) {
    errors.push('contentHash must be "sha256:" and 64 lowercase hex digits');
  }
  if (value.approval !== undefined) {
    const approval = value.approval;
    if (!isRecord(approval)) errors.push('approval must be an object');
    else {
      if (!APPROVAL_STATUSES.includes(approval.status as ApprovalStatus)) errors.push(`approval.status must be ${APPROVAL_STATUSES.slice(0, -1).join(', ')} or ${APPROVAL_STATUSES.at(-1)}`);
      if (approval.by !== undefined && (typeof approval.by !== 'string' || approval.by === '')) errors.push('approval.by must be a non-empty string');
      if (approval.timestamp !== undefined && typeof approval.timestamp !== 'string') errors.push('approval.timestamp must be a string');
      if (approval.note !== undefined && (typeof approval.note !== 'string' || approval.note === '')) errors.push('approval.note must be a non-empty string');
      if (approval.approvedHash !== undefined && !(typeof approval.approvedHash === 'string' && HASH_PATTERN.test(approval.approvedHash))) {
        errors.push('approval.approvedHash must be "sha256:" and 64 lowercase hex digits');
      }
    }
  }
  return { errors, warnings };
}
