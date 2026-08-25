// Central registry for the app's static UI graphics and brand marks.
//
// Every entry carries both a `light` and `dark` variant so `<ThemedGraphic />`
// (src/components/ui/themed-graphic.tsx) can pick the right one from the active
// theme. Two asset kinds are supported:
//   - 'svg'   — imported as a React component (via react-native-svg-transformer)
//   - 'image' — a PNG `require(...)` handle rendered through expo-image
//
// Use the flat `graphics` registry with `<ThemedGraphic name="..." />`, or the
// grouped `Assets` object for direct, discoverable access (e.g. Assets.ui.status.success).
import type { FC } from 'react';
import type { ImageSourcePropType } from 'react-native';
import type { SvgProps } from 'react-native-svg';

// --- SVG variants (rendered as components) -----------------------------------
import EmptyNoFavoritesDark from '@/assets/ui-graphics/dark/empty-state-no-favorites.svg';
import EmptyNoNotificationsDark from '@/assets/ui-graphics/dark/empty-state-no-notifications.svg';
import StatusAccessDeniedDark from '@/assets/ui-graphics/dark/status-access-denied.svg';
import StatusErrorGenericDark from '@/assets/ui-graphics/dark/status-error-generic.svg';
import StatusNoConnectionDark from '@/assets/ui-graphics/dark/status-no-connection.svg';
import StatusSuccessDark from '@/assets/ui-graphics/dark/status-success-transaction.svg';
import EmptyNoFavoritesLight from '@/assets/ui-graphics/light/empty-state-no-favorites.svg';
import EmptyNoNotificationsLight from '@/assets/ui-graphics/light/empty-state-no-notifications.svg';
import StatusAccessDeniedLight from '@/assets/ui-graphics/light/status-access-denied.svg';
import StatusErrorGenericLight from '@/assets/ui-graphics/light/status-error-generic.svg';
import StatusNoConnectionLight from '@/assets/ui-graphics/light/status-no-connection.svg';
import StatusSuccessLight from '@/assets/ui-graphics/light/status-success-transaction.svg';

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

// --- Typed variants ----------------------------------------------------------
export type SvgAsset = { kind: 'svg'; light: FC<SvgProps>; dark: FC<SvgProps> };
export type ImageAsset = { kind: 'image'; light: ImageSourcePropType; dark: ImageSourcePropType };
export type GraphicAsset = SvgAsset | ImageAsset;

const svg = (light: FC<SvgProps>, dark: FC<SvgProps>): SvgAsset => ({ kind: 'svg', light, dark });
const image = (light: ImageSourcePropType, dark: ImageSourcePropType): ImageAsset => ({
  kind: 'image',
  light,
  dark,
});

// --- Flat registry (name-based lookup) ---------------------------------------
// Keys mirror the source filenames so `<ThemedGraphic name="empty-state-no-data" />`
// reads intuitively.
export const graphics = {
  // Status graphics (all SVG)
  'status-success-transaction': svg(StatusSuccessLight, StatusSuccessDark),
  'status-no-connection': svg(StatusNoConnectionLight, StatusNoConnectionDark),
  'status-error-generic': svg(StatusErrorGenericLight, StatusErrorGenericDark),
  'status-access-denied': svg(StatusAccessDeniedLight, StatusAccessDeniedDark),

  // Empty states (mixed PNG + SVG)
  'empty-state-no-data': image(
    require('@/assets/ui-graphics/light/empty-state-no-data.png'),
    require('@/assets/ui-graphics/dark/empty-state-no-data.png'),
  ),
  'empty-state-no-favorites': svg(EmptyNoFavoritesLight, EmptyNoFavoritesDark),
  'empty-state-no-notifications': svg(EmptyNoNotificationsLight, EmptyNoNotificationsDark),

  // Onboarding illustrations (all PNG)
  'onboarding-welcome': image(
    require('@/assets/ui-graphics/light/onboarding-welcome.png'),
    require('@/assets/ui-graphics/dark/onboarding-welcome.png'),
  ),
  'onboarding-1-discover': image(
    require('@/assets/ui-graphics/light/onboarding-1-discover.png'),
    require('@/assets/ui-graphics/dark/onboarding-1-discover.png'),
  ),
  'onboarding-2-operations': image(
    require('@/assets/ui-graphics/light/onboarding-2-operations.png'),
    require('@/assets/ui-graphics/dark/onboarding-2-operations.png'),
  ),
  'onboarding-3-close': image(
    require('@/assets/ui-graphics/light/onboarding-3-close.png'),
    require('@/assets/ui-graphics/dark/onboarding-3-close.png'),
  ),

  // Brand marks (SVG)
  'logo-full': svg(LogoFullLight, LogoFullDark),
  'brand-icon': svg(IconLight, IconDark),

  // Splash (SVG) — used by the in-app animated splash
  'splash-icon': svg(SplashIconLight, SplashIconDark),
  'splash-footer': svg(SplashFooterLight, SplashFooterDark),
} satisfies Record<string, GraphicAsset>;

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
  ui: {
    status: {
      success: graphics['status-success-transaction'],
      noConnection: graphics['status-no-connection'],
      errorGeneric: graphics['status-error-generic'],
      accessDenied: graphics['status-access-denied'],
    },
    emptyStates: {
      noData: graphics['empty-state-no-data'],
      noFavorites: graphics['empty-state-no-favorites'],
      noNotifications: graphics['empty-state-no-notifications'],
    },
    onboarding: {
      welcome: graphics['onboarding-welcome'],
      discover: graphics['onboarding-1-discover'],
      operations: graphics['onboarding-2-operations'],
      close: graphics['onboarding-3-close'],
    },
  },
  splash: {
    icon: graphics['splash-icon'],
    footer: graphics['splash-footer'],
  },
} as const;
