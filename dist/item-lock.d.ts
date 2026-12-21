import { type StoreContext } from './types.js';
/** Runs `work` while this process holds the item's lock. The lock is given back whatever happens. */
export declare function locked<T>(ctx: StoreContext, slug: string, work: () => Promise<T>): Promise<T>;
