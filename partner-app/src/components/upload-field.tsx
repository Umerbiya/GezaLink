import { Image } from 'expo-image';
import { Camera, Check, Loader2, Upload, X } from 'lucide-react-native';
import React, { useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import { cn } from '@/lib/cn';
import { useThemeColors } from '@/providers/theme-provider';
import { pickImage, publicUrl, uploadAsset } from '@/services/storage';

/**
 * Single-document upload tile. Picks an image, uploads it to Supabase Storage,
 * and returns the object key via onChange. Shows a thumbnail once uploaded.
 */
export function UploadField({
  label,
  required,
  folder,
  value,
  onChange,
}: {
  label: string;
  required?: boolean;
  folder: string;
  value: string;
  onChange: (key: string) => void;
}) {
  const colors = useThemeColors();
  const [busy, setBusy] = useState(false);

  const handlePick = async () => {
    const asset = await pickImage();
    if (!asset) return;
    setBusy(true);
    try {
      const key = await uploadAsset(asset, folder);
      onChange(key);
    } catch {
      Alert.alert('Upload failed', 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const url = publicUrl(value);

  return (
    <View className="gap-1.5">
      <Caption className="font-medium text-ink-secondary">
        {label}
        {required ? <Caption className="text-brand-primary"> *</Caption> : null}
      </Caption>
      <Pressable
        accessibilityRole="button"
        onPress={handlePick}
        disabled={busy}
        className={cn(
          'flex-row items-center gap-3 rounded-field border border-dashed bg-card-bg p-3',
          value ? 'border-success' : 'border-card-border',
        )}
      >
        {value && url ? (
          <Image source={{ uri: url }} style={{ width: 48, height: 48, borderRadius: 10 }} contentFit="cover" />
        ) : (
          <View className="h-12 w-12 items-center justify-center rounded-[10px] bg-brand-tint">
            {busy ? (
              <Loader2 size={20} color={colors.brand.primary} strokeWidth={2} />
            ) : (
              <Camera size={20} color={colors.brand.primary} strokeWidth={2} />
            )}
          </View>
        )}
        <View className="flex-1">
          <Caption className="font-semibold text-ink">
            {busy ? 'Uploading…' : value ? 'Uploaded' : 'Upload / Camera'}
          </Caption>
          <Caption>{value ? 'Tap to replace' : 'JPG or PNG'}</Caption>
        </View>
        {value ? (
          <Check size={18} color={colors.success} strokeWidth={2.5} />
        ) : (
          <Upload size={18} color={colors.ink.muted} strokeWidth={2} />
        )}
      </Pressable>
    </View>
  );
}

/** Reorderable multi-image strip (listing photos). */
export function PhotoStrip({
  folder,
  value,
  onChange,
  max = 10,
}: {
  folder: string;
  value: string[];
  onChange: (keys: string[]) => void;
  max?: number;
}) {
  const colors = useThemeColors();
  const [busy, setBusy] = useState(false);

  const add = async () => {
    if (value.length >= max) return;
    const asset = await pickImage();
    if (!asset) return;
    setBusy(true);
    try {
      const key = await uploadAsset(asset, folder);
      onChange([...value, key]);
    } catch {
      Alert.alert('Upload failed', 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = (key: string) => onChange(value.filter((k) => k !== key));

  return (
    <View className="flex-row flex-wrap gap-2">
      {value.map((key, i) => {
        const url = publicUrl(key);
        return (
          <View key={key} className="relative">
            {url ? <Image source={{ uri: url }} style={{ width: 84, height: 84, borderRadius: 12 }} contentFit="cover" /> : null}
            {i === 0 ? (
              <View className="absolute bottom-1 left-1 rounded-badge bg-brand-primary px-1.5 py-0.5">
                <Caption className="text-[10px] font-bold text-white">Cover</Caption>
              </View>
            ) : null}
            <Pressable
              accessibilityLabel="Remove photo"
              onPress={() => remove(key)}
              className="absolute -right-1.5 -top-1.5 h-6 w-6 items-center justify-center rounded-full bg-danger"
            >
              <X size={13} color={colors.white} strokeWidth={3} />
            </Pressable>
          </View>
        );
      })}
      {value.length < max ? (
        <Pressable
          accessibilityRole="button"
          onPress={add}
          disabled={busy}
          className="h-[84px] w-[84px] items-center justify-center rounded-[12px] border border-dashed border-card-border bg-card-bg"
        >
          {busy ? (
            <Loader2 size={20} color={colors.brand.primary} strokeWidth={2} />
          ) : (
            <Upload size={20} color={colors.ink.muted} strokeWidth={2} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}
