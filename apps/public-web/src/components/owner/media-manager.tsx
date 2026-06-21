'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { 
  generateOwnerMediaUploadUrl, 
  createOwnerListingMedia, 
  setOwnerPrimaryMedia, 
  deleteOwnerMedia 
} from '@kiraylink/api/public/owner-media';
import { ImagePlus, X, Star, Loader2, Image as ImageIcon, AlertTriangle } from 'lucide-react';
import Image from 'next/image';

export function MediaManager({ listingId, initialMedia }: { listingId: string, initialMedia: any[] }) {
  const router = useRouter();
  const [media, setMedia] = useState(initialMedia);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ total: number, completed: number } | null>(null);
  const [error, setError] = useState('');

  const MAX_FILES = 10;
  
  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError('');

    const fileArray = Array.from(files);
    
    if (media.length + fileArray.length > MAX_FILES) {
      setError(`You can only upload up to ${MAX_FILES} photos. You have space for ${MAX_FILES - media.length} more.`);
      return;
    }

    const validFiles = fileArray.filter(f => {
      if (f.size > 5 * 1024 * 1024) {
        setError(prev => prev + `\n${f.name} exceeds 5MB limit.`);
        return false;
      }
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
        setError(prev => prev + `\n${f.name} is not a valid format (JPEG/PNG/WebP only).`);
        return false;
      }
      return true;
    });

    if (validFiles.length === 0) return;

    setIsUploading(true);
    setUploadProgress({ total: validFiles.length, completed: 0 });

    for (let i = 0; i < validFiles.length; i++) {
      const file = validFiles[i];
      try {
        const { data: urlData, error: urlError } = await generateOwnerMediaUploadUrl(listingId, file.type);
        if (urlError || !urlData) throw new Error(urlError || 'Failed to get upload URL');

        const uploadRes = await fetch(urlData.signedUrl, {
          method: 'PUT',
          headers: { 'Content-Type': file.type },
          body: file,
        });

        if (!uploadRes.ok) throw new Error('Storage upload failed');

        const { data: dbData, error: dbError } = await createOwnerListingMedia(listingId, urlData.storagePath);
        if (dbError || !dbData) throw new Error(dbError || 'DB registration failed');

        // Add optimistic preview
        const newMedia = {
          id: dbData.id,
          listing_id: listingId,
          watermark_status: 'pending',
          is_primary: media.length === 0 && i === 0,
          preview_url: URL.createObjectURL(file), // Local preview since it's just uploaded
        };
        setMedia(prev => [...prev, newMedia]);
      } catch (err: any) {
        setError(prev => prev + `\nFailed to upload ${file.name}: ${err.message}`);
      } finally {
        setUploadProgress(prev => prev ? { ...prev, completed: prev.completed + 1 } : null);
      }
    }

    setIsUploading(false);
    setTimeout(() => { setUploadProgress(null); router.refresh(); }, 1500);
  };

  const handleSetPrimary = async (mediaId: string) => {
    try {
      setMedia(prev => prev.map(m => ({ ...m, is_primary: m.id === mediaId })));
      const res = await setOwnerPrimaryMedia(mediaId, listingId);
      if (res.error) throw new Error(res.error);
    } catch (err: any) {
      setError('Failed to set primary photo.');
      router.refresh();
    }
  };

  const handleDelete = async (mediaId: string) => {
    try {
      setMedia(prev => prev.filter(m => m.id !== mediaId));
      const res = await deleteOwnerMedia(mediaId, listingId);
      if (res.error) throw new Error(res.error);
    } catch (err: any) {
      setError('Failed to delete photo.');
      router.refresh();
    }
  };

  return (
    <div className="space-y-8">
      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 p-4 text-sm text-rose-700 whitespace-pre-wrap">
          {error}
        </div>
      )}

      {/* Upload Zone */}
      <div className="relative">
        <input 
          type="file" 
          multiple 
          accept="image/jpeg,image/png,image/webp"
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10 disabled:cursor-not-allowed"
          onChange={(e) => handleFiles(e.target.files)}
          disabled={isUploading || media.length >= MAX_FILES}
        />
        <div className={`rounded-2xl border-2 border-dashed flex flex-col items-center justify-center py-12 transition-colors ${
          media.length >= MAX_FILES ? 'border-slate-200 bg-slate-50' : 'border-indigo-200 bg-indigo-50/50 hover:bg-indigo-50'
        }`}>
          <div className="rounded-full bg-indigo-100 p-4 text-indigo-600 mb-4">
            <ImagePlus size={32} />
          </div>
          <p className="text-lg font-bold text-slate-900">Drag & drop photos here</p>
          <p className="text-sm text-slate-500 mt-1">or click to browse from your device</p>
          <p className="text-xs text-slate-400 mt-4">JPEG, PNG, WebP up to 5MB. {media.length}/{MAX_FILES} uploaded.</p>
        </div>
      </div>

      {/* Progress Bar */}
      {uploadProgress && (
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm">
          <div className="flex justify-between text-sm font-semibold mb-2 text-slate-700">
            <span>Uploading...</span>
            <span>{uploadProgress.completed} / {uploadProgress.total}</span>
          </div>
          <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
            <div 
              className="bg-indigo-600 h-2 transition-all duration-300" 
              style={{ width: `${(uploadProgress.completed / uploadProgress.total) * 100}%` }}
            ></div>
          </div>
          {uploadProgress.completed === uploadProgress.total && (
            <p className="text-xs text-emerald-600 font-bold mt-2 text-center">All photos uploaded!</p>
          )}
        </div>
      )}

      {/* Media Grid */}
      {media.length > 0 ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
          {media.map((m) => (
            <div key={m.id} className={`group relative aspect-[4/3] rounded-xl overflow-hidden border-2 ${m.is_primary ? 'border-indigo-600 shadow-md' : 'border-slate-200 hover:border-indigo-300'}`}>
              {m.preview_url ? (
                <Image src={m.preview_url} alt="Listing preview" fill className="object-cover bg-slate-100" unoptimized={m.preview_url.startsWith('blob:')} />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400"><ImageIcon size={32} /></div>
              )}
              
              <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/60 opacity-0 group-hover:opacity-100 transition-opacity">
                {/* Top Actions */}
                <div className="absolute top-2 right-2 flex gap-2">
                  <button onClick={() => handleDelete(m.id)} className="p-1.5 bg-rose-500 text-white rounded-lg hover:bg-rose-600 transition-colors shadow-sm" title="Delete">
                    <X size={16} />
                  </button>
                </div>

                {/* Bottom Actions */}
                {!m.is_primary && (
                  <div className="absolute bottom-2 inset-x-2">
                    <button onClick={() => handleSetPrimary(m.id)} className="w-full py-1.5 bg-white/90 text-slate-900 text-xs font-bold rounded-lg hover:bg-white transition-colors shadow-sm">
                      Set as Primary
                    </button>
                  </div>
                )}
              </div>

              {m.is_primary && (
                <div className="absolute top-2 left-2 bg-indigo-600 text-white text-xs font-bold px-2 py-1 rounded shadow-sm flex items-center gap-1">
                  <Star size={12} fill="currentColor" /> Primary
                </div>
              )}

              {/* Watermark Status Badges */}
              {m.watermark_status === 'pending' && (
                <div className="absolute bottom-2 left-2 right-2 text-center bg-amber-500/90 backdrop-blur-sm text-white text-xs font-bold px-2 py-1.5 rounded-lg shadow-sm">
                  Watermarking...
                </div>
              )}
              {m.watermark_status === 'failed' && (
                <div className="absolute bottom-2 left-2 right-2 flex flex-col items-center justify-center bg-rose-600/90 backdrop-blur-sm text-white text-xs font-bold px-2 py-1.5 rounded-lg shadow-sm">
                  <AlertTriangle size={14} className="mb-0.5" />
                  Watermark failed
                  <span className="font-normal text-[10px] mt-0.5">Contact support</span>
                </div>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="py-12 text-center border border-slate-100 bg-white rounded-2xl">
          <ImageIcon className="mx-auto h-12 w-12 text-slate-300 mb-3" />
          <h3 className="text-sm font-semibold text-slate-900">No photos uploaded</h3>
          <p className="text-sm text-slate-500 mt-1">Properties with high-quality photos get more leads.</p>
        </div>
      )}
    </div>
  );
}
