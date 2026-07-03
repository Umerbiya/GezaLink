import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme, vars } from 'nativewind';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import { storageKeys } from '@/config/app-config';
import { darkVars, lightVars } from '@/theme/tokens';

/** User's theme choice; 'system' follows the device appearance. */
export type ThemePreference = 'light' | 'dark' | 'system';

const isPreference = (v: unknown): v is ThemePreference =>
  v === 'light' || v === 'dark' || v === 'system';

interface ThemeContextValue {
  preference: ThemePreference;
  setPreference: (next: ThemePreference) => void;
  /** Resolved active scheme (never 'system'). */
  scheme: 'light' | 'dark';
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/**
 * Owns the app color scheme: restores the stored preference on boot, drives NativeWind's
 * `setColorScheme`, and injects the matching CSS variables at the root via `vars()` so every
 * token-based class flips. Persists the user's choice to AsyncStorage (mirrors LocaleProvider).
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const { colorScheme, setColorScheme } = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');

  // Restore the persisted preference once, then let `colorScheme` reflect the live scheme.
  useEffect(() => {
    void (async () => {
      try {
        const stored = await AsyncStorage.getItem(storageKeys.theme);
        if (isPreference(stored)) {
          setPreferenceState(stored);
          setColorScheme(stored);
        }
      } catch {
        // Ignore — fall back to the system scheme.
      }
    })();
  }, [setColorScheme]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      setPreferenceState(next);
      setColorScheme(next);
      void AsyncStorage.setItem(storageKeys.theme, next);
    },
    [setColorScheme],
  );

  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  return (
    <ThemeContext.Provider value={{ preference, setPreference, scheme }}>
      <View style={vars(scheme === 'dark' ? darkVars : lightVars)} className="flex-1">
        <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        {children}
      </View>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within a ThemeProvider');
  return ctx;
}
