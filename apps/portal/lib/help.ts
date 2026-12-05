import { BadgeCheck, CreditCard, FilePlus2, ShieldAlert, type LucideIcon } from 'lucide-react';

/**
 * The help centre (S6.3): four topics, each a page under `/help/<topic>` with its words in `messages/*.json` (`help.<topic>`). A topic
 * lists its sections as `{ title, body, items? }` and a few related links, so adding one is a key in the messages and a row here.
 * `badges` renders the badge explainer under its introduction; the others are plain sections.
 */
export const HELP_TOPICS = ['posting', 'payments', 'safety', 'badges'] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

export function isHelpTopic(value: string): value is HelpTopic {
  return (HELP_TOPICS as readonly string[]).includes(value);
}

export const HELP_ICONS: Record<HelpTopic, LucideIcon> = {
  posting: FilePlus2,
  payments: CreditCard,
  safety: ShieldAlert,
  badges: BadgeCheck,
};

/** A section of a help page as it sits in the messages. `items` is an optional bulleted list under the body. */
export interface HelpSection {
  title: string;
  body: string;
  items?: string[];
}

/** Where a topic sends the reader next; `labelKey` is under `help.related`. Paths are locale-less. */
export const HELP_RELATED: Record<HelpTopic, { href: string; labelKey: 'pricing' | 'contact' | 'safety' | 'posting' | 'payments' | 'badges' | 'dashboard' | 'terms' }[]> = {
  posting: [
    { href: '/pricing', labelKey: 'pricing' },
    { href: '/dashboard', labelKey: 'dashboard' },
    { href: '/help/payments', labelKey: 'payments' },
  ],
  payments: [
    { href: '/pricing', labelKey: 'pricing' },
    { href: '/help/posting', labelKey: 'posting' },
    { href: '/company/terms', labelKey: 'terms' },
  ],
  safety: [
    { href: '/help/badges', labelKey: 'badges' },
    { href: '/company/contact', labelKey: 'contact' },
    { href: '/company/terms', labelKey: 'terms' },
  ],
  badges: [
    { href: '/help/safety', labelKey: 'safety' },
    { href: '/pricing', labelKey: 'pricing' },
    { href: '/company/contact', labelKey: 'contact' },
  ],
};
