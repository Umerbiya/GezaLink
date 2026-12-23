'use client';

import { useEffect, useState } from 'react';
import { plansEnabledAction } from '@/lib/flag-actions';

/**
 * Its children only while plans are on sale: `/pricing` answers 404 otherwise, so every link to it sits in this (dec-23 ACC-04).
 * The footer and the help pages are cached, so this asks after load. Reading the flag in them would render every public page per request.
 */
export function WhenPlansOpen({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    plansEnabledAction().then(setOpen, () => {});
  }, []);
  return open ? <>{children}</> : null;
}
