'use client';

import { useState, useCallback } from 'react';
import { UploadCloud, X, File as FileIcon, Loader2 } from 'lucide-react';
import { uploadPublicSubmissionFile } from '@kiraylink/api/public/submit-media';

interface MediaUploadProps {
  onUploadSuccess: (path: string) => void;
  onUploadRemove: (path: string) => void;
  uploadedUrls: string[];
  maxFiles?: number;
  label?: string;
  acceptsPdf?: boolean;
}

const ERROR_MESSAGES: Record<string, string> = {
  NO_FILE: 'No file selected.',
  EMPTY_FILE: 'That file appears to be empty.',
  FILE_TOO_LARGE: 'File exceeds the 5MB limit.',
  INVALID_FILE_TYPE: 'Unsupported file type.',
  STORAGE_ERROR: 'Upload failed. Please try again.',
  INTERNAL_SERVER_ERROR: 'Something went wrong. Please try again.',
};

export function MediaUpload({
  onUploadSuccess,
  onUploadRemove,
  uploadedUrls,
  maxFiles = 5,
  label = 'Upload Media',
  acceptsPdf = false,
}: MediaUploadProps) {
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Local object-URL previews keyed by storage path (paths are not publicly readable)
  const [previews, setPreviews] = useState<Record<string, string>>({});

  const kind = acceptsPdf ? 'document' : 'photo';

  const processFile = async (file: File) => {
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
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', kind);

      const res = await uploadPublicSubmissionFile(fd);
      if (res.error || !res.data) {
        setError(ERROR_MESSAGES[res.error ?? ''] ?? 'Upload failed. Please try again.');
        return;
      }

      // Keep a local preview so the user sees what they uploaded
      const { path } = res.data;
      if (file.type !== 'application/pdf') {
        setPreviews((p) => ({ ...p, [path]: URL.createObjectURL(file) }));
      }
      onUploadSuccess(path);
    } catch {
      setError('Upload failed. Please try again.');
    } finally {
      setIsUploading(false);
    }
  };

  const handleRemove = (path: string) => {
    setPreviews((p) => {
      if (p[path]) URL.revokeObjectURL(p[path]);
      const next = { ...p };
      delete next[path];
      return next;
    });
    onUploadRemove(path);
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
    e.target.value = '';
  };

  return (
    <div className="w-full">
      <label className="mb-2 block text-sm font-semibold text-slate-700">{label}</label>

      {/* Upload target */}
      {uploadedUrls.length < maxFiles && (
        <div
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`relative flex flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 transition-all ${
            isDragging
              ? 'border-indigo-500 bg-indigo-50'
              : 'border-slate-300 bg-slate-50 hover:border-indigo-300 hover:bg-white'
          }`}
        >
          <input
            type="file"
            accept={acceptsPdf ? '.jpg,.jpeg,.png,.pdf' : '.jpg,.jpeg,.png'}
            onChange={handleFileInput}
            disabled={isUploading}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />

          {isUploading ? (
            <div className="flex flex-col items-center text-indigo-600">
              <Loader2 className="mb-2 h-8 w-8 animate-spin" />
              <span className="text-sm font-medium">Uploading…</span>
            </div>
          ) : (
            <div className="flex flex-col items-center text-slate-500">
              <UploadCloud className="mb-2 h-8 w-8 text-slate-400" />
              <span className="text-sm font-semibold text-slate-700">Click or drag a file here</span>
              <span className="mt-1 text-xs">JPEG, PNG{acceptsPdf && ' or PDF'} up to 5MB</span>
            </div>
          )}
        </div>
      )}

      {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}

      {/* Uploaded files grid */}
      {uploadedUrls.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {uploadedUrls.map((path) => {
            const preview = previews[path];
            const isPdf = path.endsWith('.pdf');
            return (
              <div key={path} className="group relative aspect-square overflow-hidden rounded-lg border border-slate-200 bg-slate-100">
                {isPdf || !preview ? (
                  <div className="flex h-full w-full flex-col items-center justify-center bg-slate-50 text-slate-400">
                    <FileIcon className="mb-1 h-8 w-8" />
                    <span className="text-[10px]">{isPdf ? 'PDF Document' : 'Uploaded'}</span>
                  </div>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={preview} alt="Upload preview" className="h-full w-full object-cover" />
                )}

                <button
                  type="button"
                  onClick={() => handleRemove(path)}
                  className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition-opacity hover:bg-rose-500 group-hover:opacity-100 sm:opacity-0"
                  aria-label="Remove file"
                >
                  <X size={14} />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
