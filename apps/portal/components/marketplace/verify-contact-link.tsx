'use client';

import { useTranslations } from 'next-intl';
import { Smartphone } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';

/** Where a member confirms a phone number or email: the profile page (dec-23 2.2). */
export function VerifyContactLink() {
  const t = useTranslations('phoneVerify');
  return (
    <Link href="/account/profile#phone" className={buttonVariants({ size: 'md' })}>
      <Smartphone aria-hidden /> {t('cta')}
    </Link>
  );
}
