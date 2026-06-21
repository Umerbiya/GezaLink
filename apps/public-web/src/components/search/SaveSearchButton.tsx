'use client';

import { useState } from 'react';
import { Bookmark, Loader2 } from 'lucide-react';
import { saveSearchAction } from '@kiraylink/api/public/search-actions';

interface SaveSearchButtonProps {
  filtersJson: string; // Serialized filters to save
  rawParams: string;   // For URL regeneration or local storage
}

export function SaveSearchButton({ filtersJson, rawParams }: SaveSearchButtonProps) {
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleSave = async () => {
    setIsSaving(true);
    
    // We try the server action first
    const res = await saveSearchAction(filtersJson, rawParams);
    
    if (res.error === 'UNAUTHENTICATED') {
      // Fallback to local storage for unauthenticated users
      try {
        const stored = localStorage.getItem('kiraylink_saved_searches');
        const searches = stored ? JSON.parse(stored) : [];
        searches.push({
          id: Date.now().toString(),
          name: `Search for ${new URLSearchParams(rawParams).get('purpose') || 'listings'}`,
          filters: JSON.parse(filtersJson),
          rawParams,
          created_at: new Date().toISOString()
        });
        localStorage.setItem('kiraylink_saved_searches', JSON.stringify(searches));
        setSaved(true);
      } catch (err) {
        console.error('Failed to save to local storage', err);
      }
    } else if (res.error) {
      alert(`Failed to save search: ${res.error}`);
    } else {
      setSaved(true);
    }
    
    setIsSaving(false);
  };

  return (
    <button
      onClick={handleSave}
      disabled={isSaving || saved}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
        saved 
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700' 
          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Bookmark size={16} className={saved ? 'fill-emerald-500 text-emerald-500' : ''} />}
      {saved ? 'Search Saved' : 'Save this search'}
    </button>
  );
}
