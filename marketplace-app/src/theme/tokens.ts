// Runtime design tokens — Gezalink "Quiet Luxury" system, light + dark.
//
// Single source of truth: the `*Hex` maps below. From them we derive
//   1. `lightColors` / `darkColors` — hex palettes for code that can't use classes
//      (Lucide `color`, gradients, native props) via the `useThemeColors()` hook.
//   2. `lightVars` / `darkVars` — CSS custom properties (space-separated RGB channels)
//      applied at the app root with NativeWind's `vars()`, so every `bg-*/text-*/border-*`
//      class flips automatically. Keep the CSS var names in sync with `tailwind.config.js`.
//
// This module stays framework-pure (no nativewind import) so it's safe under Jest.

export interface ThemeColors {
  brand: { primary: string; dark: string; light: string; tint: string };
  neutral: { bg: string };
  card: { bg: string; border: string };
  ink: { DEFAULT: string; secondary: string; muted: string };
  gold: string;
  danger: string;
  success: string;
  /** Trust badges (D17): a blue family on purpose, apart from the brand green and the gold of status badges. */
  trust: { DEFAULT: string; bg: string; text: string };
  /** Fixed third-party brand colors (same in light/dark — platform identity, not app palette). */
  whatsapp: string;
  telegram: string;
  white: string;
}

type Hex = {
  brandPrimary: string;
  brandDark: string;
  brandLight: string;
  brandTint: string;
  neutralBg: string;
  cardBg: string;
  cardBorder: string;
  ink: string;
  inkSecondary: string;
  inkMuted: string;
  gold: string;
  goldBg: string;
  danger: string;
  dangerBg: string;
  success: string;
  successBg: string;
  trust: string;
  trustBg: string;
  trustText: string;
  whatsapp: string;
  telegram: string;
};

const lightHex: Hex = {
  brandPrimary: '#0E7A57',
  brandDark: '#0A5A40',
  brandLight: '#E7F3EC',
  brandTint: '#F3F8F5',
  neutralBg: '#FAFAF8',
  cardBg: '#FFFFFF',
  cardBorder: '#ECEBE6',
  ink: '#1A1A1C',
  inkSecondary: '#565659',
  inkMuted: '#9A9A9F',
  gold: '#9A6B12',
  goldBg: '#FBF3E2',
  danger: '#E5484D',
  dangerBg: '#FDECEC',
  success: '#22C55E',
  successBg: '#E9F9EF',
  trust: '#1F5AA6',
  trustBg: '#E8F0FB',
  trustText: '#1A4F94',
  whatsapp: '#25D366',
  telegram: '#0088CC',
};

const darkHex: Hex = {
  brandPrimary: '#12936A', // slightly brighter emerald — still holds white button text
  brandDark: '#0E7A57',
  brandLight: '#12291F', // tinted dark surfaces (secondary buttons, chips)
  brandTint: '#14231D',
  neutralBg: '#0D0F0E', // warm near-black app background
  cardBg: '#181B19',
  cardBorder: '#2A2E2B',
  ink: '#F0F0EE', // near-white text
  inkSecondary: '#B0B2AE',
  inkMuted: '#7A7E7A',
  gold: '#D6AD5C',
  goldBg: '#2B2414',
  danger: '#FF6B70',
  dangerBg: '#2B1818',
  success: '#34D67A',
  successBg: '#1B2E20',
  trust: '#5B9BE0',
  trustBg: '#14202F',
  trustText: '#86B8F2',
  whatsapp: '#25D366',
  telegram: '#0088CC',
};

/** "#0E7A57" -> "14 122 87" (space-separated channels for `rgb(var(--x) / <alpha>)`). */
function channels(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

function toPalette(h: Hex): ThemeColors {
  return {
    brand: { primary: h.brandPrimary, dark: h.brandDark, light: h.brandLight, tint: h.brandTint },
    neutral: { bg: h.neutralBg },
    card: { bg: h.cardBg, border: h.cardBorder },
    ink: { DEFAULT: h.ink, secondary: h.inkSecondary, muted: h.inkMuted },
    gold: h.gold,
    danger: h.danger,
    success: h.success,
    trust: { DEFAULT: h.trust, bg: h.trustBg, text: h.trustText },
    whatsapp: h.whatsapp,
    telegram: h.telegram,
    white: '#FFFFFF',
  };
}

function toVars(h: Hex): Record<string, string> {
  return {
    '--brand-primary': channels(h.brandPrimary),
    '--brand-dark': channels(h.brandDark),
    '--brand-light': channels(h.brandLight),
    '--brand-tint': channels(h.brandTint),
    '--neutral-bg': channels(h.neutralBg),
    '--card-bg': channels(h.cardBg),
    '--card-border': channels(h.cardBorder),
    '--ink': channels(h.ink),
    '--ink-secondary': channels(h.inkSecondary),
    '--ink-muted': channels(h.inkMuted),
    '--gold': channels(h.gold),
    '--gold-bg': channels(h.goldBg),
    '--danger': channels(h.danger),
    '--danger-bg': channels(h.dangerBg),
    '--success': channels(h.success),
    '--success-bg': channels(h.successBg),
    '--trust': channels(h.trust),
    '--trust-bg': channels(h.trustBg),
    '--trust-text': channels(h.trustText),
    '--whatsapp': channels(h.whatsapp),
    '--telegram': channels(h.telegram),
  };
}

export const lightColors: ThemeColors = toPalette(lightHex);
export const darkColors: ThemeColors = toPalette(darkHex);

/** Default (light) palette — for non-hook contexts (e.g. the class-based ErrorBoundary). */
export const colors = lightColors;

export const lightVars: Record<string, string> = toVars(lightHex);
export const darkVars: Record<string, string> = toVars(darkHex);
