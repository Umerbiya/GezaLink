'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';
import { CircleAlert, Loader2, MessageSquare } from 'lucide-react';
import { openConversationAction } from '@Gezalink/api/modules/engagement/actions';
import { Link, useRouter } from '@/i18n/navigation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { VerifyContactLink } from '@/components/marketplace/verify-contact-link';
import { useMessagingEnabled } from '@/hooks/use-inbox-unread';
import { useGatedAction } from '@/hooks/use-gated-action';
import { chatErrorKey } from '@/lib/chat-errors';
import { threadHref } from '@/lib/inbox';
import { cn } from '@/lib/utils';

/**
 * "Message" on a listing (S5.6, spec `engagement.md` §1): opens the visitor's thread with the lister (one per listing, the same thread
 * every time) and goes to it. A guest is asked to sign in first and the sign-in replays the tap; a member whose phone is not verified is
 * told to verify it before they can message anyone. The listing page is cached for guests, so the release flag (`v2_messaging`) is asked
 * after the page has loaded; off, there is no button. `bar` is the compact one of the phone's bottom bar, `rail` the full-width one of
 * the desktop column.
 */
export function MessageLister({ listingId, variant = 'rail', className }: { listingId: string; variant?: 'rail' | 'bar'; className?: string }) {
  const t = useTranslations('inbox.cta');
  const tAll = useTranslations();
  const router = useRouter();
  const gated = useGatedAction();
  const enabled = useMessagingEnabled();
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [needsPhone, setNeedsPhone] = useState(false);

  if (!enabled) return null;

  const open = () =>
    gated(
      () => {
        setProblem(null);
        setNeedsPhone(false);
        start(async () => {
          const res = await openConversationAction({ listing_id: listingId });
          if (res.error || !res.data) {
            const code = res.error?.message;
            if (code === 'phone_not_verified') {
              if (variant === 'bar') return void toast.error(t('verifyPhoneTitle'), { description: t('verifyPhoneBody') });
              return setNeedsPhone(true);
            }
            // The matrix refuses the lister messaging their own listing: say so plainly instead of "you cannot do that in this conversation".
            const key = chatErrorKey(res.error);
            const text = code === 'forbidden' ? t('own') : tAll.has(key as never) ? tAll(key as never) : tAll('inbox.errors.generic' as never);
            return variant === 'bar' ? void toast.error(text) : setProblem(text);
          }
          router.push(threadHref(res.data.conversation_id));
        });
      },
      { reason: t('signIn') },
    );

  const button = (
    <Button
      type="button"
      variant="outline"
      size="touch"
      shape="pill"
      className={cn(variant === 'rail' && 'w-full', className)}
      disabled={pending}
      onClick={open}
      aria-label={variant === 'bar' ? t('message') : undefined}
    >
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <MessageSquare aria-hidden />}
      <span className={cn(variant === 'bar' && 'sr-only sm:not-sr-only')}>{t('message')}</span>
    </Button>
  );

  if (variant === 'bar') return button;
  return (
    <div className="mt-3 space-y-2">
      {button}
      {needsPhone ? (
        <Alert>
          <CircleAlert aria-hidden />
          <AlertTitle>{t('verifyPhoneTitle')}</AlertTitle>
          <AlertDescription>
            <p>{t('verifyPhoneBody')}</p>
            <div className="mt-2"><VerifyContactLink /></div>
          </AlertDescription>
        </Alert>
      ) : null}
      {problem ? (
        <Alert variant="destructive" role="alert">
          <CircleAlert aria-hidden />
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}
      <p className="text-center text-xs text-muted-foreground">
        <Link href="/company/faq" className="underline-offset-2 hover:underline">{t('safetyTip')}</Link>
      </p>
    </div>
  );
}
