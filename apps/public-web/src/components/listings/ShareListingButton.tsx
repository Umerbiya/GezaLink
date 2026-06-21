'use client';

import { Share2 } from 'lucide-react';

interface ShareListingButtonProps {
  title: string;
  subcity: string;
  price: string;
  url: string;
}

export function ShareListingButton({ title, subcity, price, url }: ShareListingButtonProps) {
  const handleShare = async () => {
    const text = `"${title}" in ${subcity} for ${price} - ${url}`;
    
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'KirayLink Property',
          text,
          url,
        });
      } catch (err) {
        console.error('Share failed:', err);
      }
    } else {
      // Fallback to clipboard
      try {
        await navigator.clipboard.writeText(text);
        alert('Link copied to clipboard!');
      } catch (err) {
        console.error('Copy failed:', err);
      }
    }
  };

  return (
    <button 
      type="button" 
      onClick={handleShare}
      id="listing-share-btn" 
      aria-label="Share listing"
      className="flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 shadow-sm transition-colors hover:border-slate-300 hover:text-slate-900"
    >
      <Share2 size={15} /> Share
    </button>
  );
}
