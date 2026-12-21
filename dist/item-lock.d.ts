import { type StoreContext } from './types.js';
/** Runs `work` while this process holds the lock of item `slug`. The lock is given back whatever happens. */
export declare function locked<T>(ctx: StoreContext, { slug, work }: {
    slug: string;
    work: () => Promise<T>;
}): Promise<T>;
