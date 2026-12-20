/**
 * The paging rules of an infinite list (one request at a time, none stale, none twice): `@Gezalink/api-client` carries the file the
 * web list runs too (`apps/portal/lib/feed-loader.ts`, held byte-equal by a test there). This wrapper is the app's import path.
 */
import { feedLoader } from '@Gezalink/api-client';

export const { createFeedLoader, showEndOfResults, FEED_CACHE_MAX_ITEMS } = feedLoader;
export type FeedLoader<T> = feedLoader.FeedLoader<T>;
export type FeedPage<T> = feedLoader.FeedPage<T>;
export type FeedSnapshot<T> = feedLoader.FeedSnapshot<T>;
