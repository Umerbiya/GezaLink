import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

import { storageKeys } from '@/config/app-config';
import { type Locale, type MessageKey, messages } from '@/i18n/messages';

interface LocaleContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  /**
   * Translate a key for the active locale (falls back to English, then the key).
   * `params` fills `{placeholders}` in the message, e.g. `t('x.count', { count: 3 })`
   * for a message defined as `'{count} saved'`.
   */
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

function detectLocale(): Locale {
  return getLocales()[0]?.languageCode === 'am' ? 'am' : 'en';
}

/** App locale (en/am) with device detection + AsyncStorage persistence (project.md i18n). */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const stored = await AsyncStorage.getItem(storageKeys.locale);
        if (active) setLocaleState(stored === 'am' || stored === 'en' ? stored : detectLocale());
      } catch {
        if (active) setLocaleState(detectLocale());
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    void AsyncStorage.setItem(storageKeys.locale, next);
  }, []);

  const t = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => {
      const template = messages[locale][key] ?? messages.en[key] ?? key;
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match,
      );
    },
    [locale],
  );

  return (
    <LocaleContext.Provider value={{ locale, setLocale, t }}>{children}</LocaleContext.Provider>
  );
}

export function useTranslation(): LocaleContextValue {
  const ctx = useContext(LocaleContext);
  if (!ctx) throw new Error('useTranslation must be used within a LocaleProvider');
  return ctx;
}
