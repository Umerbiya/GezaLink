// Central registry for the app's brand marks and splash graphics.
//
// Every entry carries both a `light` and `dark` variant so `<ThemedGraphic />`
// (src/components/ui/themed-graphic.tsx) can pick the right one from the active
// theme. All current partner-app graphics are SVG, imported as React components
// via react-native-svg-transformer (see metro.config.js).
import type { FC } from 'react';
import type { SvgProps } from 'react-native-svg';

import IconBrand from '@/assets/brand/icon-only/icon-brand.svg';
import IconDark from '@/assets/brand/icon-only/icon-dark.svg';
import IconLight from '@/assets/brand/icon-only/icon-light.svg';
import LogoFullBrand from '@/assets/brand/logo-full/logo-full-brand.svg';
import LogoFullDark from '@/assets/brand/logo-full/logo-full-dark.svg';
import LogoFullLight from '@/assets/brand/logo-full/logo-full-light.svg';

import SplashFooterDark from '@/assets/splash/splash-branding-footer-dark.svg';
import SplashFooterLight from '@/assets/splash/splash-branding-footer-light.svg';
import SplashIconDark from '@/assets/splash/splash-icon-dark.svg';
import SplashIconLight from '@/assets/splash/splash-icon-light.svg';

export type SvgAsset = { kind: 'svg'; light: FC<SvgProps>; dark: FC<SvgProps> };

const svg = (light: FC<SvgProps>, dark: FC<SvgProps>): SvgAsset => ({ kind: 'svg', light, dark });

// --- Flat registry (name-based lookup) ---------------------------------------
export const graphics = {
  'logo-full': svg(LogoFullLight, LogoFullDark),
  'brand-icon': svg(IconLight, IconDark),

  // Splash (SVG) — used by the in-app animated splash
  'splash-icon': svg(SplashIconLight, SplashIconDark),
  'splash-footer': svg(SplashFooterLight, SplashFooterDark),
} satisfies Record<string, SvgAsset>;

export type GraphicName = keyof typeof graphics;

// --- Grouped access ----------------------------------------------------------
// The `*Brand` marks are theme-independent (fixed brand color), exposed as raw
// SVG components for cases that shouldn't flip with the theme (e.g. print, share sheets).
export const Assets = {
  brand: {
    logoFull: graphics['logo-full'],
    logoFullBrand: LogoFullBrand,
    icon: graphics['brand-icon'],
    iconBrand: IconBrand,
  },
  splash: {
    icon: graphics['splash-icon'],
    footer: graphics['splash-footer'],
  },
} as const;
