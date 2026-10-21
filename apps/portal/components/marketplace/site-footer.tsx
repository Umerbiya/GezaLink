import { Suspense } from 'react';
import { getTranslations } from 'next-intl/server';
import { Facebook, Instagram, Send, ShieldCheck } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { BrandIcon } from '@/components/brand/brand-icon';
import { PageContainer } from '@/components/marketplace/page-shell';

/**
 * Marketplace footer: brand + social, then Explore / Company / Legal / Owners.
 * Every link points at a real page (audit A8): no placeholder Careers or Cookie
 * Policy entries, and no link into the staff dashboard (brokers use the partner
 * app, not /admin).
 */
export async function SiteFooter() {
  const footer = await getTranslations('footer');
  const nav = await getTranslations('nav');

  const columns: { heading: string; links: { label: string; href: string }[] }[] = [
    {
      heading: footer('explore'),
      links: [
        { label: nav('buy'), href: '/listings?purpose=sale' },
        { label: nav('rent'), href: '/listings?purpose=rent' },
        { label: nav('deals'), href: '/discounts' },
        { label: nav('map'), href: '/map' },
        { label: footer('browseInventory'), href: '/listings' },
      ],
    },
    {
      heading: footer('company'),
      links: [
        { label: footer('about'), href: '/company/about' },
        { label: footer('contact'), href: '/company/contact' },
        { label: footer('faq'), href: '/company/faq' },
      ],
    },
    {
      heading: footer('legal'),
      links: [
        { label: footer('terms'), href: '/company/terms' },
        { label: footer('privacy'), href: '/company/privacy' },
      ],
    },
    {
      heading: footer('forOwners'),
      links: [
        { label: nav('listProperty'), href: '/owner' },
        { label: nav('savedHomes'), href: '/favorites' },
        { label: nav('savedSearches'), href: '/saved-searches' },
      ],
    },
  ];

  const socials = [
    { label: 'Telegram', href: 'https://t.me/gezalink', Icon: Send },
    { label: 'Facebook', href: 'https://facebook.com/gezalink', Icon: Facebook },
    { label: 'Instagram', href: 'https://instagram.com/gezalink', Icon: Instagram },
  ];

  return (
    <footer className="mt-auto border-t border-border bg-muted/40">
      <PageContainer className="py-14 lg:py-16">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-6">
          {/* Brand */}
          <div className="sm:col-span-2">
            <span className="flex items-center gap-2 text-xl font-bold tracking-tight">
              <BrandIcon variant="light" className="size-7 shrink-0 dark:hidden" />
              <BrandIcon variant="dark" className="hidden size-7 shrink-0 dark:block" />
              <span>
                Geza<span className="text-brand">link</span>
              </span>
            </span>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">{footer('description')}</p>
            <ul className="mt-5 flex gap-2">
              {socials.map(({ label, href, Icon }) => (
                <li key={label}>
                  <a
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={label}
                    className="grid size-9 place-items-center rounded-full border border-border bg-card text-muted-foreground transition-colors hover:border-brand hover:text-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <Icon className="size-4" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {columns.map((col) => (
            <nav key={col.heading} aria-label={col.heading}>
              <h2 className="text-sm font-semibold text-foreground">{col.heading}</h2>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((l) => (
                  <li key={l.href}>
                    <Link
                      href={l.href}
                      className="rounded-sm text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}
        </div>

        {/* Bottom bar */}
        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-border pt-6 sm:flex-row">
          <p className="text-xs text-muted-foreground">
            © {new Date().getFullYear()} Gezalink. {footer('rights')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <ShieldCheck className="size-3.5 text-brand" aria-hidden /> {footer('trustLine')}
            </span>
            <Suspense fallback={null}>
              <LocaleSwitcher />
            </Suspense>
          </div>
        </div>
      </PageContainer>
    </footer>
  );
}
