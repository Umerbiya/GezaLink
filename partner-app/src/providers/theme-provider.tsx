import AsyncStorage from '@react-native-async-storage/async-storage';
import { vars } from 'nativewind';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { View, useColorScheme as useSystemScheme } from 'react-native';

import { storageKeys } from '@/config/app-config';
import { darkColors, darkVars, lightColors, lightVars, type ThemeColors } from '@/theme/tokens';

type ThemePref = 'system' | 'light' | 'dark';

interface ThemeContextValue {
  pref: ThemePref;
  isDark: boolean;
  colors: ThemeColors;
  setPref: (p: ThemePref) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const system = useSystemScheme();
  const [pref, setPrefState] = useState<ThemePref>('system');

  useEffect(() => {
    void AsyncStorage.getItem(storageKeys.theme).then((v) => {
      if (v === 'light' || v === 'dark' || v === 'system') setPrefState(v);
    });
  }, []);

  const setPref = (p: ThemePref) => {
    setPrefState(p);
    void AsyncStorage.setItem(storageKeys.theme, p);
  };

  const isDark = pref === 'system' ? system === 'dark' : pref === 'dark';

  const value = useMemo<ThemeContextValue>(
    () => ({ pref, isDark, colors: isDark ? darkColors : lightColors, setPref }),
    [pref, isDark],
  );

  return (
    <ThemeContext.Provider value={value}>
      <View style={[{ flex: 1 }, vars(isDark ? darkVars : lightVars)]}>{children}</View>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}

export function useThemeColors(): ThemeColors {
  return useTheme().colors;
}
