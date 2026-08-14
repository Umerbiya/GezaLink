import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { ArrowLeft, Bell, BellRing, Trash2 } from 'lucide-react-native';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ErrorView } from '@/components/errors/error-view';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { Body, Caption, Heading } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { formatRelativeTime } from '@/lib/date';
import { isKnownRoute } from '@/lib/deep-link';
import { useNotifications } from '@/providers/notifications-provider';
import { useTranslation } from '@/providers/locale-provider';
import type { AppNotification } from '@/services/supabase/notifications-repo';
import { useThemeColors } from '@/theme/use-theme-colors';

const UNDO_SECONDS = 5;

// Swipe-to-delete tuning: dragging past FULL_SWIPE_RATIO of the screen width commits the
// delete immediately (no need to release); a smaller drag on release either snaps back
// closed or snaps open to OPEN_OFFSET, leaving the delete icon revealed and tappable.
const FULL_SWIPE_RATIO = 0.55;
const OPEN_OFFSET = 88;
const SNAP_OPEN_MIN = 40;

export default function NotificationsScreen() {
  const colors = useThemeColors();
  const router = useRouter();
  const { t } = useTranslation();
  const {
    notifications,
    unreadCount,
    hydrated,
    pushEnabled,
    pushSupported,
    errorKind,
    retry,
    retrying,
    markRead,
    markAllRead,
    deleteNotification,
    enablePush,
    refresh,
  } = useNotifications();

  // Pull the latest whenever the screen is focused — the source of truth is the
  // server, and (in Expo Go) there is no push to trigger a background refresh.
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const open = (id: string, deepLink: string | null) => {
    markRead(id);
    if (deepLink && isKnownRoute(deepLink)) router.push(deepLink as Href);
  };

  // Swiping a row starts a 5s undo window (rendered inline in place of the row)
  // before the notification is actually removed from the server.
  const [pendingIds, setPendingIds] = useState<Record<string, number>>({});
  const timers = useRef<Record<string, ReturnType<typeof setInterval>>>({});

  useEffect(
    () => () => {
      // Unmounting mid-undo-window (e.g. navigating away before the 5s timer
      // fires) must commit the delete, not silently cancel it — otherwise the
      // notification is still on the server and reappears on the next refresh.
      Object.entries(timers.current).forEach(([id, timer]) => {
        clearInterval(timer);
        deleteNotification(id);
      });
      timers.current = {};
    },
    [deleteNotification],
  );

  const requestDelete = useCallback(
    (id: string) => {
      let remaining = UNDO_SECONDS;
      setPendingIds((prev) => ({ ...prev, [id]: remaining }));
      timers.current[id] = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(timers.current[id]);
          delete timers.current[id];
          setPendingIds((prev) => {
            const { [id]: _removed, ...rest } = prev;
            return rest;
          });
          deleteNotification(id);
        } else {
          setPendingIds((prev) => ({ ...prev, [id]: remaining }));
        }
      }, 1000);
    },
    [deleteNotification],
  );

  const undoDelete = useCallback((id: string) => {
    const timer = timers.current[id];
    if (timer) {
      clearInterval(timer);
      delete timers.current[id];
    }
    setPendingIds((prev) => {
      const { [id]: _removed, ...rest } = prev;
      return rest;
    });
  }, []);

  const rowRefs = useRef<Map<string, NotificationRowHandle>>(new Map());
  const closeOtherRows = useCallback((exceptId: string) => {
    rowRefs.current.forEach((handle, id) => {
      if (id !== exceptId) handle.close();
    });
  }, []);

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-neutral-bg">
      <View className="flex-row items-center justify-between px-4 pb-1 pt-2">
        <View className="flex-row items-center gap-2">
          <IconButton
            accessibilityLabel={t('common.goBack')}
            onPress={() => router.back()}
            icon={<ArrowLeft size={22} color={colors.ink.DEFAULT} strokeWidth={2} />}
          />
          <Heading level="h3">{t('notifications.title')}</Heading>
        </View>
        {unreadCount > 0 ? (
          <Pressable onPress={markAllRead} hitSlop={8} className="pr-2">
            <Caption className="font-semibold text-brand-primary">{t('notifications.markAllRead')}</Caption>
          </Pressable>
        ) : null}
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, gap: 12 }}>
        {pushSupported && !pushEnabled ? (
            <View className="flex-row items-center gap-3 rounded-card border border-card-border bg-card-bg p-4">
              <BellRing size={20} color={colors.brand.primary} strokeWidth={2} />
              <View className="flex-1">
                <Body className="text-[14px] font-semibold">{t('notifications.enablePush')}</Body>
                <Caption className="mt-0.5">{t('notifications.enablePushHint')}</Caption>
              </View>
              <Button label={t('notifications.enable')} size="md" onPress={() => void enablePush()} />
            </View>
          ) : null}

          {hydrated && notifications.length === 0 ? (
            errorKind ? (
              <View className="mt-10">
                <ErrorView kind={errorKind} variant="inline" onRetry={retry} retrying={retrying} />
              </View>
            ) : (
              <View className="mt-10 items-center gap-2">
                <View className="h-16 w-16 items-center justify-center rounded-full bg-brand-tint">
                  <Bell size={26} color={colors.brand.primary} strokeWidth={2} />
                </View>
                <Body className="font-semibold">{t('notifications.caughtUp')}</Body>
                <Caption className="text-center">{t('notifications.caughtUpHint')}</Caption>
              </View>
            )
          ) : (
            notifications.map((n) => {
              const remaining = pendingIds[n.id];
              if (remaining !== undefined) {
                return (
                  <View
                    key={n.id}
                    className="flex-row items-center justify-between rounded-card border border-card-border bg-card-bg p-4"
                  >
                    <Caption className="text-ink-secondary">{t('notifications.deleted')}</Caption>
                    <Pressable onPress={() => undoDelete(n.id)} hitSlop={8}>
                      <Caption className="font-semibold text-brand-primary">
                        {t('notifications.undo')} ({remaining})
                      </Caption>
                    </Pressable>
                  </View>
                );
              }
              return (
                <NotificationRow
                  key={n.id}
                  ref={(handle) => {
                    if (handle) rowRefs.current.set(n.id, handle);
                    else rowRefs.current.delete(n.id);
                  }}
                  notification={n}
                  deleteLabel={t('notifications.delete')}
                  onOpen={open}
                  onGestureStart={() => closeOtherRows(n.id)}
                  onDelete={() => requestDelete(n.id)}
                />
              );
            })
          )}
      </ScrollView>
    </SafeAreaView>
  );
}

interface NotificationRowHandle {
  close: () => void;
}

interface NotificationRowProps {
  notification: AppNotification;
  deleteLabel: string;
  onOpen: (id: string, deepLink: string | null) => void;
  onGestureStart: () => void;
  onDelete: () => void;
}

/**
 * A single notification row with a bidirectional swipe-to-delete gesture: a partial swipe
 * (either direction) reveals a trash icon behind the row, a swipe past FULL_SWIPE_RATIO of
 * the screen width commits the delete mid-gesture (no release needed), and releasing short
 * of that either snaps back closed or snaps open leaving the icon revealed and tappable.
 */
const NotificationRow = forwardRef<NotificationRowHandle, NotificationRowProps>(function NotificationRow(
  { notification: n, deleteLabel, onOpen, onGestureStart, onDelete },
  ref,
) {
  const { width: screenWidth } = useWindowDimensions();
  const translateX = useSharedValue(0);
  const triggered = useSharedValue(false);

  useImperativeHandle(
    ref,
    () => ({
      close: () => {
        translateX.set(withSpring(0, { damping: 20 }));
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const commitDelete = (dir: number) => {
    'worklet';
    if (triggered.get()) return;
    triggered.set(true);
    translateX.set(
      withTiming(dir * screenWidth, { duration: 220 }, (finished) => {
        if (finished) runOnJS(onDelete)();
      }),
    );
  };

  const fullSwipeDistance = screenWidth * FULL_SWIPE_RATIO;

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-10, 10])
        .failOffsetY([-10, 10])
        .onStart(() => {
          runOnJS(onGestureStart)();
        })
        .onUpdate((e) => {
          if (triggered.get()) return;
          translateX.set(e.translationX);
          if (Math.abs(e.translationX) > fullSwipeDistance) {
            commitDelete(e.translationX > 0 ? 1 : -1);
          }
        })
        .onEnd(() => {
          if (triggered.get()) return;
          const current = translateX.get();
          if (Math.abs(current) > SNAP_OPEN_MIN) {
            translateX.set(withSpring((current > 0 ? 1 : -1) * OPEN_OFFSET, { damping: 20 }));
          } else {
            translateX.set(withSpring(0, { damping: 20 }));
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fullSwipeDistance, screenWidth, onGestureStart],
  );

  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
  }));
  const leftIconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.get(), [0, OPEN_OFFSET], [0, 1], Extrapolation.CLAMP),
  }));
  const rightIconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(translateX.get(), [-OPEN_OFFSET, 0], [1, 0], Extrapolation.CLAMP),
  }));

  return (
    <View className="overflow-hidden rounded-card">
      <View className="absolute inset-0 flex-row items-center justify-between rounded-card bg-danger px-6">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={deleteLabel}
          hitSlop={12}
          onPress={() => commitDelete(1)}
        >
          <Animated.View style={leftIconStyle}>
            <Trash2 size={20} color="#fff" strokeWidth={2} />
          </Animated.View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={deleteLabel}
          hitSlop={12}
          onPress={() => commitDelete(-1)}
        >
          <Animated.View style={rightIconStyle}>
            <Trash2 size={20} color="#fff" strokeWidth={2} />
          </Animated.View>
        </Pressable>
      </View>

      <GestureDetector gesture={pan}>
        <Animated.View style={rowStyle}>
          <Pressable
            accessibilityRole="button"
            onPress={() => onOpen(n.id, n.deepLink)}
            className={cn(
              'gap-1 rounded-card border p-4',
              n.isRead ? 'border-card-border bg-card-bg' : 'border-brand-light bg-brand-tint',
            )}
            style={({ pressed }) => (pressed ? { opacity: 0.85 } : undefined)}
          >
            <View className="flex-row items-center gap-2">
              {!n.isRead ? <View className="h-2 w-2 rounded-full bg-brand-primary" /> : null}
              <Body className="flex-1 font-semibold" numberOfLines={1}>
                {n.title}
              </Body>
              <Caption>{formatRelativeTime(n.createdAt)}</Caption>
            </View>
            <Caption className="leading-[17px] text-ink-secondary">{n.body}</Caption>
          </Pressable>
        </Animated.View>
      </GestureDetector>
    </View>
  );
});
