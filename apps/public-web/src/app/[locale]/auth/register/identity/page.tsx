'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { generateIdentityUploadUrl, submitIdentityDocument } from '@kiraylink/api/public/owner-auth';
import { Shield, FileText } from 'lucide-react';

export default function IdentityUploadPage() {
  const [file, setFile] = useState<File | null>(null);
  const [nationalIdNumber, setNationalIdNumber] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const selected = e.target.files[0];
      if (selected.size > 5 * 1024 * 1024) {
        setError('File size must be under 5MB.');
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

  const computeHash = async (file: File): Promise<string> => {
    const buffer = await file.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!file) {
      setError('Please select a document to upload.');
      return;
    }

    setIsLoading(true);

    try {
      // 1. Get signed URL
      const { data: urlData, error: urlError } = await generateIdentityUploadUrl({
        fileName: file.name,
        contentType: file.type,
      });

      if (urlError || !urlData) {
        throw new Error(urlError || 'Failed to initialize upload.');
      }

      // 2. Compute Hash
      const fileHash = await computeHash(file);

      // 3. Upload to storage using the signed URL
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

      // 4. Save to database
      const saveRes = await submitIdentityDocument({
        storagePath: urlData.storagePath,
        fileHash,
        nationalIdNumber: nationalIdNumber.trim() || undefined,
      });

      if (saveRes.error) {
        throw new Error(saveRes.error);
      }

      router.push('/auth/register/complete');
    } catch (err: any) {
      setError(err.message || 'An error occurred during upload.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSkip = () => {
    router.push('/auth/register/complete');
  };

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-slate-50 px-4 py-12 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-white p-8 shadow-sm border border-slate-100">
        <div>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <Shield size={24} />
          </div>
          <h2 className="text-center text-2xl font-extrabold tracking-tight text-slate-900">
            Verify Your Identity
          </h2>
          <p className="mt-2 text-center text-sm text-slate-500">
            Upload your National ID, Business Registration, or Passport. This builds trust with prospects.
          </p>
        </div>

        <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
          {error && (
            <div className="rounded-md bg-red-50 p-4 text-sm text-red-700">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="nationalIdNumber" className="block text-sm font-medium text-slate-700">
              ID Number (Optional)
            </label>
            <div className="mt-2">
              <input
                id="nationalIdNumber"
                name="nationalIdNumber"
                type="text"
                className="block w-full rounded-xl border border-slate-300 py-3 px-4 text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:ring-1 focus:ring-indigo-600 sm:text-sm outline-none"
                placeholder="e.g. 1234567890"
                value={nationalIdNumber}
                onChange={(e) => setNationalIdNumber(e.target.value)}
              />
            </div>
          </div>

          <div className="mt-4">
            <label className="block text-sm font-medium text-slate-700 mb-2">
              Identity Document
            </label>
            <div className="flex justify-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-8 hover:bg-slate-50 transition-colors">
              <div className="text-center">
                <FileText className="mx-auto h-12 w-12 text-slate-300" aria-hidden="true" />
                <div className="mt-4 flex text-sm leading-6 text-slate-600 justify-center">
                  <label
                    htmlFor="file-upload"
                    className="relative cursor-pointer rounded-md bg-white font-semibold text-indigo-600 focus-within:outline-none focus-within:ring-2 focus-within:ring-indigo-600 focus-within:ring-offset-2 hover:text-indigo-500"
                  >
                    <span>Upload a file</span>
                    <input id="file-upload" name="file-upload" type="file" className="sr-only" onChange={handleFileChange} accept="image/jpeg,image/png,application/pdf" />
                  </label>
                </div>
                <p className="text-xs leading-5 text-slate-500 mt-1">JPEG, PNG, or PDF up to 5MB</p>
                {file && (
                  <p className="text-sm font-medium text-emerald-600 mt-2 truncate max-w-xs">{file.name}</p>
                )}
              </div>
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="submit"
              disabled={isLoading || !file}
              className="flex w-full justify-center rounded-xl bg-indigo-600 px-4 py-3.5 text-sm font-bold text-white shadow-sm hover:bg-indigo-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
            >
              {isLoading ? 'Uploading...' : 'Submit Document'}
            </button>
            <button
              type="button"
              onClick={handleSkip}
              disabled={isLoading}
              className="flex w-full justify-center rounded-xl bg-white px-4 py-3 text-sm font-semibold text-slate-600 shadow-sm border border-slate-200 hover:bg-slate-50 transition-all"
            >
              Skip for now
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
