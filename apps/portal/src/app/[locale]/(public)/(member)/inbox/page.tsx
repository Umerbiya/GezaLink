import { getTranslations } from 'next-intl/server';
import { MessageSquare } from 'lucide-react';

export const dynamic = 'force-dynamic';

/** `/inbox` with no thread open: on a phone the list fills the screen (the frame hides this pane), on a desktop this is the empty right pane. */
export default async function InboxIndexPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'inbox' });
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center">
      <MessageSquare className="size-10 text-muted-foreground" aria-hidden />
      <h1 className="text-lg font-semibold">{t('title')}</h1>
      <p className="max-w-xs text-sm text-muted-foreground">{t('selectPrompt')}</p>
    </div>
  );
}
