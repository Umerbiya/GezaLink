import { randomUUID } from 'node:crypto';

import type { World } from '../../../__tests__/module-harness';
import type { ConversationDeps } from '../conversations';

export interface FakeDeps extends ConversationDeps {
  uploaded: Set<string>;
  /** Per-key size overrides; an uploaded key is 1 KiB unless set here. */
  sizes: Map<string, number>;
  deleted: string[];
  hits: Map<string, number>;
}

/** Deps with no Redis and no R2: a counting limiter (the real one is a sliding window, its arithmetic is `redis.ts`'s own concern) and a set of "uploaded" keys. */
export function fakeDeps(over: Partial<ConversationDeps> = {}): FakeDeps {
  const uploaded = new Set<string>();
  const sizes = new Map<string, number>();
  const deleted: string[] = [];
  const hits = new Map<string, number>();
  return {
    uploaded,
    sizes,
    deleted,
    hits,
    allow: async (key, limit) => {
      const n = (hits.get(key) ?? 0) + 1;
      hits.set(key, n);
      return n <= limit;
    },
    objectSize: async (key) => (uploaded.has(key) ? (sizes.get(key) ?? 1024) : null),
    presignPut: async (key) => `https://put.test/${key}`,
    presignGet: async (key) => `https://get.test/${key}`,
    deleteObjects: async (keys) => {
      deleted.push(...keys);
    },
    uuid: () => randomUUID(),
    ...over,
  };
}

export interface Scene {
  lister: string;
  seeker: string;
  other: string;
  listing: string;
}

/** A lister with an active listing, and two phone-verified seekers. Built as the service role; the world is left as the service role. */
export async function scene(w: World, o: { listingStatus?: string } = {}): Promise<Scene> {
  await w.asService();
  const lister = await w.lister();
  const seeker = await w.lister();
  const other = await w.lister();
  const listing = await w.listing(lister, { status: o.listingStatus ?? 'active', photos: 3 });
  return { lister, seeker, other, listing };
}

/** Runs a statement as the service role and leaves the world there. */
export async function service<T>(w: World, fn: () => Promise<T>): Promise<T> {
  await w.asService();
  return fn();
}
