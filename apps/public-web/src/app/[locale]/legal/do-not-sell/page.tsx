import { setRequestLocale } from 'next-intl/server';

export default async function DoNotSellPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);

  return (
    <div className="max-w-4xl mx-auto px-4 py-16">
      <h1 className="text-3xl font-bold mb-6 text-slate-900">Do Not Sell</h1>
      <div className="prose prose-slate max-w-none">
        <p className="text-slate-600">This page is currently under construction and will be updated soon.</p>
      </div>
    </div>
  );
}
