// The item format as code: the names and limits of format v1, the shapes of an item and of each call's input and
// result, and the error type whose message is shown to the caller as it is (with its kind for a bad KI_HOME).
import type { LockOptions } from './lock.js';

/**
 * A slug is the item's folder name: lowercase letters, digits and hyphens, starting with a letter or digit, at most
 * 100 characters. No dot is allowed, so a temp entry, a lock or kept copies (all dot names) can never be an item.
 */
export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,99}$/;
/**
 * The approval labels, in this order. `draft`: nobody has checked it. `human-approved`: a person read it and it can
 * be relied on. `rejected`: a person read it and it is wrong or of no use. The package hides or blocks nothing by it.
 */
export const APPROVAL_STATUSES = ['draft', 'human-approved', 'rejected'] as const;
/** The fields every metadata.json must have. The JSON Schema in spec/ lists the same; a test keeps them equal. */
export const REQUIRED_FIELDS = ['summary', 'createdAt', 'updatedAt'] as const;
/** What a strict outside reader accepts: larger files, or more Markdown artifacts, make it refuse the item. */
export const READER_MAX_FILE_BYTES = 256 * 1024;
/** The most `.md` artifacts a strict outside reader accepts in one item. `validate` warns above it. */
export const READER_MAX_ARTIFACTS = 50;
/** Temp files and folders in the store root start with this. */
export const TEMP_PREFIX = '.tmp-';
/** Old copies that a failed update could not put back: `.kept.<slug>.<id>` in the store root. A dot is not in any slug. */
export const KEPT_PREFIX = '.kept.';
/** A leftover temp folder the copy has claimed for removal: `.sweep-<id>` in the store root. No other code makes one. */
export const SWEEP_PREFIX = '.sweep-';

/** One of the approval labels in `APPROVAL_STATUSES`. */
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** The approval record in metadata.json. An approval replaces the whole record. */
export interface KiApproval {
  /** The label: draft, human-approved or rejected. */
  status: ApprovalStatus;
  /** ISO 8601 time the label was set. */
  timestamp?: string;
  /** Who set it, as the caller gave it. Never an empty string: an empty name is stored as not given. */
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
  /** Free labels for finding the item again. */
  tags?: string[];
  /** Not set until someone sets a label: an item without one is not approved. */
  approval?: KiApproval;
  /** Any other field, such as one another program added. Every update keeps it as it is. */
  [field: string]: unknown;
}

/** One file of an item, in `<slug>/artifacts/`. */
export interface KiArtifact {
  /** A plain file name with no folder part, such as `notes.md`. Only `.md` files are read by a strict reader. */
  name: string;
  /** The file's text. */
  content: string;
}

/** An item: as a read returns it, or as a create or an update wrote it. */
export interface KnowledgeItem {
  /** The item's folder name; see `SLUG_PATTERN`. */
  slug: string;
  /** metadata.json, unknown fields included. */
  metadata: KiMetadata;
  /**
   * From a read: the regular files in `artifacts/`, sorted by name; links and folders there are left out. From a
   * create or an update: the artifacts that call wrote.
   */
  artifacts: KiArtifact[];
}

/** What a create or an update gives. A field left out keeps the value the item has. */
export interface UpsertKiInput {
  /** The item to create, or to update when it is there. */
  slug: string;
  /** Replaces the summary. A change to it makes an approved item a draft again. */
  summary: string;
  /** Written or replaced by name. Artifacts the item has and this list does not name stay as they are. */
  artifacts: KiArtifact[];
  /** Written as given: it replaces the project the item has. */
  projectName?: string;
  /** Written only when the item has no project yet (a new item, or an older one without). */
  defaultProjectName?: string;
  /** Replaces the references when given. */
  references?: string[];
  /** Replaces the tags when given. */
  tags?: string[];
  /** Replaces the approval record when given. When it is not given, see `summary` and `artifacts`. */
  approval?: KiApproval;
}

/** One line of a list. */
export interface KiListEntry {
  /** The item's slug: the name of its folder in the store. */
  slug: string;
  /** Not set when metadata.json holds no summary text. */
  summary?: string;
  /** The item's project tag; not set when it has none. */
  projectName?: string;
}

/** A list, and what it passed over. */
export interface KiListReport {
  /** The items, sorted by slug, as `listKnowledgeItems` returns them. */
  items: KiListEntry[];
  /** Folders in the store that are not listed because they are not complete, readable items. `validate` says why. */
  skipped: string[];
}

/** What is wrong with a metadata.json, one plain sentence each. */
export interface MetadataCheck {
  /** Breaks format v1. A write never stores metadata with an error. */
  errors: string[];
  /** Allowed by the format, but some readers pass the item over or refuse it. */
  warnings: string[];
}

/** The check of one folder in the store. */
export interface KiValidation extends MetadataCheck {
  /** The folder name; it may not be a valid slug. */
  slug: string;
  /** True when there are no errors. Warnings do not make it false. */
  ok: boolean;
}

/** How to make a `KiService`. Every field is optional. */
export interface KiServiceOptions {
  /** The store folder. Default: `resolveKiHome()`, read by each call, not when the service is made. */
  home?: string;
  /** The clock, for tests. */
  now?: () => Date;
  /** How long a write waits for the item's lock. For tests and slow disks. */
  lock?: LockOptions;
  /** The key that tells two artifact names are one file, for tests. */
  artifactNameKey?: (name: string) => string;
}

/**
 * The options of one KiService with every default filled in. The functions that write get it as their first
 * argument, the way a method gets `this`; functions that only read take the store folder alone. Internal: not
 * exported from the package.
 */
export interface StoreContext {
  /** The store folder, absolute. */
  readonly home: string;
  /** The clock for `createdAt`, `updatedAt` and the approval time. */
  readonly now: () => Date;
  /** Two artifact names with the same key are one file on some disks. */
  readonly nameKey: (name: string) => string;
  /** How long a write waits for the item's lock. */
  readonly lock: LockOptions;
}

/**
 * An error whose message is meant to be shown to the caller as it is: plain words, no stack, no absolute path
 * unless the person needs it to act. The command line prints it on stderr; the MCP server returns it as the tool's
 * error. Any other error is a bug or a file-system failure, and callers word those themselves.
 */
export class KiError extends Error {
  /** Set so that `String(error)` and a log name the type. */
  override name = 'KiError';
  /**
   * The same message without the store's path, which holds the user's home folder name: it says "the store folder
   * (KI_HOME)" instead. The MCP server shows this one to the model. Undefined when the message holds no path.
   */
  readonly withoutPath?: string;

  /** `message` is for the command line and the library; `options.withoutPath`, when the message holds a path, for the MCP server. */
  constructor(message: string, options: { withoutPath?: string } = {}) {
    super(message);
    this.withoutPath = options.withoutPath;
  }
}

/**
 * The `KI_HOME` setting itself cannot be used, for example it is not an absolute path. A caller for whom items are
 * optional can tell it from every other refusal and go on without items. A store folder that cannot be made or read
 * is a plain `KiError`: that happens with a folder given in code too.
 */
export class KiHomeError extends KiError {
  override name = 'KiHomeError';
}
