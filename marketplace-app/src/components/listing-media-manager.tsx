import { Image } from 'expo-image';
import { ChevronDown, ChevronUp, ImageOff, Star, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, View } from 'react-native';

import { Body, Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import {
  deleteListingMedia,
  friendlyListingError,
  listListingMedia,
  reorderListingMedia,
  setPrimaryListingMedia,
} from '@/services/supabase/owner-listings-repo';
import { useThemeColors } from '@/theme/use-theme-colors';
import type { ListingMediaItem } from '@/types/listing-management';

/**
 * Manages a listing's ALREADY-SAVED photos — set cover, reorder, delete — each
 * change persisted immediately (unlike the field edits, which save on submit).
 * New photos are added separately via the PhotoPicker below it.
 */
export function ListingMediaManager({ listingId }: { listingId: string }) {
  const colors = useThemeColors();
  const [items, setItems] = useState<ListingMediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();

  const load = useCallback(async () => {
    try {
      setItems(await listListingMedia(listingId));
      setError(undefined);
    } catch (err) {
      setError(friendlyListingError(err));
    } finally {
      setLoading(false);
    }
  }, [listingId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const rows = await listListingMedia(listingId);
        if (active) {
          setItems(rows);
          setError(undefined);
        }
      } catch (err) {
        if (active) setError(friendlyListingError(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [listingId]);

  const setCover = async (item: ListingMediaItem) => {
    if (item.isPrimary || busy) return;
    setBusy(true);
    // Optimistic: mark cover + float it to the front.
    setItems((prev) => {
      const next = prev.map((p) => ({ ...p, isPrimary: p.id === item.id }));
      next.sort((a, b) => (a.isPrimary === b.isPrimary ? 0 : a.isPrimary ? -1 : 1));
      return next;
    });
    try {
      await setPrimaryListingMedia(item.id);
    } catch (err) {
      Alert.alert('Could not set cover', friendlyListingError(err));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const move = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (busy || target < 0 || target >= items.length) return;
    setBusy(true);
    const next = items.slice();
    [next[index], next[target]] = [next[target], next[index]];
    setItems(next);
    try {
      await reorderListingMedia(listingId, next.map((m) => m.id));
    } catch (err) {
      Alert.alert('Could not reorder', friendlyListingError(err));
      await load();
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = (item: ListingMediaItem) => {
    Alert.alert('Delete photo', 'Remove this photo from the listing?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (busy) return;
          setBusy(true);
          setItems((prev) => prev.filter((p) => p.id !== item.id));
          try {
            await deleteListingMedia(item.id);
            await load(); // server may have promoted a new cover
          } catch (err) {
            Alert.alert('Could not delete', friendlyListingError(err));
            await load();
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  };

  if (loading) {
    return (
      <View className="items-center py-4">
        <ActivityIndicator color={colors.brand.primary} />
      </View>
    );
  }

  return (
    <View className="gap-2">
      <View className="flex-row items-center justify-between">
        <Body className="text-[14px] font-semibold">Current photos</Body>
        {busy ? <ActivityIndicator size="small" color={colors.brand.primary} /> : null}
      </View>

      {error ? <Caption className="text-danger">{error}</Caption> : null}

      {items.length === 0 ? (
        <View className="flex-row items-center gap-2 rounded-field border border-card-border bg-card-bg px-3 py-3">
          <ImageOff size={16} color={colors.ink.muted} strokeWidth={2} />
          <Caption>No photos yet. Add some below.</Caption>
        </View>
      ) : (
        <View className="gap-2">
          {items.map((item, i) => (
            <View
              key={item.id}
              className="flex-row items-center gap-3 rounded-field border border-card-border bg-card-bg p-2"
            >
              <View className="relative">
                <Image
                  source={{ uri: item.url }}
                  style={{ width: 60, height: 60, borderRadius: 10 }}
                  contentFit="cover"
                  alt={`Listing photo ${i + 1}${item.isPrimary ? ' (cover)' : ''}`}
                />
                {item.isPrimary ? (
                  <View className="absolute -bottom-1 -left-1 rounded-pill bg-brand-primary px-1.5 py-0.5">
                    <Caption className="text-[9px] font-bold text-white">Cover</Caption>
                  </View>
                ) : null}
              </View>

              {/* Set as cover */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.isPrimary ? 'Cover photo' : 'Set as cover'}
                disabled={item.isPrimary || busy}
                onPress={() => void setCover(item)}
                className="flex-1 flex-row items-center gap-1.5"
                style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
              >
                <Star
                  size={16}
                  color={item.isPrimary ? colors.brand.primary : colors.ink.muted}
                  fill={item.isPrimary ? colors.brand.primary : 'transparent'}
                  strokeWidth={2}
                />
                <Caption className={cn('font-semibold', item.isPrimary ? 'text-brand-primary' : 'text-ink-secondary')}>
                  {item.isPrimary ? 'Cover' : 'Set as cover'}
                </Caption>
              </Pressable>

              {/* Reorder */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Move up"
                disabled={i === 0 || busy}
                onPress={() => void move(i, -1)}
                hitSlop={6}
                className="h-8 w-8 items-center justify-center rounded-full bg-neutral-bg"
                style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
              >
                <ChevronUp size={18} color={i === 0 ? colors.ink.muted : colors.ink.DEFAULT} strokeWidth={2} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Move down"
                disabled={i === items.length - 1 || busy}
                onPress={() => void move(i, 1)}
                hitSlop={6}
                className="h-8 w-8 items-center justify-center rounded-full bg-neutral-bg"
                style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
              >
                <ChevronDown
                  size={18}
                  color={i === items.length - 1 ? colors.ink.muted : colors.ink.DEFAULT}
                  strokeWidth={2}
                />
              </Pressable>

              {/* Delete */}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Delete photo"
                disabled={busy}
                onPress={() => confirmDelete(item)}
                hitSlop={6}
                className="h-8 w-8 items-center justify-center rounded-full bg-neutral-bg"
                style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
              >
                <Trash2 size={16} color={colors.danger} strokeWidth={2} />
              </Pressable>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
