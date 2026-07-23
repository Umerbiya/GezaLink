import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { AuthModalHost } from '@/components/marketplace/auth-modal-host';
import { HeaderAuthButton } from '@/components/marketplace/header-auth-button';

/**
 * Public marketplace chrome — header (brand, primary nav, locale switcher,
 * auth entry) and footer. Guest-accessible; no session required. The gated
 * auth modal host (P2) mounts at this level so any listing action can trigger
 * it without a route change.
 */
export default async function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const nav = await getTranslations('nav');
  const footer = await getTranslations('footer');

  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <Link href="/" className="text-lg font-bold tracking-tight">
            Geza<span className="text-primary">link</span>
          </Link>

          <nav className="hidden items-center gap-6 text-sm font-medium md:flex">
            <Link href="/listings?purpose=sale" className="text-muted-foreground hover:text-foreground">
              {nav('buy')}
            </Link>
            <Link href="/listings?purpose=rent" className="text-muted-foreground hover:text-foreground">
              {nav('rent')}
            </Link>
            <Link href="/owner" className="text-muted-foreground hover:text-foreground">
              {nav('sell')}
            </Link>
            <Link href="/map" className="text-muted-foreground hover:text-foreground">
              {nav('search')}
            </Link>
          </nav>

          <div className="flex items-center gap-3">
            <Link href="/favorites" className="hidden text-sm font-medium text-muted-foreground hover:text-foreground sm:inline">
              {nav('savedHomes')}
            </Link>
            <LocaleSwitcher />
            <HeaderAuthButton signInLabel={nav('signUpLogin')} accountLabel={nav('account')} />
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <AuthModalHost />


      <footer className="border-t border-border bg-muted/30">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <p className="max-w-md text-sm text-muted-foreground">{footer('description')}</p>
          <div className="mt-8 flex flex-wrap gap-x-8 gap-y-3 text-sm">
            <Link href="/company/about" className="text-muted-foreground hover:text-foreground">
              {footer('about')}
            </Link>
            <Link href="/company/contact" className="text-muted-foreground hover:text-foreground">
              {footer('contact')}
            </Link>
            <Link href="/company/terms" className="text-muted-foreground hover:text-foreground">
              {footer('terms')}
            </Link>
            <Link href="/company/privacy" className="text-muted-foreground hover:text-foreground">
              {footer('privacy')}
            </Link>
          </div>
          <p className="mt-8 text-xs text-muted-foreground">
            © {new Date().getFullYear()} Gezalink. {footer('rights')}
          </p>
        </div>
      </footer>
    </div>
  );
}
