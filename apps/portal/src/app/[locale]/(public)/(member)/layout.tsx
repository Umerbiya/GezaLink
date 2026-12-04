import { redirect } from 'next/navigation';
import { getPublicAuthState } from '@Gezalink/api/public/tenant-account';
import { isFlagEnabled } from '@/lib/flags';
import { AccountNav } from '@/components/marketplace/account-nav';
import { SignOutButton } from '@/components/marketplace/sign-out-button';
import { PageContainer } from '@/components/marketplace/page-shell';

/**
 * Signed-in tenant shell for /account, /offers, /viewings and
 * /notifications. A route group, so URLs are unchanged; it exists so every
 * AccountNav link keeps the sidebar (audit B4) instead of half of them
 * dropping into a differently sized standalone page.
 *
 * Server-validated guard (the source of truth): middleware only checks cookie
 * presence. Unauthenticated visitors are sent to the home-page auth modal
 * (`?signin=1`, consumed by AuthIntentOpener). Each page keeps its own
 * lapsed-session redirect, which carries its precise `redirect=` target.
 *
 * Favorites and saved searches stay outside: they are guest-first features
 * that work without an account.
 */
export default async function MemberLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const { userId } = await getPublicAuthState();
  if (!userId) redirect(`/${locale}?signin=1&redirect=/account`);
  // S5.2: the offers pages ship behind `v2_offers`; the nav shows them only while the flag is on for this person.
  const offersEnabled = await isFlagEnabled('v2_offers');
  // S5.3: the same for the viewings pages, behind `v2_viewings`.
  const viewingsEnabled = await isFlagEnabled('v2_viewings');
  // S5.6: the inbox, behind `v2_messaging`.
  const messagingEnabled = await isFlagEnabled('v2_messaging');

  return (
    <PageContainer className="grid gap-6 py-6 sm:py-8 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10 lg:py-10">
      <aside className="lg:sticky lg:top-24 lg:self-start">
        <div className="rounded-2xl border border-border bg-card p-2 shadow-sm">
          <AccountNav offersEnabled={offersEnabled} viewingsEnabled={viewingsEnabled} messagingEnabled={messagingEnabled} />
          <div className="mt-2 hidden border-t border-border pt-2 lg:block">
            <SignOutButton />
          </div>
        </div>
      </aside>
      <div className="min-w-0">
        {children}
        <div className="mt-12 border-t border-border pt-4 lg:hidden">
          <SignOutButton />
        </div>
      </div>
    </PageContainer>
  );
}
