import type { GiftyDatabase } from '../client';

/** A database handle or an open transaction; both expose the same query-builder surface. */
export type DbTransaction = Parameters<Parameters<GiftyDatabase['transaction']>[0]>[0];
export type DbExecutor = GiftyDatabase | DbTransaction;
