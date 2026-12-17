import AsyncStorage from '@react-native-async-storage/async-storage';
import { File } from 'expo-file-system';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  errorCode,
  isTransientSendError,
  MAX_AUTO_ATTEMPTS,
  newClientId,
  retryDelayMs,
  type QueuedMessage,
} from '@/lib/inbox';
import { captureError } from '@/lib/telemetry';
import { useAuth } from '@/providers/auth-provider';
import { useNetwork, useOnReconnect } from '@/providers/network-provider';
import { useFlag } from '@/providers/remote-config-provider';
import type { ChatPhoto } from '@/services/api/chat-media';
import { fetchUnreadCount, sendMessage, uploadChatPhoto } from '@/services/api/conversations-repo';

/**
 * The inbox's app-wide state (S5.6): the unread count for the tab badge, and the OUTGOING QUEUE.
 *
 * The queue is what makes sending work on a weak connection. A message the person sends goes into the queue first, is saved to the device
 * (so closing the app does not lose it) and is sent from there: on the spot when online, otherwise when the connection returns, the app
 * comes to the foreground, or its backoff ends. Every message carries a `client_id`, so a try that reached the server but lost its answer
 * is one message when it is tried again. A message goes out in order within its thread: while one waits, those behind it wait too. A
 * refusal that retrying cannot change (a closed or blocked thread, a message that is too long) is shown on the message with Retry and
 * Discard; a lost connection is retried by itself, up to `MAX_AUTO_ATTEMPTS` times while online.
 *
 * Photos wait as local files and are uploaded at send time; the keys of the ones already uploaded are kept, so a retry never uploads twice.
 * There is no realtime socket in the app: the thread screen asks again every few seconds while it is open (see `inbox/[id].tsx`).
 */

interface InboxContextValue {
  /** Unread messages in threads that are neither archived nor muted (the Inbox tab badge). */
  unread: number;
  refreshUnread: () => void;
  /** The queued messages of every thread, oldest first (state `queued`, `sending` or `failed`). */
  queue: QueuedMessage[];
  /** Puts a message in the queue and starts sending. Returns its `client_id`. */
  enqueue: (input: { conversationId: string; body: string | null; photos: ChatPhoto[] }) => string;
  /** Tries a failed message again from the start. */
  retry: (clientId: string) => void;
  discard: (clientId: string) => void;
  /** Counts up every time a message of the queue reaches the server: a thread open on screen refetches. */
  sentTick: number;
}

const InboxContext = createContext<InboxContextValue | null>(null);

const UNREAD_POLL_MS = 45_000;
const NO_QUEUE: QueuedMessage[] = [];
const storageKey = (userId: string) => `gezalink.outbox.v1.${userId}`;

async function loadQueue(userId: string): Promise<QueuedMessage[]> {
  try {
    const raw = await AsyncStorage.getItem(storageKey(userId));
    const parsed = raw ? (JSON.parse(raw) as QueuedMessage[]) : [];
    // A message that was mid-send when the app closed is tried again; whether it reached the server is the `client_id`'s job to settle.
    return parsed.filter((m) => m && typeof m.client_id === 'string').map((m) => (m.state === 'sending' ? { ...m, state: 'queued' as const } : m));
  } catch {
    return [];
  }
}

function fileSize(uri: string): number {
  try {
    return new File(uri).size || 1;
  } catch {
    return 1;
  }
}

export function InboxProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { isOnline } = useNetwork();
  const enabled = useFlag('v2_messaging');
  const userId = user?.id ?? null;

  const [unread, setUnread] = useState(0);
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const [sentTick, setSentTick] = useState(0);
  const queueRef = useRef<QueuedMessage[]>([]);
  const flushing = useRef(false);
  const flushAgain = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushRef = useRef<() => Promise<void>>(async () => {});

  const commit = useCallback(
    (next: QueuedMessage[]) => {
      queueRef.current = next;
      setQueue(next);
      if (userId) void AsyncStorage.setItem(storageKey(userId), JSON.stringify(next)).catch(() => {});
    },
    [userId],
  );
  const patch = useCallback(
    (clientId: string, change: Partial<QueuedMessage>) => commit(queueRef.current.map((m) => (m.client_id === clientId ? { ...m, ...change } : m))),
    [commit],
  );

  const refreshUnread = useCallback(() => {
    if (!userId || !enabled) return;
    void fetchUnreadCount()
      .then(setUnread)
      .catch(() => {});
  }, [userId, enabled]);

  const flush = useCallback(async () => {
    if (!userId || !enabled) return;
    // A call that arrives while one is running asks for one more pass when it ends (it may hold news the running pass has not read).
    if (flushing.current) {
      flushAgain.current = true;
      return;
    }
    // Offline nothing can go out, so take no lock: the reconnect (the effect on `isOnline` below) is what sends the queue. A pass that
    // parked the queue as "offline" while holding the lock is how a phone test left two messages "Waiting to send" after Wi-Fi came back.
    if (!isOnline) return;
    flushing.current = true;
    try {
      const waiting = new Set<string>();
      for (const first of [...queueRef.current]) {
        const item = queueRef.current.find((m) => m.client_id === first.client_id);
        if (!item || item.state === 'failed') continue;
        // Order inside a thread: nothing goes out behind a message that is waiting for its backoff or the connection.
        if (waiting.has(item.conversation_id)) continue;
        if (item.retryAt && Date.now() < item.retryAt) {
          waiting.add(item.conversation_id);
          continue;
        }
        patch(item.client_id, { state: 'sending', error: null, retryAt: null });
        try {
          const keys = [...item.keys];
          for (let i = keys.length; i < item.local_images.length; i++) {
            const uri = item.local_images[i]!;
            keys.push(await uploadChatPhoto(item.conversation_id, { uri, mimeType: 'image/webp', sizeBytes: fileSize(uri) }));
            patch(item.client_id, { keys: [...keys] });
          }
          await sendMessage({ conversationId: item.conversation_id, body: item.body, keys, clientId: item.client_id });
          commit(queueRef.current.filter((m) => m.client_id !== item.client_id));
          setSentTick((n) => n + 1);
        } catch (err) {
          const code = errorCode(err);
          if (isTransientSendError(code)) {
            const attempts = item.attempts + 1;
            if (attempts >= MAX_AUTO_ATTEMPTS) patch(item.client_id, { state: 'failed', attempts, error: code, retryAt: null });
            else patch(item.client_id, { state: 'queued', attempts, error: code, retryAt: Date.now() + retryDelayMs(attempts) });
            waiting.add(item.conversation_id);
          } else {
            captureError(err, { provider: 'inbox', code });
            patch(item.client_id, { state: 'failed', error: code, retryAt: null });
          }
        }
      }
    } finally {
      flushing.current = false;
    }
    if (flushAgain.current) {
      flushAgain.current = false;
      void flushRef.current();
    }
    // One timer for the soonest backoff that is left.
    const due = queueRef.current.map((m) => m.retryAt).filter((t): t is number => t !== null);
    if (timer.current) clearTimeout(timer.current);
    timer.current = due.length ? setTimeout(() => void flushRef.current(), Math.max(Math.min(...due) - Date.now(), 500)) : null;
  }, [userId, enabled, isOnline, patch, commit]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  // Load the saved queue for the signed-in person, then send whatever is waiting.
  useEffect(() => {
    let active = true;
    if (!userId) {
      queueRef.current = [];
      return;
    }
    void loadQueue(userId).then((saved) => {
      if (!active) return;
      queueRef.current = saved;
      setQueue(saved);
      void flushRef.current();
    });
    return () => {
      active = false;
      if (timer.current) clearTimeout(timer.current);
    };
    // `commit` changes with the user only; the effect is keyed on the user.
  }, [userId]);

  useOnReconnect(() => {
    // The connection is back: waiting messages go at once, whatever their backoff was.
    // (This runs in the same tick as the state change, before React has re-rendered with `isOnline` true, so the `flush` it holds still
    // sees "offline" and parks the messages: the effect below is what actually sends them. dec-13 R5.3 F7.)
    commit(queueRef.current.map((m) => (m.state === 'queued' ? { ...m, retryAt: null } : m)));
    void flush();
    refreshUnread();
  });

  // Once the render that knows the connection is back has committed, `flushRef` holds a `flush` that agrees, so send what is waiting.
  // Without this, a queue parked by the reconnect callback above stayed parked until the app was foregrounded or restarted (the retry
  // timer was cleared with the backoff), which a phone test found: Wi-Fi back on, two messages "Waiting to send" for over three minutes.
  useEffect(() => {
    if (isOnline) void flushRef.current();
  }, [isOnline]);

  // The unread badge: on sign-in, on a floor interval, and every time the app comes to the foreground (which also flushes the queue).
  useEffect(() => {
    if (!userId || !enabled) return;
    refreshUnread();
    void flushRef.current();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refreshUnread();
      void flushRef.current();
    });
    const interval = setInterval(refreshUnread, UNREAD_POLL_MS);
    return () => {
      sub.remove();
      clearInterval(interval);
    };
  }, [userId, enabled, refreshUnread]);

  const enqueue = useCallback(
    (input: { conversationId: string; body: string | null; photos: ChatPhoto[] }) => {
      const message: QueuedMessage = {
        client_id: newClientId(),
        conversation_id: input.conversationId,
        body: input.body,
        local_images: input.photos.map((p) => p.uri),
        created_at: new Date().toISOString(),
        state: 'queued',
        attempts: 0,
        error: null,
        keys: [],
        retryAt: null,
      };
      commit([...queueRef.current, message]);
      void flush();
      return message.client_id;
    },
    [commit, flush],
  );

  const retry = useCallback(
    (clientId: string) => {
      patch(clientId, { state: 'queued', attempts: 0, error: null, retryAt: null });
      void flush();
    },
    [patch, flush],
  );
  const discard = useCallback((clientId: string) => commit(queueRef.current.filter((m) => m.client_id !== clientId)), [commit]);

  // Signed out, or the release off: nothing to show (the state may still hold the last person's numbers until the next sign-in loads).
  const live = Boolean(userId) && enabled;
  const value = useMemo<InboxContextValue>(
    () => ({ unread: live ? unread : 0, refreshUnread, queue: userId ? queue : NO_QUEUE, enqueue, retry, discard, sentTick }),
    [live, unread, refreshUnread, userId, queue, enqueue, retry, discard, sentTick],
  );
  return <InboxContext.Provider value={value}>{children}</InboxContext.Provider>;
}

export function useInbox(): InboxContextValue {
  const ctx = useContext(InboxContext);
  if (!ctx) throw new Error('useInbox must be used within an InboxProvider');
  return ctx;
}
