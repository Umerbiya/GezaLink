import { Suspense } from 'react';
import { SiteHeader } from '@/components/marketplace/site-header';
import { SiteFooter } from '@/components/marketplace/site-footer';
import { AuthModalHost } from '@/components/marketplace/auth-modal-host';
import { AuthIntentOpener } from '@/components/marketplace/auth-intent-opener';

/**
 * Public marketplace chrome. The `.marketplace` class scopes the emerald brand
 * theme (light + dark) to the consumer site so it never touches the admin
 * (overlays inherit it through `body:has(.marketplace)` in globals.css). The
 * gated auth modal mounts here so any listing action can trigger it without a
 * route change.
 */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="marketplace flex min-h-screen flex-col bg-background text-foreground">
      {/* The header reads search params (active nav state, locale links). */}
      <Suspense fallback={<div className="h-16 border-b border-transparent" />}>
        <SiteHeader />
      </Suspense>
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <SiteFooter />
      <AuthModalHost />
      <AuthIntentOpener />
    </div>
  );
}
