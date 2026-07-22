import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

import { storageKeys } from '@/config/app-config';
import { type Locale, type TranslationKey, translations } from '@/i18n/translations';

interface I18nContextValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  /** Translate a key, falling back to English then the raw key. */
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

/** Best-effort device default: Amharic phones start in Amharic, everyone else English. */
function deviceDefault(): Locale {
  try {
    const code = getLocales()[0]?.languageCode?.toLowerCase();
    return code === 'am' ? 'am' : 'en';
  } catch {
    return 'en';
  }
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');

  useEffect(() => {
    void AsyncStorage.getItem(storageKeys.locale).then((v) => {
      if (v === 'en' || v === 'am') setLocaleState(v);
      else setLocaleState(deviceDefault());
    });
  }, []);

  const setLocale = (l: Locale) => {
    setLocaleState(l);
    void AsyncStorage.setItem(storageKeys.locale, l);
  };

  const value = useMemo<I18nContextValue>(() => {
    const dict = translations[locale] ?? {};
    const t = (key: TranslationKey, vars?: Record<string, string | number>) => {
      let out = dict[key] ?? translations.en[key] ?? key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          out = out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
        }
      }
      return out;
    };
    return { locale, setLocale, t };
  }, [locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}

/** Convenience hook when you only need the translate function. */
export function useT(): I18nContextValue['t'] {
  return useI18n().t;
}
