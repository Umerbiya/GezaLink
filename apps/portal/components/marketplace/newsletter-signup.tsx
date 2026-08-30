'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Check, Send } from 'lucide-react';

/**
 * Email capture before the footer.
 *
 * NOTE (needs backend): there is no subscribe endpoint yet — submitting only
 * shows local confirmation. Wire this to a server action + a `NewsletterLead`
 * table (or an ESP webhook) before relying on captured emails.
 */
export function NewsletterSignup() {
  const t = useTranslations('common');
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setDone(true); // TODO: POST to a subscribe server action.
  };

  return (
    <div className="mx-auto max-w-2xl text-center">
      <h2 className="text-2xl font-semibold tracking-tight text-primary-foreground sm:text-3xl">
        Get new verified listings first
      </h2>
      <p className="mx-auto mt-3 max-w-md text-sm text-primary-foreground/80">
        A weekly digest of fresh, Karta-verified homes in the sub-cities you care about. No spam.
      </p>

      {done ? (
        <p className="mt-6 inline-flex items-center gap-2 rounded-full bg-primary-foreground/15 px-4 py-2 text-sm font-medium text-primary-foreground">
          <Check className="size-4" /> You’re on the list — talk soon.
        </p>
      ) : (
        <form onSubmit={submit} className="mx-auto mt-6 flex max-w-md gap-2">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            aria-label={t('emailAddress')}
            className="h-12 flex-1 rounded-full border border-primary-foreground/25 bg-primary-foreground/10 px-5 text-sm text-primary-foreground placeholder:text-primary-foreground/50 outline-none focus-visible:ring-2 focus-visible:ring-primary-foreground/60"
          />
          <button
            type="submit"
            className="inline-flex h-12 items-center gap-2 rounded-full bg-primary-foreground px-5 text-sm font-semibold text-primary hover:opacity-90"
          >
            <Send className="size-4" /> {t('subscribe')}
          </button>
        </form>
      )}
    </div>
  );
}
