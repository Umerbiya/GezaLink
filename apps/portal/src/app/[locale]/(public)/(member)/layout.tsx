import { redirect } from 'next/navigation';
import { getPublicAuthState } from '@Gezalink/api/public/member-account';
import { getAccountFlags } from '@/lib/billing-records';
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
  // The nav drops the pages whose release flag is off for this person (`lib/account-links.ts`).
  const flags = await getAccountFlags();

  return (
    <PageContainer className="grid gap-6 py-6 sm:py-8 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-10 lg:py-10">
      <aside className="min-w-0 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto lg:self-start">
        <div className="rounded-2xl border border-border bg-card p-2 shadow-sm">
          <AccountNav flags={flags} />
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
