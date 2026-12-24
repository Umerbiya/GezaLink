import { getContactPreferencesAction } from '@Gezalink/api/modules/engagement/actions';
import { ContactPreferencesForm } from '@/components/account/contact-preferences-form';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { getMemberProfile } from '@Gezalink/api/public/member-account';
import { ProfileForm } from '@/components/marketplace/profile-form';
import { PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'account' });
  return { title: pageTitle(t('profileTitle')), robots: PRIVATE_ROBOTS };
}

export default async function AccountProfilePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'account' });
  const { data: profile } = await getMemberProfile();
  if (!profile) return null; // the (member) layout guards + redirects
  const { data: contact } = await getContactPreferencesAction();

  return (
    <div>
      <PageHeader title={t('profileTitle')} description={t('profileSubtitle')} />
      <div className="mt-8 max-w-2xl">
        <ProfileForm
          id={profile.id}
          fullName={profile.full_name ?? ''}
          phone={profile.phone_number ?? ''}
          phoneVerified={contact?.phone_verified ?? false}
          email={profile.email ?? ''}
        />
        {contact ? (
          <div className="mt-8">
            <ContactPreferencesForm channels={contact.channels} telegramUsername={contact.telegram_username} phoneVerified={contact.phone_verified} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
