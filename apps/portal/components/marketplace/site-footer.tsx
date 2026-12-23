import type { ComponentType } from 'react';
import { unstable_cache } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { Clock, Facebook, Instagram, Mail, Phone, Send, ShieldCheck, X, type LucideIcon } from 'lucide-react';
import { getContactChannels } from '@Gezalink/api/public/contact-channels';
import { Link } from '@/i18n/navigation';
import { LocaleSwitcher } from '@/components/marketplace/locale-switcher';
import { BrandIcon } from '@/components/brand/brand-icon';
import { BrandWordmark } from '@/components/brand/brand-wordmark';
import { PageContainer } from '@/components/marketplace/page-shell';
import { StoreBadges, configuredStores } from '@/components/marketplace/store-badges';
import { WhenPlansOpen } from '@/components/marketplace/when-plans-open';
import { telLink } from '@/lib/contact-links';
import { BRAND_NAME, SOCIAL_LINKS, SUPPORT_EMAIL, type SocialKey } from '@/lib/site-config';
import { cn } from '@/lib/utils';

/** lucide-react carries no TikTok mark (it dropped brand icons), so this is the official glyph path. */
function TikTokIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M19.6 6.7a4.8 4.8 0 0 1-3.8-4.2V2h-3.4v13.4a2.9 2.9 0 1 1-2-2.8V9.1a6.3 6.3 0 1 0 5.4 6.2V9a8.1 8.1 0 0 0 4.7 1.5V7.1a4.8 4.8 0 0 1-.9-.4Z" />
    </svg>
  );
}

const SOCIAL_ICONS: Record<SocialKey, { label: string; Icon: ComponentType<{ className?: string }> }> = {
  telegram: { label: 'Telegram', Icon: Send },
  facebook: { label: 'Facebook', Icon: Facebook },
  instagram: { label: 'Instagram', Icon: Instagram },
  tiktok: { label: 'TikTok', Icon: TikTokIcon },
  x: { label: 'X', Icon: X },
};

// The same source as /company/contact (`system_configuration`, staff-editable). Cached because the
// footer is on every public page; the public layout's `revalidate` is what refreshes a static page.
const getFooterChannels = unstable_cache(() => getContactChannels(), ['footer-contact-channels'], {
  revalidate: 600,
});

const linkClass =
  'rounded-sm text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50';

/**
 * Marketplace footer: brand + social, then Explore / Company / Legal / Owners / Contact.
 * Every link points at a real page (audit A8): no placeholder Careers or Cookie
 * Policy entries, and no link into the staff dashboard (brokers use the partner
 * app, not /admin). Socials and app-store badges render only when a URL is configured
 * (`lib/site-config.ts`).
 */
export async function SiteFooter() {
  const footer = await getTranslations('footer');
  const nav = await getTranslations('nav');
  const company = await getTranslations('company');
  const channels = await getFooterChannels();

  const columns: { heading: string; links: { label: string; href: string }[] }[] = [
    {
      heading: footer('explore'),
      links: [
        { label: nav('buy'), href: '/listings?purpose=sale' },
        { label: nav('rent'), href: '/listings?purpose=rent' },
        { label: nav('map'), href: '/map' },
        { label: nav('agencies'), href: '/agencies' },
        { label: footer('browseInventory'), href: '/listings' },
      ],
    },
    {
      heading: footer('company'),
      links: [
        { label: footer('about'), href: '/company/about' },
        { label: footer('contact'), href: '/company/contact' },
        { label: footer('help'), href: '/help' },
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
        { label: nav('listProperty'), href: '/dashboard' },
        { label: footer('pricing'), href: '/pricing' },
        { label: nav('savedHomes'), href: '/favorites' },
        { label: nav('savedSearches'), href: '/saved-searches' },
      ],
    },
  ];

  const socials = (Object.keys(SOCIAL_ICONS) as SocialKey[]).flatMap((key) =>
    SOCIAL_LINKS[key] ? [{ ...SOCIAL_ICONS[key], href: SOCIAL_LINKS[key] as string }] : [],
  );
  const hasStores = configuredStores().length > 0;

  const contact: { key: string; Icon: LucideIcon; text: string; href?: string }[] = [
    ...(channels.callCenterPhone
      ? [{ key: 'phone', Icon: Phone, text: channels.callCenterPhone, href: telLink(channels.callCenterPhone) }]
      : []),
    { key: 'email', Icon: Mail, text: SUPPORT_EMAIL, href: `mailto:${SUPPORT_EMAIL}` },
    { key: 'hours', Icon: Clock, text: company('contactHoursValue') },
  ];

  return (
    <footer className="mt-auto border-t border-border bg-muted/40">
      <PageContainer className="py-14 lg:py-16">
        <div className="grid gap-10 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-[minmax(0,1.5fr)_repeat(5,minmax(0,1fr))]">
          {/* Brand */}
          <div className="sm:col-span-2 md:col-span-3 lg:col-span-1">
            <span className="flex items-center gap-2 text-xl font-bold tracking-tight">
              <BrandIcon variant="light" className="size-7 shrink-0 dark:hidden" />
              <BrandIcon variant="dark" className="hidden size-7 shrink-0 dark:block" />
              <BrandWordmark />
            </span>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted-foreground">{footer('description')}</p>
            {socials.length > 0 ? (
              <ul className="mt-5 flex gap-2">
                {socials.map(({ label, href, Icon }) => (
                  <li key={label}>
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={label}
                      className="grid size-10 place-items-center rounded-full border border-border bg-card text-muted-foreground transition-colors outline-none hover:border-brand hover:text-brand-text focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <Icon className="size-4" aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            ) : null}
            {hasStores ? (
              <div className="mt-5">
                <p className="text-sm font-semibold text-foreground">{footer('getTheApp')}</p>
                <StoreBadges className="mt-3" />
              </div>
            ) : null}
          </div>

          {columns.map((col) => (
            <nav key={col.heading} aria-label={col.heading}>
              <p className="text-balance text-sm font-semibold text-foreground">{col.heading}</p>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((l) => {
                  const item = (
                    <li key={l.href}>
                      <Link href={l.href} className={linkClass}>
                        {l.label}
                      </Link>
                    </li>
                  );
                  return l.href === '/pricing' ? <WhenPlansOpen key={l.href}>{item}</WhenPlansOpen> : item;
                })}
              </ul>
            </nav>
          ))}

          <div>
            <p className="text-balance text-sm font-semibold text-foreground">{footer('contact')}</p>
            <ul className="mt-4 space-y-2.5">
              {contact.map(({ key, Icon, text, href }) => (
                <li key={key} className="flex items-start gap-2 text-sm text-muted-foreground">
                  <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
                  {href ? (
                    <a href={href} className={cn(linkClass, 'break-words')}>
                      {text}
                    </a>
                  ) : (
                    <span className="break-words">{text}</span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>

        {/* Bottom bar */}
        <div className="mt-12 flex flex-col items-center justify-between gap-4 border-t border-border pt-6 sm:flex-row">
          <p className="text-xs text-muted-foreground">
            © {new Date().getFullYear()} {BRAND_NAME}. {footer('rights')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-4">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <ShieldCheck className="size-3.5 text-brand-text" aria-hidden /> {footer('trustLine')}
            </span>
            <LocaleSwitcher />
          </div>
        </div>
      </PageContainer>
    </footer>
  );
}
