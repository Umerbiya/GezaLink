import { buttonVariants } from '@/components/ui/button';
import { APP_STORE_LINKS } from '@/lib/site-config';
import { cn } from '@/lib/utils';

const STORES = [
  { key: 'googlePlay', label: 'Google Play' },
  { key: 'appStore', label: 'App Store' },
] as const;

/** The stores that actually have a published listing (`APP_STORE_LINKS`; an unset one is skipped). */
export function configuredStores(): { key: 'googlePlay' | 'appStore'; label: string; href: string }[] {
  return STORES.flatMap((s) => {
    const href = APP_STORE_LINKS[s.key];
    return href ? [{ ...s, href }] : [];
  });
}

/**
 * One link per published app store. Renders nothing when neither app is published yet, so a page
 * never shows a dead badge. Store names are brands and are not translated.
 *
 * `tone="onBrand"` is for a brand-coloured band (white outline); the default is for a card or
 * the page background.
 */
export function StoreBadges({
  tone = 'default',
  className,
}: {
  tone?: 'default' | 'onBrand';
  className?: string;
}) {
  const stores = configuredStores();
  if (stores.length === 0) return null;
  return (
    <ul className={cn('flex flex-wrap items-center gap-2', className)}>
      {stores.map((s) => (
        <li key={s.key}>
          <a
            href={s.href}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({
              variant: 'outline',
              size: 'md',
              shape: 'pill',
              className:
                tone === 'onBrand'
                  ? 'border-white/40 bg-transparent font-semibold text-primary-foreground hover:bg-white/10 hover:text-primary-foreground'
                  : 'font-semibold',
            })}
          >
            {s.label}
          </a>
        </li>
      ))}
    </ul>
  );
}
