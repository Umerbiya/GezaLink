'use client';

import { useLocale } from 'next-intl';
import { usePathname, useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Globe } from 'lucide-react';

export function LanguageSwitcher() {
  const [isPending, startTransition] = useTransition();
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();

  function onSelectChange(nextLocale: string) {
    startTransition(() => {
      // Basic path replacement: replace current locale prefix with new one
      const newPathname = pathname.replace(`/${locale}`, `/${nextLocale}`);
      
      // Also update cookie explicitly
      document.cookie = `NEXT_LOCALE=${nextLocale}; path=/; max-age=31536000`;
      
      router.replace(newPathname);
    });
  }

  return (
    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
      <Globe size={14} className="text-indigo-400" />
      <select
        className="cursor-pointer appearance-none bg-transparent font-medium text-slate-600 outline-none transition-colors hover:text-indigo-600 disabled:opacity-50"
        value={locale}
        onChange={(e) => onSelectChange(e.target.value)}
        disabled={isPending}
        aria-label="Select language"
      >
        <option value="en">English</option>
        <option value="am">አማርኛ</option>
      </select>
    </div>
  );
}
