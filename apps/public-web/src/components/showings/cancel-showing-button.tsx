'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { cancelShowing } from '@kiraylink/api/public/showings';
import { Loader2, XCircle } from 'lucide-react';

export function CancelShowingButton({ showingId }: { showingId: string }) {
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const handleCancel = async () => {
    if (!confirm('Are you sure you want to cancel this showing request?')) return;
    
    setIsLoading(true);
    const res = await cancelShowing(showingId);
    setIsLoading(false);
    
    if (res.error) {
      alert(`Failed to cancel: ${res.error}`);
    } else {
      router.refresh();
    }
  };

  return (
    <button
      onClick={handleCancel}
      disabled={isLoading}
      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-600 transition-colors hover:bg-rose-100 disabled:opacity-50"
    >
      {isLoading ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
      Cancel Showing
    </button>
  );
}
