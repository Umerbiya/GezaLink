'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Share2, Check } from 'lucide-react';

/** Copies the public listing URL to the clipboard for quick sharing (§3.8). */
export function ShareListingButton({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Clipboard API unavailable (insecure context) — fall back to a prompt.
      window.prompt('Copy listing link', url);
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Button
      onClick={copy}
      variant="outline"
      size="sm"
      className="border-border text-muted-foreground hover:text-foreground shrink-0"
    >
      {copied ? <Check className="h-4 w-4 mr-1 text-emerald-400" /> : <Share2 className="h-4 w-4 mr-1" />}
      {copied ? 'Copied' : 'Share'}
    </Button>
  );
}
