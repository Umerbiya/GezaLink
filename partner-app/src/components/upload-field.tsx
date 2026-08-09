import { Image } from 'expo-image';
import type { ImagePickerAsset } from 'expo-image-picker';
import { Camera, Check, Loader2, Upload, X } from 'lucide-react-native';
import React, { useRef, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { Caption } from '@/components/ui/typography';
import WatermarkStamper, { type WatermarkStamperRef } from '@/components/watermark-stamper';
import { cn } from '@/lib/cn';
import { processImage } from '@/lib/image-processor';
import { useThemeColors } from '@/providers/theme-provider';
import { pickImage, pickImages, publicUrl, uploadProcessedImage } from '@/services/storage';

/**
 * Single-document upload tile (broker documents, application photos).
 * Converts to WebP before upload — no watermark needed for documents.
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
      const processed = await processImage(asset);
      const key = await uploadProcessedImage(processed.base64, folder);
      onChange(key);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Please try again.';
      Alert.alert('Upload failed', msg);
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

/** Multi-image strip for listing photos.
 *  Pipeline: pick → compress+resize → WebP → watermark → upload */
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
  const stamperRef = useRef<WatermarkStamperRef>(null);
  
  type UploadJob = { id: string; uri: string };
  const [uploading, setUploading] = useState<UploadJob[]>([]);

  const processAndUpload = async (assets: ImagePickerAsset[]) => {
    const jobs = assets.map((a) => ({ id: Math.random().toString(), uri: a.uri }));
    setUploading((prev) => [...prev, ...jobs]);

    const failures: string[] = [];
    // Keep track of the accumulated successful keys to pass to onChange incrementally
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
        
        // Add to our running list and update parent immediately
        currentKeys = [...currentKeys, key];
        onChange(currentKeys);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        failures.push(`Image ${i + 1}: ${msg}`);
      } finally {
        // Remove this specific job from the loading UI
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

  const add = async () => {
    const remaining = max - value.length;
    if (remaining <= 0) return;
    const assets = await pickImages(remaining);
    if (!assets.length) return;
    await processAndUpload(assets);
  };

  const remove = (key: string) => onChange(value.filter((k) => k !== key));

  const isUploading = uploading.length > 0;

  return (
    <>
      {/* Hidden watermark renderer — must be mounted at all times */}
      <WatermarkStamper ref={stamperRef} />

      <View className="flex-row flex-wrap gap-2">
        {value.map((key, i) => {
          const url = publicUrl(key);
          return (
            <View key={key} className="relative">
              {url ? (
                <Image source={{ uri: url }} style={{ width: 84, height: 84, borderRadius: 12 }} contentFit="cover" />
              ) : null}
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

        {/* In-progress uploads with optimistic local preview */}
        {uploading.map((job) => (
          <View
            key={job.id}
            className="h-[84px] w-[84px] items-center justify-center overflow-hidden rounded-[12px] border border-brand-primary"
          >
            <Image source={{ uri: job.uri }} style={{ width: 84, height: 84 }} contentFit="cover" />
            <View className="absolute inset-0 items-center justify-center bg-black/30">
              <Loader2 size={24} color={colors.white} strokeWidth={2.5} />
            </View>
          </View>
        ))}

        {/* Add button — hidden when at capacity */}
        {value.length + uploading.length < max ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Add photos"
            onPress={add}
            disabled={isUploading}
            className="h-[84px] w-[84px] items-center justify-center rounded-[12px] border border-dashed border-card-border bg-card-bg"
          >
            {isUploading ? (
              <Loader2 size={20} color={colors.brand.primary} strokeWidth={2} />
            ) : (
              <Upload size={20} color={colors.ink.muted} strokeWidth={2} />
            )}
          </Pressable>
        ) : null}
      </View>
    </>
  );
}
