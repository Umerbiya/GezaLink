'use client';

import { useState } from 'react';
import { Bookmark, Check, Loader2 } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { saveSearchAction } from '@kiraylink/api/public/search-actions';

export function SaveSearchCTA({ authenticated }: { authenticated: boolean }) {
  const searchParams = useSearchParams();
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const filters: Record<string, any> = {};
      searchParams.forEach((val, key) => {
        if (key.endsWith('[]')) {
          const baseKey = key.slice(0, -2);
          if (!filters[baseKey]) filters[baseKey] = [];
          filters[baseKey].push(val);
        } else {
          // Parse numbers/booleans if needed, or keep string for now
          // The API expects structured object, but local storage doesn't care.
          // For simplicity we just dump the searchParams string
          filters[key] = val;
        }
      });

      const name = `Search from ${new Date().toLocaleDateString()}`;
      
      if (authenticated) {
        await saveSearchAction(JSON.stringify(filters), searchParams.toString());
      } else {
        const stored = localStorage.getItem('kiraylink_saved_searches');
        const list = stored ? JSON.parse(stored) : [];
        list.push({ name, filters, created_at: new Date().toISOString() });
        localStorage.setItem('kiraylink_saved_searches', JSON.stringify(list));
      }
      setSaved(true);
    } catch (e) {
      console.error(e);
      alert('Failed to save search.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <button
      onClick={handleSave}
      disabled={isSaving || saved}
      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 transition-colors disabled:opacity-50"
    >
      {isSaving ? <Loader2 size={14} className="animate-spin text-slate-400" /> : saved ? <Check size={14} className="text-emerald-500" /> : <Bookmark size={14} className="text-indigo-500" />}
      {saved ? 'Saved' : 'Save this search'}
    </button>
  );
}
