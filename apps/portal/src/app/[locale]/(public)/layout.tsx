import { SiteHeader } from '@/components/marketplace/site-header';
import { SiteFooter } from '@/components/marketplace/site-footer';
import { AuthModalHost } from '@/components/marketplace/auth-modal-host';
import { AuthIntentOpener } from '@/components/marketplace/auth-intent-opener';
import { MarketplaceToaster } from '@/components/marketplace/toaster';

/**
 * Public marketplace chrome. The `.marketplace` class scopes the emerald brand
 * theme (light + dark) to the consumer site so it never touches the admin
 * (overlays inherit it through `body:has(.marketplace)` in globals.css). The
 * gated auth modal mounts here so any listing action can trigger it without a
 * route change.
 *
 * `revalidate` bounds how stale a static page's footer contact column (phone from
 * `system_configuration`) can get; pages that set a shorter one keep it.
 */
export const revalidate = 600;

/**
 * "Continue with Google" is offered only where Google OAuth is configured (Better Auth skips the provider
 * without both values, so the button would fail on every click). Production had neither at the dec-13
 * release; adding them to the portal and api env turns the button on at the next page regeneration.
 */
function googleSignInConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="marketplace flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <SiteFooter />
      <AuthModalHost googleEnabled={googleSignInConfigured()} />
      <AuthIntentOpener />
      <MarketplaceToaster />
    </div>
  );
}
