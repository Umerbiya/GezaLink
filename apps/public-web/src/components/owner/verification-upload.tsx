'use client';

import { useState } from 'react';
import { generateOwnershipUploadUrl, submitOwnershipDocument } from '@kiraylink/api/public/owner-verification';
import { useRouter } from 'next/navigation';
import { FileText, Loader2, UploadCloud, AlertCircle } from 'lucide-react';

export function VerificationUpload({ listingId }: { listingId: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [documentType, setDocumentType] = useState('karta_certificate');
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selected = e.target.files[0];
      if (selected.size > 10 * 1024 * 1024) {
        setError('File size must be under 10MB.');
        setFile(null);
        return;
      }
      if (!['image/jpeg', 'image/png', 'application/pdf'].includes(selected.type)) {
        setError('Only JPEG, PNG, or PDF files are allowed.');
        setFile(null);
        return;
      }
      setFile(selected);
      setError('');
    }
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!file) {
      setError('Please select a document to upload.');
      return;
    }

    setIsUploading(true);

    try {
      // 1. Get signed URL
      const { data: urlData, error: urlError } = await generateOwnershipUploadUrl(listingId, file.type);
      if (urlError || !urlData) {
        throw new Error(urlError || 'Failed to initialize upload.');
      }

      // 2. Upload to Supabase Storage directly via the signed URL
      const uploadRes = await fetch(urlData.signedUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': file.type,
        },
        body: file,
      });

      if (!uploadRes.ok) {
        throw new Error('Failed to upload file to storage.');
      }

      // 3. Complete Submission (Server computes hash and checks duplicates)
      const submitRes = await submitOwnershipDocument(listingId, urlData.storagePath);
      if (submitRes.error) {
        if (submitRes.error === 'DUPLICATE_DOCUMENT') {
          throw new Error('This document was previously submitted for another listing. Please use a unique document.');
        }
        throw new Error(submitRes.error);
      }

      setFile(null);
      router.refresh();
    } catch (err: any) {
      setError(err.message || 'An error occurred during submission.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 sm:p-8">
      <h3 className="text-lg font-bold text-slate-900 mb-4">Upload Ownership Proof</h3>
      
      {error && (
        <div className="mb-6 flex items-start gap-3 rounded-lg bg-rose-50 border border-rose-200 p-4 text-sm text-rose-800">
          <AlertCircle className="h-5 w-5 text-rose-600 mt-0.5 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      <form onSubmit={handleUpload} className="space-y-6">
        <div>
          <label className="block text-sm font-medium text-slate-700 mb-1">Document Type</label>
          <select 
            className="w-full rounded-lg border border-slate-300 p-3 outline-none focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600"
            value={documentType}
            onChange={e => setDocumentType(e.target.value)}
          >
            <option value="karta_certificate">Karta Certificate</option>
            <option value="title_deed">Title Deed</option>
            <option value="national_id">National ID</option>
            <option value="business_registration">Business Registration</option>
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 mb-2">
            Select File
          </label>
          <div className="flex justify-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-8 hover:bg-slate-50 transition-colors">
            <div className="text-center">
              <FileText className="mx-auto h-10 w-10 text-slate-300" aria-hidden="true" />
              <div className="mt-4 flex text-sm justify-center leading-6 text-slate-600">
                <label
                  htmlFor="file-upload"
                  className="relative cursor-pointer rounded-md font-semibold text-indigo-600 focus-within:outline-none focus-within:ring-2 focus-within:ring-indigo-600 focus-within:ring-offset-2 hover:text-indigo-500"
                >
                  <span>Choose a file</span>
                  <input id="file-upload" name="file-upload" type="file" className="sr-only" onChange={handleFileChange} accept="image/jpeg,image/png,application/pdf" />
                </label>
                <p className="pl-1">or drag and drop</p>
              </div>
              <p className="text-xs leading-5 text-slate-500 mt-1">JPEG, PNG, or PDF up to 10MB</p>
              
              {file && (
                <div className="mt-4 inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-sm font-medium text-indigo-700">
                  <span className="truncate max-w-[200px]">{file.name}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={isUploading || !file}
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
        >
          {isUploading ? <><Loader2 size={18} className="animate-spin" /> Uploading...</> : <><UploadCloud size={18} /> Submit Document</>}
        </button>
      </form>
    </div>
  );
}
