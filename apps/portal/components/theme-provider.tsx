'use client';

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { ThemeProvider as NextThemesProvider } from 'next-themes';
import { defaultThemeFor } from '@/lib/theme-default';

export function ThemeProvider({
  children,
  ...props
}: Omit<React.ComponentProps<typeof NextThemesProvider>, 'defaultTheme'>) {
  return (
    <NextThemesProvider {...props} defaultTheme={defaultThemeFor(usePathname())}>
      {children}
    </NextThemesProvider>
  );
}
