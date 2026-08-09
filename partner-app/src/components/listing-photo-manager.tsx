import { Image } from 'expo-image';
import type { ImagePickerAsset } from 'expo-image-picker';
import { Camera, ChevronDown, ChevronUp, ImagePlus, Loader2, Star, Trash2, Upload } from 'lucide-react-native';
import React, { useRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Body, Caption } from '@/components/ui/typography';
import WatermarkStamper, { type WatermarkStamperRef } from '@/components/watermark-stamper';
import { cn } from '@/lib/cn';
import { processImage } from '@/lib/image-processor';
import { useThemeColors } from '@/providers/theme-provider';
import { pickImages, publicUrl, takePhoto, uploadProcessedImage } from '@/services/storage';

function AddTile({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      className={cn(
        'h-16 flex-1 flex-row items-center justify-center gap-2 rounded-field border border-dashed border-card-border bg-card-bg',
        disabled && 'opacity-50',
      )}
      style={({ pressed }) => (pressed ? { opacity: 0.7 } : undefined)}
    >
      {icon}
      <Caption className="font-semibold">{label}</Caption>
    </Pressable>
  );
}

/**
 * Combined listing-photos control: pick from library/camera, watermark +
 * upload, and manage the resulting set (reorder, set cover, remove) — all
 * against a single flat `images` key array (no separate "already saved" vs
 * "staged" split, unlike the owner self-listing flow, since a broker listing's
 * media is always fully replaced from this array on save).
 */
export function ListingPhotoManager({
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
  const stamperRef = useRef<WatermarkStamperRef>(null);

  type UploadJob = { id: string; uri: string };
  const [uploading, setUploading] = useState<UploadJob[]>([]);

  const processAndUpload = async (assets: ImagePickerAsset[]) => {
    const jobs = assets.map((a) => ({ id: Math.random().toString(), uri: a.uri }));
    setUploading((prev) => [...prev, ...jobs]);

    const failures: string[] = [];
    let currentKeys = [...value];

    for (let i = 0; i < assets.length; i++) {
      const job = jobs[i];
      try {
        const processed = await processImage(assets[i]);

        let uploadBase64 = processed.base64;
        if (stamperRef.current) {
          const stamped = await stamperRef.current.stamp(
            processed.uri,
            processed.width,
            processed.height,
            processed.base64,
          );
          uploadBase64 = stamped.base64;
        }

        const key = await uploadProcessedImage(uploadBase64, folder);
        currentKeys = [...currentKeys, key];
        onChange(currentKeys);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        failures.push(`Image ${i + 1}: ${msg}`);
      } finally {
        setUploading((prev) => prev.filter((u) => u.id !== job.id));
      }
    }

    if (failures.length > 0) {
      Alert.alert(
        'Upload failed',
        `${failures.length} image(s) could not be uploaded:\n\n${failures.join('\n')}`,
      );
    }
  };

  const addFromLibrary = async () => {
    const remaining = max - value.length - uploading.length;
    if (remaining <= 0) {
      Alert.alert('Photo limit reached', `You can add up to ${max} photos.`);
      return;
    }
    const assets = await pickImages(remaining);
    if (assets.length) await processAndUpload(assets);
  };

  const addFromCamera = async () => {
    const remaining = max - value.length - uploading.length;
    if (remaining <= 0) {
      Alert.alert('Photo limit reached', `You can add up to ${max} photos.`);
      return;
    }
    const asset = await takePhoto();
    if (asset) await processAndUpload([asset]);
  };

  const remove = (key: string) => onChange(value.filter((k) => k !== key));

  const setCover = (index: number) => {
    if (index === 0) return;
    const next = value.slice();
    const [item] = next.splice(index, 1);
    next.unshift(item);
    onChange(next);
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= value.length) return;
    const next = value.slice();
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  const isUploading = uploading.length > 0;
  const atCapacity = value.length + uploading.length >= max;

  return (
    <View className="gap-3">
      {/* Hidden watermark renderer — must be mounted at all times */}
      <WatermarkStamper ref={stamperRef} />

      <View className="flex-row items-center justify-between">
        <Body className="text-[14px] font-semibold">Photos</Body>
        <Caption>
          {value.length + uploading.length}/{max}
        </Caption>
      </View>

      <View className="flex-row gap-2">
        <AddTile
          icon={<ImagePlus size={18} color={colors.brand.primary} strokeWidth={2} />}
          label="Library"
          onPress={() => void addFromLibrary()}
          disabled={atCapacity}
        />
        <AddTile
          icon={<Camera size={18} color={colors.brand.primary} strokeWidth={2} />}
          label="Camera"
          onPress={() => void addFromCamera()}
          disabled={atCapacity}
        />
      </View>

      {value.length === 0 && !isUploading ? null : (
        <View className="gap-2">
          {value.map((key, i) => {
            const url = publicUrl(key);
            const isCover = i === 0;
            return (
              <View
                key={key}
                className="flex-row items-center gap-3 rounded-field border border-card-border bg-card-bg p-2"
              >
                <View className="relative">
                  {url ? (
                    <Image
                      source={{ uri: url }}
                      style={{ width: 60, height: 60, borderRadius: 10 }}
                      contentFit="cover"
                      alt={isCover ? 'Listing photo (cover)' : `Listing photo ${i + 1}`}
                    />
                  ) : null}
                  {isCover ? (
                    <View className="absolute -bottom-1 -left-1 rounded-pill bg-brand-primary px-1.5 py-0.5">
                      <Caption className="text-[9px] font-bold text-white">Cover</Caption>
                    </View>
                  ) : null}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={isCover ? 'Cover photo' : 'Set as cover'}
                  disabled={isCover}
                  onPress={() => setCover(i)}
                  className="flex-1 flex-row items-center gap-1.5"
                  style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
                >
                  <Star
                    size={16}
                    color={isCover ? colors.brand.primary : colors.ink.muted}
                    fill={isCover ? colors.brand.primary : 'transparent'}
                    strokeWidth={2}
                  />
                  <Caption className={cn('font-semibold', isCover ? 'text-brand-primary' : 'text-ink-secondary')}>
                    {isCover ? 'Cover' : 'Set as cover'}
                  </Caption>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Move up"
                  disabled={i === 0}
                  onPress={() => move(i, -1)}
                  hitSlop={6}
                  className="h-8 w-8 items-center justify-center rounded-full bg-neutral-bg"
                  style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
                >
                  <ChevronUp size={18} color={i === 0 ? colors.ink.muted : colors.ink.DEFAULT} strokeWidth={2} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Move down"
                  disabled={i === value.length - 1}
                  onPress={() => move(i, 1)}
                  hitSlop={6}
                  className="h-8 w-8 items-center justify-center rounded-full bg-neutral-bg"
                  style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
                >
                  <ChevronDown
                    size={18}
                    color={i === value.length - 1 ? colors.ink.muted : colors.ink.DEFAULT}
                    strokeWidth={2}
                  />
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Remove photo"
                  onPress={() => remove(key)}
                  hitSlop={6}
                  className="h-8 w-8 items-center justify-center rounded-full bg-neutral-bg"
                  style={({ pressed }) => (pressed ? { opacity: 0.6 } : undefined)}
                >
                  <Trash2 size={16} color={colors.danger} strokeWidth={2} />
                </Pressable>
              </View>
            );
          })}

          {uploading.map((job) => (
            <View
              key={job.id}
              className="flex-row items-center gap-3 rounded-field border border-brand-primary bg-card-bg p-2"
            >
              <View className="relative h-[60px] w-[60px] overflow-hidden rounded-[10px]">
                <Image source={{ uri: job.uri }} style={{ width: 60, height: 60 }} contentFit="cover" />
                <View className="absolute inset-0 items-center justify-center bg-black/30">
                  <Loader2 size={20} color={colors.white} strokeWidth={2.5} />
                </View>
              </View>
              <Caption className="flex-1 font-medium text-ink-secondary">Uploading…</Caption>
            </View>
          ))}
        </View>
      )}

      {value.length + uploading.length === 0 ? (
        <View className="flex-row items-center gap-2 rounded-field border border-card-border bg-neutral-bg px-3 py-3">
          <Upload size={16} color={colors.ink.muted} strokeWidth={2} />
          <Caption>No photos yet. Add some above.</Caption>
        </View>
      ) : (
        <Caption>The first photo is used as the listing cover.</Caption>
      )}
    </View>
  );
}
