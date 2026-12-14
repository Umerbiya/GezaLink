import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';

/**
 * The public page that explains account deletion (dec-13 R3.2, AUD-005): where to do it in the app and on the website, what is removed and
 * what is kept. The app stores ask for a web address for this (Google Play), so it must open for a guest: the proxy lets exactly
 * `/account/delete` through (`PUBLIC_ACCOUNT_PAGES` in `src/middleware.ts`). It only explains; the deletion itself is the signed-in profile
 * form (`/account/profile`) and the app's Delete account screen, both over the service `deleteMyAccount`.
 *
 * The facts are the ones the profile form's dialog and the privacy page state (`profileForm.deleteWhat*`); keep the three equal.
 */
export function AccountDeleteInfo() {
  const t = useTranslations('accountDeletePage');
  const list = 'mt-3 max-w-prose list-disc space-y-2 ps-5 text-base leading-7 text-muted-foreground marker:text-brand-text';
  const steps = 'mt-3 max-w-prose list-decimal space-y-2 ps-5 text-base leading-7 text-muted-foreground marker:font-semibold marker:text-brand-text';

  return (
    <PageContainer size="narrow" className="py-10 sm:py-14">
      <PageHeader title={t('title')} description={t('intro')} />

      <div className="mt-10 space-y-9">
        <section aria-labelledby="delete-app">
          <h2 id="delete-app" className="text-lg font-semibold heading-2">{t('appTitle')}</h2>
          <ol className={steps}>
            <li>{t('appStep1')}</li>
            <li>{t('appStep2')}</li>
            <li>{t('appStep3')}</li>
          </ol>
        </section>

        <section aria-labelledby="delete-web">
          <h2 id="delete-web" className="text-lg font-semibold heading-2">{t('webTitle')}</h2>
          <ol className={steps}>
            <li>{t('webStep1')}</li>
            <li>{t('webStep2')}</li>
            <li>{t('webStep3')}</li>
          </ol>
          {/* A guest is taken to the sign-in modal and on to the profile page by the proxy; a signed-in person lands on it. */}
          <Link href="/account/profile" className={`${buttonVariants({ variant: 'default', size: 'md', shape: 'pill' })} mt-5`}>
            {t('signIn')}
          </Link>
        </section>

        <section aria-labelledby="delete-removed">
          <h2 id="delete-removed" className="text-lg font-semibold heading-2">{t('removedTitle')}</h2>
          <ul className={list}>
            <li>{t('removed1')}</li>
            <li>{t('removed2')}</li>
            <li>{t('removed3')}</li>
            <li>{t('removed4')}</li>
            <li>{t('removed5')}</li>
          </ul>
        </section>

        <section aria-labelledby="delete-kept">
          <h2 id="delete-kept" className="text-lg font-semibold heading-2">{t('keptTitle')}</h2>
          <ul className={list}>
            <li>{t('kept1')}</li>
          </ul>
        </section>

        <section aria-labelledby="delete-help" className="border-t border-border pt-6">
          <h2 id="delete-help" className="text-lg font-semibold heading-2">{t('helpTitle')}</h2>
          <p className="mt-2.5 max-w-prose text-base leading-7 text-muted-foreground">{t('helpBody')}</p>
          <Link href="/company/contact" className="mt-3 inline-block rounded-sm text-sm font-medium text-brand-text underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
            {t('contact')}
          </Link>
        </section>
      </div>
    </PageContainer>
  );
}
