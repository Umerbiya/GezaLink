/**
 * Presence of readers in a conversation (v2 S5.1, spec `engagement.md` §1 Realtime).
 *
 * A person with the thread open holds an SSE connection subscribed to `conversation:<id>`. That is all "present" means: no push is sent
 * to them for that thread, because the message is already on their screen. Kept in memory, per replica (the spec accepts that: a second
 * replica only means a push the person could have done without). Every open connection refreshes its entry on the 25 s SSE heartbeat, and an
 * entry nobody has refreshed for `STALE_MS` (two missed beats and a margin) no longer counts, so a connection that died without a `close` event
 * cannot silence pushes for long.
 */

const STALE_MS = 60_000;

type Entry = { connections: number; lastSeen: number };

export class Presence {
  private readonly threads = new Map<string, Map<string, Entry>>();

  constructor(private readonly now: () => number = Date.now) {}

  /** A connection of `profileId` subscribed to the thread. Returns what to call when it closes. */
  join(conversationId: string, profileId: string): { touch: () => void; leave: () => void } {
    let people = this.threads.get(conversationId);
    if (!people) {
      people = new Map();
      this.threads.set(conversationId, people);
    }
    const entry = people.get(profileId) ?? { connections: 0, lastSeen: 0 };
    entry.connections += 1;
    entry.lastSeen = this.now();
    people.set(profileId, entry);

    let left = false;
    return {
      touch: () => {
        entry.lastSeen = this.now();
      },
      leave: () => {
        if (left) return;
        left = true;
        entry.connections -= 1;
        if (entry.connections <= 0) {
          people.delete(profileId);
          if (people.size === 0) this.threads.delete(conversationId);
        }
      },
    };
  }

  /** Does `profileId` have this thread open on this replica right now? */
  isPresent(conversationId: string, profileId: string): boolean {
    const entry = this.threads.get(conversationId)?.get(profileId);
    return !!entry && entry.connections > 0 && this.now() - entry.lastSeen <= STALE_MS;
  }

  /** Test seam. */
  size(): number {
    return this.threads.size;
  }
}

export const presence = new Presence();
