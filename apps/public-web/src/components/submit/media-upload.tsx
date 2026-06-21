'use client';

import { useState, useCallback } from 'react';
import { UploadCloud, X, File, Image as ImageIcon, Loader2 } from 'lucide-react';
import { generatePresignedUrl } from '@/src/app/[locale]/submit/actions';

interface MediaUploadProps {
  onUploadSuccess: (url: string) => void;
  onUploadRemove: (url: string) => void;
  uploadedUrls: string[];
  maxFiles?: number;
  label?: string;
  acceptsPdf?: boolean;
}

export function MediaUpload({ 
  onUploadSuccess, 
  onUploadRemove, 
  uploadedUrls, 
  maxFiles = 5,
  label = "Upload Media",
  acceptsPdf = false,
}: MediaUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const processFile = async (file: File) => {
    // Client-side validation
    const validTypes = acceptsPdf 
      ? ['image/jpeg', 'image/png', 'application/pdf'] 
      : ['image/jpeg', 'image/png'];
    
    if (!validTypes.includes(file.type)) {
      setError(`Invalid file type. Allowed: ${validTypes.join(', ')}`);
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError('File exceeds 5MB limit.');
      return;
    }

    if (uploadedUrls.length >= maxFiles) {
      setError(`Maximum of ${maxFiles} files allowed.`);
      return;
    }

    setIsUploading(true);
    setError(null);

    try {
      // 1. Get Pre-signed URL
      const { uploadUrl, publicUrl, success } = await generatePresignedUrl(file.name, file.type);
      
      if (!success || !uploadUrl || !publicUrl) {
        throw new Error('Failed to securely initialize upload.');
      }

      // 2. Direct upload to S3/R2 via PUT
      // In a real environment: await fetch(uploadUrl, { method: 'PUT', body: file, headers: { 'Content-Type': file.type }});
      // Simulating network delay
      await new Promise(resolve => setTimeout(resolve, 800));

      // 3. Notify parent of success
      onUploadSuccess(publicUrl);
    } catch (err: any) {
      setError(err.message || 'Upload failed. Please try again.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDrop = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      processFile(e.dataTransfer.files[0]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uploadedUrls, maxFiles, acceptsPdf]);

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processFile(e.target.files[0]);
    }
  };

  return (
    <div className="w-full">
      <label className="block text-sm font-medium text-gray-300 mb-2">{label}</label>
      
      {/* Upload Target */}
      {uploadedUrls.length < maxFiles && (
        <div
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 transition-all ${
            isDragging 
              ? 'border-indigo-500 bg-indigo-500/10' 
              : 'border-white/20 bg-gray-900/50 hover:bg-gray-900 hover:border-white/30'
          }`}
        >
          <input
            type="file"
            accept={acceptsPdf ? ".jpg,.jpeg,.png,.pdf" : ".jpg,.jpeg,.png"}
            onChange={handleFileInput}
            disabled={isUploading}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
          
          {isUploading ? (
            <div className="flex flex-col items-center text-indigo-400">
              <Loader2 className="mb-2 h-8 w-8 animate-spin" />
              <span className="text-sm font-medium">Uploading securely...</span>
            </div>
          ) : (
            <div className="flex flex-col items-center text-gray-400">
              <UploadCloud className="mb-2 h-8 w-8" />
              <span className="text-sm font-medium text-white">Click or drag file to this area</span>
              <span className="mt-1 text-xs">JPEG, PNG {acceptsPdf && 'or PDF'} up to 5MB</span>
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-2 text-sm text-rose-400">{error}</p>}

      {/* Uploaded Files Grid */}
      {uploadedUrls.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {uploadedUrls.map((url, idx) => (
            <div key={idx} className="group relative aspect-square rounded-lg border border-white/10 bg-gray-800 overflow-hidden">
              {url.endsWith('.pdf') ? (
                <div className="flex h-full w-full flex-col items-center justify-center text-gray-400 bg-gray-900">
                  <File className="h-8 w-8 mb-1" />
                  <span className="text-[10px]">PDF Document</span>
                </div>
              ) : (
                <div className="flex h-full w-full items-center justify-center bg-gray-900">
                  <ImageIcon className="h-8 w-8 text-gray-500" />
                  <span className="sr-only">Image preview</span>
                </div>
              )}
              
              <button
                type="button"
                onClick={() => onUploadRemove(url)}
                className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm transition-opacity opacity-0 group-hover:opacity-100 hover:bg-rose-500"
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
