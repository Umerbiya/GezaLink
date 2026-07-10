/**
 * WatermarkStamper
 *
 * Renders a fully off-screen view containing the processed image + "GezaLink"
 * SVG watermark overlay, then captures it via react-native-view-shot and
 * converts to WebP via expo-image-manipulator, returning the base64 directly
 * so the caller can upload without any file:// fetch.
 *
 * Usage:
 *   const stamperRef = useRef<WatermarkStamperRef>(null);
 *   const { base64 } = await stamperRef.current!.stamp(uri, width, height, fallbackBase64);
 */
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { Image } from 'expo-image';
import React, { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';
import Svg, { Defs, LinearGradient, Rect, Stop, Text as SvgText } from 'react-native-svg';

export type StampResult = {
  /** base64-encoded WebP (no data-URI prefix). Use this for upload. */
  base64: string;
  /** Local file URI of the watermarked WebP (for display preview if needed). */
  uri: string;
};

export type WatermarkStamperRef = {
  /**
   * Renders the image + watermark off-screen, captures it, and returns
   * a base64-encoded WebP string ready for upload.
   *
   * @param uri           Processed WebP file URI from processImage().
   * @param width         Pixel width of the processed image.
   * @param height        Pixel height of the processed image.
   * @param fallbackBase64 The base64 from processImage() — used if capture fails.
   */
  stamp(uri: string, width: number, height: number, fallbackBase64: string): Promise<StampResult>;
};

type Job = { uri: string; width: number; height: number; fallbackBase64: string };

const WatermarkStamper = forwardRef<WatermarkStamperRef>((_, ref) => {
  const viewRef = useRef<View>(null);
  const resolveRef = useRef<((r: StampResult) => void) | null>(null);
  const jobRef = useRef<Job | null>(null);
  const [job, setJob] = useState<Job | null>(null);

  useImperativeHandle(ref, () => ({
    stamp(uri, width, height, fallbackBase64) {
      return new Promise<StampResult>((resolve) => {
        resolveRef.current = resolve;
        const j = { uri, width, height, fallbackBase64 };
        jobRef.current = j;
        setJob(j);
      });
    },
  }));

  const handleLoad = async () => {
    if (!viewRef.current || !resolveRef.current || !jobRef.current) return;

    const currentJob = jobRef.current;
    const resolve = resolveRef.current;

    // Give the SVG overlay one extra frame to paint before capture.
    await new Promise((r) => setTimeout(r, 100));

    try {
      // view-shot valid formats: png | jpg | webm | raw  (NOT webp).
      // Capture as JPEG then convert to WebP via manipulateAsync which
      // also gives us base64 — no fetch(file://) needed.
      const capturedJpeg = await captureRef(viewRef, {
        format: 'jpg',
        quality: 0.95,
        result: 'tmpfile',
      });

      const result = await manipulateAsync(capturedJpeg, [], {
        format: SaveFormat.WEBP,
        compress: 0.88,
        base64: true, // ← get base64 directly; avoids unreliable fetch(file://)
      });

      resolve({
        uri: result.uri,
        base64: result.base64 ?? currentJob.fallbackBase64,
      });
    } catch {
      // Capture failed — fall back to the pre-watermark processImage base64.
      resolve({
        uri: currentJob.uri,
        base64: currentJob.fallbackBase64,
      });
    } finally {
      resolveRef.current = null;
      jobRef.current = null;
      setJob(null);
    }
  };

  if (!job) return null;

  const { uri, width, height } = job;
  const displayW = Math.min(width, 1080);
  const displayH = Math.round((height / width) * displayW);

  const fontSize = Math.round(displayW * 0.045);
  const padding = Math.round(fontSize * 0.8);
  const stripH = fontSize + padding * 2;

  return (
    <View
      ref={viewRef}
      style={[styles.offscreen, { width: displayW, height: displayH }]}
      collapsable={false}
    >
      <Image
        source={{ uri }}
        style={{ width: displayW, height: displayH }}
        contentFit="cover"
        onLoad={handleLoad}
      />
      <Svg
        style={StyleSheet.absoluteFill}
        width={displayW}
        height={displayH}
        viewBox={`0 0 ${displayW} ${displayH}`}
      >
        <Defs>
          <LinearGradient id="wm-grad" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#000000" stopOpacity="0" />
            <Stop offset="1" stopColor="#000000" stopOpacity="0.55" />
          </LinearGradient>
        </Defs>
        <Rect
          x={0}
          y={displayH - stripH * 2}
          width={displayW}
          height={stripH * 2}
          fill="url(#wm-grad)"
        />
        <SvgText
          x={displayW - padding}
          y={displayH - padding}
          textAnchor="end"
          fill="white"
          fillOpacity={0.85}
          fontSize={fontSize}
          fontWeight="bold"
          fontFamily="System"
          letterSpacing={1}
        >
          GezaLink
        </SvgText>
      </Svg>
    </View>
  );
});

WatermarkStamper.displayName = 'WatermarkStamper';
export default WatermarkStamper;

const styles = StyleSheet.create({
  offscreen: {
    position: 'absolute',
    top: -9999,
    left: -9999,
    overflow: 'hidden',
  },
});
