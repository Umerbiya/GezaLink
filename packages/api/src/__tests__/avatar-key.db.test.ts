/** dec-22 SEC-02: `update_my_avatar` takes null or a key in the caller's own avatar folder, the one the presign route mints. */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from './module-harness';

const set = (w: World, key: string | null) => w.rows(`SELECT public.update_my_avatar($1::text)`, key);
const stored = async (w: World, id: string) => {
  await w.asService();
  return (await w.one<{ avatar_url: string | null }>(`SELECT avatar_url FROM profiles WHERE id = $1::uuid`, id)).avatar_url;
};

describe.skipIf(!hasDatabase)('update_my_avatar', () => {
  it('stores a key in the caller\'s own folder, and clears it with null', () =>
    inWorld(async (w) => {
      const me = await w.profile();
      const key = `avatars/${me}/${crypto.randomUUID()}.jpg`;
      await w.asUser(me);
      await set(w, key);
      expect(await stored(w, me)).toBe(key);
      await w.asUser(me);
      await set(w, null);
      expect(await stored(w, me)).toBeNull();
    }));

  it('refuses an external URL, another person\'s key and a path that leaves the folder', () =>
    inWorld(async (w) => {
      const me = await w.profile();
      const other = await w.profile();
      await w.asUser(me);
      for (const key of [
        'https://tracker.example/pixel.png',
        '//tracker.example/pixel.png',
        `avatars/${other}/a.jpg`,
        `avatars/${me}/../${other}/a.jpg`,
        `avatars/${me}/`,
        `listings/${me}/a.jpg`,
        `avatars/${me}/a.jpg\nhttps://tracker.example`,
        '',
      ]) {
        expect(await w.refusal(() => set(w, key)), JSON.stringify(key)).toContain('invalid_avatar_key');
      }
      expect(await stored(w, me)).toBeNull();
    }));
});
