// The store: one folder per item under KI_HOME.
//
//   <KI_HOME>/<slug>/metadata.json
//   <KI_HOME>/<slug>/artifacts/*.md
//   <KI_HOME>/<slug>/.history/<version>/   earlier versions, which readers do not look at
//
// KiService is the one entry point of the library. It fills in the defaults and hands each call to the file that
// does that job: read.ts, write.ts, approve.ts, restore.ts and validate.ts.
import * as approve from './approve.js';
import { assertAbsoluteHome, assertSlug, nameKey, resolveKiHome } from './paths.js';
import * as read from './read.js';
import * as restore from './restore.js';
import { KiError } from './types.js';
import type {
  ApprovalStatus,
  KiListEntry,
  KiListOptions,
  KiListReport,
  KiServiceOptions,
  KiValidateOptions,
  KiValidation,
  KiVersion,
  KiWriteResult,
  KnowledgeItem,
  StoreContext,
  UpsertKiInput,
} from './types.js';
import * as validate from './validate.js';
import * as write from './write.js';

/**
 * The library: list, read, create or update, approve and validate the items in one store folder. Making one touches
 * no disk, and no call makes the store folder except a create. A store folder that is not there reads as empty.
 */
export class KiService {
  private readonly givenHome: string | undefined;
  private readonly defaults: Omit<StoreContext, 'home'>;

  /**
   * Throws a `KiError` when `options.home` is given and is not an absolute path. `KI_HOME` is not read here: with
   * no `options.home`, each call reads it, so a bad `KI_HOME` fails that call, never the making of the service.
   */
  constructor(options: KiServiceOptions = {}) {
    if (options.home !== undefined) assertAbsoluteHome(options.home);
    this.givenHome = options.home;
    this.defaults = { now: options.now ?? (() => new Date()), nameKey: options.artifactNameKey ?? nameKey, lock: options.lock ?? {} };
  }

  /** The store folder, absolute: `options.home`, else `resolveKiHome()` read now. Throws when `KI_HOME` is unusable. */
  get home(): string {
    return this.givenHome ?? resolveKiHome();
  }

  /** The options of this call, with the store folder read once for the whole call. */
  private get ctx(): StoreContext {
    return { home: this.home, ...this.defaults };
  }

  /**
   * One page of the readable items, sorted by slug (by rank with a query); see `KiListOptions` for the filters. Items
   * another item supersedes are left out unless `includeSuperseded` is set. An item whose metadata.json cannot be read
   * or parsed is passed over; one with no summary is listed without one.
   */
  async listKnowledgeItems(options: KiListOptions = {}): Promise<KiListEntry[]> {
    return (await this.listKnowledgeItemsReport(options)).items;
  }

  /**
   * The same page, with `total` and `nextOffset`, and the folders it passed over: a name that is not a slug, a link,
   * or a metadata.json that is missing or cannot be read or parsed. They are counted whatever the filters, as their
   * project and tags cannot be known.
   */
  async listKnowledgeItemsReport(options: KiListOptions = {}): Promise<KiListReport> {
    return read.listKnowledgeItemsReport(this.home, options);
  }

  /**
   * The item with its artifacts, or null when there is none of that slug. A folder without metadata.json is an
   * error, not null: the person must learn that something is there. So is a store path that holds something other
   * than a folder. Links are never followed.
   */
  async readKnowledgeItem(slug: string): Promise<KnowledgeItem | null> {
    return read.readKnowledgeItem(this.home, slug);
  }

  /**
   * Creates the item, or updates it. An update merges: every metadata field the input does not give is kept as it
   * is, known or not, and artifacts the input does not name stay in place. The whole call holds the item's lock.
   */
  async upsertKnowledgeItem(input: UpsertKiInput): Promise<KiWriteResult> {
    return write.upsertKnowledgeItem(this.ctx, input);
  }

  /**
   * Sets the approval record of an item. Every other field is kept. A `human-approved` record holds the item's
   * contentHash as `approvedHash`. The call holds the item's lock. The library does not ask who calls it: the command
   * line and the MCP server decide who may approve.
   */
  async setApproval(slug: string, status: ApprovalStatus, by?: string): Promise<void> {
    return approve.setApproval(this.ctx, { slug, status, by });
  }

  /**
   * As `setApproval`, with an optional `note`, but only when the item is still what the person was shown: the same
   * `contentHash` and `updatedAt` as `seen`. Checked under the item's lock; otherwise nothing is written. The
   * command line's review uses it.
   */
  async setApprovalIfUnchanged(input: { slug: string; status: ApprovalStatus; by?: string; note?: string; seen: approve.SeenItem }): Promise<void> {
    return approve.setApproval(this.ctx, input);
  }

  /** The saved versions of an item, newest first. Throws when there is no such item. */
  async listHistory(slug: string): Promise<KiVersion[]> {
    assertSlug(slug);
    const home = this.home;
    if ((await read.readMetadata(home, slug)) === undefined) throw (await read.whyNoItem(home, slug)) ?? new KiError(await read.notFoundMessage(home, slug));
    return read.listVersions(home, slug);
  }

  /** Puts a saved version back, as a draft, and saves the item as it was first. The call holds the item's lock. */
  async restoreKnowledgeItem(slug: string, version: string): Promise<KnowledgeItem> {
    return restore.restoreKnowledgeItem(this.ctx, { slug, version });
  }

  /** Checks one item on disk against format v1, and what it says: its hashes, its age and the items like it. */
  async validateKnowledgeItem(slug: string, options: KiValidateOptions = {}): Promise<KiValidation> {
    return validate.validateKnowledgeItem({ home: this.home, now: this.defaults.now(), options }, slug);
  }

  /** Checks every folder and link in the store, sorted by name. A name that is not a slug is reported, not skipped. */
  async validateAll(options: KiValidateOptions = {}): Promise<KiValidation[]> {
    return validate.validateAll({ home: this.home, now: this.defaults.now(), options });
  }
}
