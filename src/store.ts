// The store: one folder per item under KI_HOME.
//
//   <KI_HOME>/<slug>/metadata.json
//   <KI_HOME>/<slug>/artifacts/*.md
//
// KiService is the one entry point of the library. It fills in the defaults and hands each call to the file that
// does that job: read.ts, write.ts, approve.ts and validate.ts.
import * as approve from './approve.js';
import { assertAbsoluteHome, nameKey, resolveKiHome } from './paths.js';
import * as read from './read.js';
import type { ApprovalStatus, KiListEntry, KiListReport, KiServiceOptions, KiValidation, KnowledgeItem, StoreContext, UpsertKiInput } from './types.js';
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
   * Every readable item, sorted by slug; only those of `projectName` when it is given. An item whose metadata.json
   * cannot be read or parsed is passed over; one with no summary is listed without one.
   */
  async listKnowledgeItems(projectName?: string): Promise<KiListEntry[]> {
    return (await this.listKnowledgeItemsReport(projectName)).items;
  }

  /**
   * The same list, and the folders it passed over: a name that is not a slug, a link, or a metadata.json that is
   * missing or cannot be read or parsed. They are counted with or without `projectName`, as their project cannot be
   * known.
   */
  async listKnowledgeItemsReport(projectName?: string): Promise<KiListReport> {
    return read.listKnowledgeItemsReport(this.home, projectName);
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
  async upsertKnowledgeItem(input: UpsertKiInput): Promise<KnowledgeItem> {
    return write.upsertKnowledgeItem(this.ctx, input);
  }

  /** Sets the approval record of an item. Every other field is kept. The call holds the item's lock. */
  async setApproval(slug: string, status: ApprovalStatus, by?: string): Promise<void> {
    return approve.setApproval(this.ctx, { slug, status, by });
  }

  /** Checks one item on disk against format v1. */
  async validateKnowledgeItem(slug: string): Promise<KiValidation> {
    return validate.validateKnowledgeItem(this.home, slug);
  }

  /** Checks every folder and link in the store, sorted by name. A name that is not a slug is reported, not skipped. */
  async validateAll(): Promise<KiValidation[]> {
    return validate.validateAll(this.home);
  }
}
