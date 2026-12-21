// The item format as code: the names and limits of format v1, the shapes of an item and of each call's input and
// result, and the one error type whose message is shown to the caller as it is.
import type { LockOptions } from './lock.js';

/** A slug is the item's folder name. */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;
export const APPROVAL_STATUSES = ['draft', 'human-approved', 'rejected'] as const;
export const REQUIRED_FIELDS = ['summary', 'createdAt', 'updatedAt'] as const;
/** What a strict outside reader accepts: larger files, or more Markdown artifacts, make it refuse the item. */
export const READER_MAX_FILE_BYTES = 256 * 1024;
export const READER_MAX_ARTIFACTS = 50;
/** Temp files and folders in the store root start with this. */
export const TEMP_PREFIX = '.tmp-';
/** Old copies that a failed update could not put back: `.kept.<slug>.<id>` in the store root. A dot is not in any slug. */
export const KEPT_PREFIX = '.kept.';

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export interface KiApproval {
  status: ApprovalStatus;
  timestamp?: string;
  by?: string;
}

/** metadata.json. Fields this library does not know are kept as they are. */
export interface KiMetadata {
  /** Short summary of the item. */
  summary: string;
  /** ISO 8601 time the item was created. */
  createdAt: string;
  /** ISO 8601 time the item was last changed. */
  updatedAt: string;
  /** Where the knowledge came from: conversation ids or URLs. */
  references?: string[];
  /** An optional tag: the project the item was written in. It never hides the item. */
  projectName?: string;
  tags?: string[];
  approval?: KiApproval;
  [field: string]: unknown;
}

export interface KiArtifact {
  name: string;
  content: string;
}

export interface KnowledgeItem {
  slug: string;
  metadata: KiMetadata;
  artifacts: KiArtifact[];
}

export interface UpsertKiInput {
  slug: string;
  summary: string;
  artifacts: KiArtifact[];
  /** Written as given: it replaces the project the item has. */
  projectName?: string;
  /** Written only when the item has no project yet (a new item, or an older one without). */
  defaultProjectName?: string;
  references?: string[];
  tags?: string[];
  approval?: KiApproval;
}

export interface KiListEntry {
  slug: string;
  /** Not set when metadata.json holds no summary text. */
  summary?: string;
  projectName?: string;
}

export interface KiListReport {
  items: KiListEntry[];
  /** Folders in the store that are not listed because they are not complete, readable items. `validate` says why. */
  skipped: string[];
}

export interface MetadataCheck {
  errors: string[];
  warnings: string[];
}

export interface KiValidation extends MetadataCheck {
  slug: string;
  ok: boolean;
}

export interface KiServiceOptions {
  /** The store folder. Default: `resolveKiHome()`. */
  home?: string;
  /** The clock, for tests. */
  now?: () => Date;
  /** How long a write waits for the item's lock. For tests and slow disks. */
  lock?: LockOptions;
  /** The key that tells two artifact names are one file, for tests. */
  artifactNameKey?: (name: string) => string;
}

/**
 * The options of one KiService with every default filled in. The functions that do a write get it as their first
 * argument, the way a method gets `this`. Internal: not exported from the package.
 */
export interface StoreContext {
  readonly home: string;
  readonly now: () => Date;
  readonly nameKey: (name: string) => string;
  readonly lock: LockOptions;
}

/** An error whose message is meant to be shown to the caller as it is. */
export class KiError extends Error {
  override name = 'KiError';
}
