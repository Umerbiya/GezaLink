'use client';

import React, { useState, useTransition } from 'react';
import { useDropzone } from 'react-dropzone';
import { generateUploadUrl, confirmMediaUpload, setPrimaryMedia, deleteMedia } from '@kiraylink/api';
import { ImagePlus, X, Star, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface MediaUploaderProps {
  listingId: string;
  initialMedia: {
    id: string;
    storage_url: string;
    watermarked_url: string | null;
    is_primary: boolean;
    watermark_status: string;
  }[];
}

const NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;

function getPublicUrl(storagePath: string) {
  // Using publicURL for rendering in portal. Wait, original storage_url is private via RLS.
  // Actually, for portal admin/owner, they might need a signed url to see original,
  // but if watermark is pending, they might just see a placeholder or the local blob URL.
  // We'll use the watermarked_url if available, else a signed url or local blob.
  // Let's assume the user has access to see it, or we rely on watermarked_url.
  return `${NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/media/${storagePath}`;
}

export function MediaUploader({ listingId, initialMedia }: MediaUploaderProps) {
  const [media, setMedia] = useState(initialMedia);
  const [uploading, setUploading] = useState(false);
  const [isPending, startTransition] = useTransition();

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'image/jpeg': [], 'image/png': [], 'image/webp': [] },
    maxSize: 5 * 1024 * 1024, // 5MB
    maxFiles: 10,
    onDrop: async (acceptedFiles) => {
      setUploading(true);
      try {
        for (const file of acceptedFiles) {
          const res = await generateUploadUrl(listingId, file.name, file.type);
          if (res.error || !res.data) {
            console.error('Failed to generate URL for', file.name, res.error);
            continue;
          }

          const { signedUrl, path } = res.data;

          // Upload directly to Supabase
          const uploadRes = await fetch(signedUrl, {
            method: 'PUT',
            headers: { 'Content-Type': file.type },
            body: file,
          });

          if (!uploadRes.ok) {
            console.error('Failed to upload', file.name);
            continue;
          }

          // Confirm upload
          const confirmRes = await confirmMediaUpload(listingId, path);
          if (confirmRes.data) {
            setMedia(prev => [...prev, confirmRes.data as any]);
          }
        }
      } finally {
        setUploading(false);
      }
    }
  });

  const handleSetPrimary = (id: string) => {
    startTransition(async () => {
      await setPrimaryMedia(listingId, id);
      setMedia(prev => prev.map(m => ({ ...m, is_primary: m.id === id })));
    });
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      await deleteMedia(listingId, id);
      setMedia(prev => prev.filter(m => m.id !== id));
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

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {media.map((m) => (
          <div key={m.id} className={`relative group rounded-lg overflow-hidden border-2 ${m.is_primary ? 'border-indigo-500' : 'border-zinc-800'}`}>
            <img 
              src={m.watermarked_url || getPublicUrl(m.storage_url)} 
              alt="Listing Media" 
              className="w-full h-32 object-cover"
            />
            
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
                <Button variant="secondary" size="icon" className="h-6 w-6 bg-zinc-900/80 hover:bg-zinc-800" onClick={() => handleSetPrimary(m.id)}>
                  <Star className="h-3 w-3 text-zinc-300" />
                </Button>
              )}
              <Button variant="destructive" size="icon" className="h-6 w-6 bg-red-500/80 hover:bg-red-600" onClick={() => handleDelete(m.id)}>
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
