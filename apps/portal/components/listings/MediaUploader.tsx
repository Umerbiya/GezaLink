'use client';

import React, { useState, useTransition } from 'react';
import { useDropzone } from 'react-dropzone';
import {
  generateUploadUrl, confirmMediaUpload, setPrimaryMedia,
  deleteMedia, reorderMedia, deleteOrphanedUpload,
} from '@kiraylink/api';
import { ImagePlus, X, Star, Loader2, GripVertical, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface MediaItem {
  id: string;
  storage_url: string;
  watermarked_url: string | null;
  is_primary: boolean;
  watermark_status: string;
  sort_order: number;
}

interface MediaUploaderProps {
  listingId: string;
  media: MediaItem[];
  onMediaChange: (media: MediaItem[]) => void;
}

const NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;

function getPublicUrl(storagePath: string) {
  return `${NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/media/${storagePath}`;
}

export function MediaUploader({ listingId, media, onMediaChange }: MediaUploaderProps) {
  const [uploading, setUploading] = useState(false);
  const [uploadErrors, setUploadErrors] = useState<string[]>([]);
  const [isPending, startTransition] = useTransition();
  const [dragIndex, setDragIndex] = useState<number | null>(null);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'image/jpeg': [], 'image/png': [], 'image/webp': [] },
    maxSize: 5 * 1024 * 1024, // 5MB
    maxFiles: 10,
    onDrop: async (acceptedFiles, rejectedFiles) => {
      setUploadErrors([]);
      const errors: string[] = [];

      for (const rejection of rejectedFiles) {
        errors.push(`${rejection.file.name}: ${rejection.errors[0]?.message ?? 'rejected'}`);
      }

      if (acceptedFiles.length === 0) {
        setUploadErrors(errors);
        return;
      }

      setUploading(true);
      let next = media;
      try {
        for (const file of acceptedFiles) {
          const res = await generateUploadUrl(listingId, file.name, file.type);
          if (res.error || !res.data) {
            errors.push(`${file.name}: ${res.error?.message ?? 'failed to prepare upload'}`);
            continue;
          }

          const { signedUrl, path } = res.data;

          const uploadRes = await fetch(signedUrl, {
            method: 'PUT',
            headers: { 'Content-Type': file.type },
            body: file,
          });

          if (!uploadRes.ok) {
            errors.push(`${file.name}: upload to storage failed`);
            continue;
          }

          const confirmRes = await confirmMediaUpload(listingId, path);
          if (confirmRes.error || !confirmRes.data) {
            // The file landed in storage but has no DB record — clean it up so it
            // doesn't linger as an orphaned object.
            await deleteOrphanedUpload(listingId, path);
            errors.push(`${file.name}: ${confirmRes.error?.message ?? 'failed to save'}`);
            continue;
          }

          next = [...next, confirmRes.data as MediaItem];
        }
      } finally {
        onMediaChange(next);
        setUploading(false);
        setUploadErrors(errors);
      }
    }
  });

  const handleSetPrimary = (id: string) => {
    startTransition(async () => {
      const res = await setPrimaryMedia(listingId, id);
      if (res.error) {
        setUploadErrors([`Failed to set cover photo: ${res.error.message}`]);
        return;
      }
      onMediaChange(media.map(m => ({ ...m, is_primary: m.id === id })));
    });
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      const res = await deleteMedia(listingId, id);
      if (res.error) {
        setUploadErrors([`Failed to remove photo: ${res.error.message}`]);
        return;
      }
      onMediaChange(media.filter(m => m.id !== id));
    });
  };

  const handleDrop = (targetIndex: number) => {
    if (dragIndex === null || dragIndex === targetIndex) {
      setDragIndex(null);
      return;
    }
    const reordered = [...media];
    const [moved] = reordered.splice(dragIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    setDragIndex(null);
    onMediaChange(reordered);
    startTransition(async () => {
      const res = await reorderMedia(listingId, reordered.map(m => m.id));
      if (res.error) {
        setUploadErrors([`Failed to save new order: ${res.error.message}`]);
      }
    });
  };

  return (
    <div className="space-y-6">
      <div
        {...getRootProps()}
        className={`border-2 border-dashed rounded-lg p-10 text-center cursor-pointer transition-colors ${
          isDragActive ? 'border-indigo-500 bg-indigo-500/10' : 'border-zinc-800 hover:border-zinc-700 bg-zinc-900/50'
        }`}
      >
        <input {...getInputProps()} />
        <ImagePlus className="h-10 w-10 text-zinc-500 mx-auto mb-3" />
        <p className="text-zinc-300 font-medium">Drag & drop photos here, or click to select</p>
        <p className="text-xs text-zinc-500 mt-1">Max 10 files. JPEG/PNG/WebP only. Max 5MB per file.</p>
        {uploading && (
          <div className="mt-4 flex items-center justify-center text-indigo-400 text-sm">
            <Loader2 className="h-4 w-4 animate-spin mr-2" /> Uploading...
          </div>
        )}
      </div>

      {uploadErrors.length > 0 && (
        <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-md text-sm text-red-400 space-y-1">
          {uploadErrors.map((msg, i) => (
            <div key={i} className="flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{msg}</span>
            </div>
          ))}
        </div>
      )}

      {media.length > 1 && (
        <p className="text-xs text-zinc-500">Drag photos to reorder. The starred photo is the cover image.</p>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {media.map((m, index) => (
          <div
            key={m.id}
            draggable
            onDragStart={() => setDragIndex(index)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => handleDrop(index)}
            onDragEnd={() => setDragIndex(null)}
            className={`relative group rounded-lg overflow-hidden border-2 cursor-grab active:cursor-grabbing ${
              m.is_primary ? 'border-indigo-500' : 'border-zinc-800'
            } ${dragIndex === index ? 'opacity-50' : ''}`}
          >
            <img
              src={m.watermarked_url || getPublicUrl(m.storage_url)}
              alt="Listing Media"
              className="w-full h-32 object-cover"
            />

            <div className="absolute top-2 left-2 h-5 w-5 rounded bg-zinc-950/60 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
              <GripVertical className="h-3.5 w-3.5 text-zinc-300" />
            </div>

            {/* Status overlays */}
            {m.watermark_status === 'pending' && (
              <div className="absolute inset-0 bg-zinc-950/60 flex items-center justify-center text-xs font-medium text-amber-400">
                Watermarking...
              </div>
            )}
            {m.watermark_status === 'failed' && (
              <div className="absolute inset-0 bg-red-950/80 flex items-center justify-center text-xs font-medium text-red-400">
                Watermark Failed
              </div>
            )}

            {/* Actions overlay */}
            <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
              {!m.is_primary && (
                <Button variant="secondary" size="icon" className="h-6 w-6 bg-zinc-900/80 hover:bg-zinc-800" onClick={() => handleSetPrimary(m.id)} disabled={isPending}>
                  <Star className="h-3 w-3 text-zinc-300" />
                </Button>
              )}
              <Button variant="destructive" size="icon" className="h-6 w-6 bg-red-500/80 hover:bg-red-600" onClick={() => handleDelete(m.id)} disabled={isPending}>
                <X className="h-3 w-3 text-white" />
              </Button>
            </div>

            {/* Primary badge */}
            {m.is_primary && (
              <div className="absolute bottom-2 left-2 bg-indigo-500 text-white text-[10px] font-bold px-2 py-0.5 rounded shadow">
                PRIMARY
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
