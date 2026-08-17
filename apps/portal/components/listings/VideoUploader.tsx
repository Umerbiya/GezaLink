'use client';

import React, { useState, useTransition } from 'react';
import { requestVideoUpload, confirmVideoUpload, deleteMedia } from '@Gezalink/api';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import { Video, X, Loader2, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface VideoItem {
  id: string;
  storage_url: string;
  status: string; // pending | ready | failed
  size_bytes: number | null;
}

interface VideoUploaderProps {
  listingId: string;
  video: VideoItem | null;
  onVideoChange: (video: VideoItem | null) => void;
}

const MAX_BYTES = 50 * 1024 * 1024;
// Server-enforced too (requestVideoUpload) — checked here first so a bad file
// never makes a round trip.
const ACCEPTED_TYPES = new Set(['video/mp4', 'video/webm']);

export function VideoUploader({ listingId, video, onVideoChange }: VideoUploaderProps) {
  const [uploading, setUploading] = useState(false);
  const [progressLabel, setProgressLabel] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const handleFile = async (file: File) => {
    setUploadError(null);
    if (!ACCEPTED_TYPES.has(file.type)) {
      setUploadError('Only MP4 or WebM video is supported.');
      return;
    }
    if (file.size > MAX_BYTES) {
      setUploadError('Video must be under 50MB.');
      return;
    }

    setUploading(true);
    try {
      setProgressLabel('Preparing upload...');
      const presign = await requestVideoUpload(listingId, file.type, file.size);
      if (presign.error || !presign.data) {
        setUploadError(presign.error?.message ?? 'Failed to start upload.');
        return;
      }
      const { mediaId, uploadUrl } = presign.data;

      // Straight to R2 from the browser — the presigned URL is the point of
      // this flow, so a 50MB file never routes through the Next.js/Workers
      // request path.
      setProgressLabel('Uploading...');
      const putRes = await fetch(uploadUrl, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': file.type },
      });
      if (!putRes.ok) {
        setUploadError('Upload to storage failed.');
        return;
      }

      setProgressLabel('Verifying...');
      const confirm = await confirmVideoUpload(mediaId);
      if (confirm.error || !confirm.data) {
        setUploadError(confirm.error?.message ?? 'Upload could not be verified.');
        return;
      }

      onVideoChange({
        id: confirm.data.id,
        storage_url: confirm.data.storage_url,
        status: confirm.data.status,
        size_bytes: confirm.data.size_bytes,
      });
    } catch {
      setUploadError('Network error during upload.');
    } finally {
      setUploading(false);
      setProgressLabel(null);
    }
  };

  const handleDelete = () => {
    if (!video) return;
    startTransition(async () => {
      const res = await deleteMedia(listingId, video.id);
      if (res.error) {
        setUploadError(`Failed to remove video: ${res.error.message}`);
        return;
      }
      onVideoChange(null);
    });
  };

  if (video) {
    const src = resolveMediaUrl(video.storage_url);
    return (
      <div className="space-y-2">
        <div className="relative rounded-lg overflow-hidden border-2 border-border max-w-md">
          {src && <video src={src} controls className="w-full h-48 bg-black" />}
          <Button
            variant="destructive" size="icon"
            className="absolute top-2 right-2 h-6 w-6 bg-red-500/80 hover:bg-red-600"
            onClick={handleDelete} disabled={isPending}
          >
            <X className="h-3 w-3 text-white" />
          </Button>
        </div>
        {video.status === 'pending' && (
          <p className="text-xs text-amber-500">Verifying upload…</p>
        )}
        {uploadError && (
          <p className="text-xs text-red-400 flex items-center gap-1"><AlertCircle className="h-3 w-3" /> {uploadError}</p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <label className="flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-lg p-6 text-center cursor-pointer border-border hover:border-border bg-card/50 max-w-md">
        <input
          type="file" accept="video/mp4,video/webm" className="hidden"
          disabled={uploading}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) handleFile(file);
          }}
        />
        <Video className="h-8 w-8 text-muted-foreground" />
        {uploading ? (
          <span className="flex items-center gap-2 text-sm text-indigo-400">
            <Loader2 className="h-4 w-4 animate-spin" /> {progressLabel}
          </span>
        ) : (
          <>
            <p className="text-sm text-muted-foreground font-medium">Click to select a walkthrough video</p>
            <p className="text-xs text-muted-foreground">MP4 or WebM, max 50MB, one per listing.</p>
          </>
        )}
      </label>
      {uploadError && (
        <p className="text-xs text-red-400 flex items-center gap-1"><AlertCircle className="h-3 w-3" /> {uploadError}</p>
      )}
    </div>
  );
}
