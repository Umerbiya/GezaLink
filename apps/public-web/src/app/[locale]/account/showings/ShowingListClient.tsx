'use client';

import { useState } from 'react';
import { Calendar, Clock, Loader2, XCircle } from 'lucide-react';
import { cancelShowing } from '@kiraylink/api/public/showings';

interface Showing {
  id: string;
  listing_id: string;
  status: string;
  scheduled_at: string | null;
  created_at: string;
  listing: {
    title: string;
  };
  assigned_subcity_admin?: {
    subcity_phone_number: string | null;
    profile: {
      phone_number: string;
    };
  } | null;
}

const statusColors: Record<string, string> = {
  requested: 'bg-blue-100 text-blue-800 border-blue-200',
  dispatched: 'bg-purple-100 text-purple-800 border-purple-200',
  confirmed: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  completed: 'bg-slate-100 text-slate-800 border-slate-200',
  cancelled: 'bg-rose-100 text-rose-800 border-rose-200',
};

export function ShowingListClient({ initialShowings }: { initialShowings: Showing[] }) {
  const [showings, setShowings] = useState(initialShowings);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const handleCancel = async (showingId: string) => {
    if (!confirm('Are you sure you want to cancel this showing request?')) return;
    
    setCancellingId(showingId);
    const res = await cancelShowing(showingId);
    setCancellingId(null);

    if (res.error) {
      alert(`Failed to cancel: ${res.error}`);
    } else {
      setShowings(prev => prev.map(s => s.id === showingId ? { ...s, status: 'cancelled' } : s));
    }
  };

  if (showings.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-sm">
        <Calendar size={48} className="mx-auto text-slate-300" />
        <h3 className="mt-4 text-lg font-medium text-slate-900">No Showing Requests</h3>
        <p className="mt-2 text-slate-500">You haven't scheduled any property showings yet.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {showings.map(showing => {
        const canCancel = showing.status === 'requested' || showing.status === 'dispatched';
        const showAdminContact = ['dispatched', 'confirmed'].includes(showing.status) && showing.assigned_subcity_admin;
        
        const adminPhone = showing.assigned_subcity_admin?.subcity_phone_number || showing.assigned_subcity_admin?.profile.phone_number;
        let whatsappLink = '';
        if (adminPhone) {
          const cleanPhone = adminPhone.replace(/[^0-9]/g, '');
          whatsappLink = `https://wa.me/${cleanPhone}`;
        }

        return (
          <div key={showing.id} className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusColors[showing.status] || 'bg-slate-100 text-slate-800'}`}>
                  {showing.status}
                </span>
                <span className="text-sm font-medium text-slate-500 flex items-center gap-1.5">
                  <Clock size={14} />
                  {showing.scheduled_at 
                    ? new Date(showing.scheduled_at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) 
                    : 'Pending Schedule'
                  }
                </span>
              </div>
              
              <h3 className="text-base font-bold text-slate-900 line-clamp-1">
                {showing.listing.title}
              </h3>

              {showAdminContact && adminPhone && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-xs font-medium text-slate-500">Assigned Agent:</span>
                  <a href={whatsappLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-bold text-green-600 hover:underline">
                    WhatsApp Agent
                  </a>
                </div>
              )}
            </div>

            <div className="flex items-center gap-3">
              <a 
                href={`/listings/${showing.listing_id}`}
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
              >
                View Listing
              </a>
              {canCancel && (
                <button
                  onClick={() => handleCancel(showing.id)}
                  disabled={cancellingId === showing.id}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-50"
                >
                  {cancellingId === showing.id ? <Loader2 size={16} className="animate-spin" /> : <XCircle size={16} />}
                  Cancel
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
