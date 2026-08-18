import { SiteHeader } from '@/components/marketplace/site-header';
import { SiteFooter } from '@/components/marketplace/site-footer';
import { AuthModalHost } from '@/components/marketplace/auth-modal-host';
import { AuthIntentOpener } from '@/components/marketplace/auth-intent-opener';

/**
 * Public marketplace chrome. The `.marketplace` class scopes the emerald brand
 * theme (light + dark) to the consumer site so it never touches the admin. The
 * gated auth modal mounts here so any listing action can trigger it without a
 * route change.
 */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="marketplace flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />
      <main className="flex-1">{children}</main>
      <SiteFooter />
      <AuthModalHost />
      <AuthIntentOpener />
    </div>
  );
}
