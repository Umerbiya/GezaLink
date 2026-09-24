import { getTranslations } from 'next-intl/server';
import { Facebook, Instagram, Send, ShieldCheck } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { BrandIcon } from '@/components/brand/brand-icon';

/**
 * Production footer — brand + social, and Explore / Company / Legal / Brokers
 * columns. Placeholder items (Careers, Blog, Cookie Policy, social handles) are
 * flagged in the delivery notes; they point at the nearest existing page for now.
 */
export async function SiteFooter() {
  const footer = await getTranslations('footer');
  const nav = await getTranslations('nav');

  const columns: { heading: string; links: { label: string; href: string; external?: boolean }[] }[] = [
    {
      heading: footer('explore'),
      links: [
        { label: nav('buy'), href: '/listings?purpose=sale' },
        { label: nav('rent'), href: '/listings?purpose=rent' },
        { label: nav('listProperty'), href: '/owner' },
        { label: nav('search'), href: '/map' },
        { label: footer('browseInventory'), href: '/listings' },
      ],
    },
    {
      heading: footer('company'),
      links: [
        { label: footer('about'), href: '/company/about' },
        { label: footer('contact'), href: '/company/contact' },
        { label: footer('faq'), href: '/company/faq' },
        { label: footer('careers'), href: '/company/contact' },
      ],
    },
    {
      heading: footer('legal'),
      links: [
        { label: footer('terms'), href: '/company/terms' },
        { label: footer('privacy'), href: '/company/privacy' },
        { label: footer('cookies'), href: '/company/privacy' },
      ],
    },
    {
      heading: footer('forBrokers'),
      links: [
        { label: nav('listProperty'), href: '/owner' },
        { label: nav('agentPortal'), href: '/admin' },
      ],
    },
  ];

  const socials = [
    { label: 'Telegram', href: 'https://t.me/gezalink', Icon: Send },
    { label: 'Facebook', href: 'https://facebook.com/gezalink', Icon: Facebook },
    { label: 'Instagram', href: 'https://instagram.com/gezalink', Icon: Instagram },
  ];

  return (
    <footer className="border-t border-border bg-muted/40">
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-6">
          {/* Brand */}
          <div className="lg:col-span-2">
            <span className="flex items-center gap-2 text-xl font-bold tracking-tight">
              <BrandIcon variant="light" className="size-7 shrink-0 dark:hidden" />
              <BrandIcon variant="dark" className="size-7 shrink-0 hidden dark:block" />
              <span>Geza<span className="text-brand">link</span></span>
            </span>
            <p className="mt-3 max-w-xs text-sm text-muted-foreground">{footer('description')}</p>
            <div className="mt-5 flex gap-2">
              {socials.map(({ label, href, Icon }) => (
                <a
                  key={label}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={label}
                  className="grid size-9 place-items-center rounded-full border border-border text-muted-foreground transition-colors hover:border-brand hover:text-brand"
                >
                  <Icon className="size-4" />
                </a>
              ))}
            </div>
          </div>

          {columns.map((col) => (
            <div key={col.heading}>
              <h3 className="text-sm font-semibold">{col.heading}</h3>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((l) => (
                  <li key={l.label}>
                    <Link href={l.href} className="text-sm text-muted-foreground transition-colors hover:text-foreground">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom bar */}
        <div className="mt-14 flex flex-col items-center justify-between gap-4 border-t border-border pt-6 sm:flex-row">
          <p className="text-xs text-muted-foreground">
            © {new Date().getFullYear()} Gezalink. {footer('rights')}
          </p>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <ShieldCheck className="size-3.5 text-brand" /> Every listing Karta-verified
            </span>
            <LocaleSwitcher />
          </div>
        </div>
      </div>
    </footer>
  );
}
