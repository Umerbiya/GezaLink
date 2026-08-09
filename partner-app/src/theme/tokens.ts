/**
 * Single source of truth for GezaLink Partner colors. `*Vars` feed NativeWind
 * `vars()` (className colors); `*Colors` provide raw hex for Lucide icons /
 * native props / gradients that can't read CSS vars. Keep in sync with global.css.
 */

const rgb = (hex: string): string => {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `${r} ${g} ${b}`;
};

export const lightHex = {
  brandPrimary: '#F0555C',
  brandDark: '#C93B41',
  brandLight: '#FCE9EA',
  brandTint: '#FEF4F5',
  // Navigation accent — deep emerald, used only by the nav shell (sidebar /
  // drawer active states + the floating Add button). Intentionally distinct
  // from the coral brand so navigation reads as its own surface.
  navAccent: '#0E7A57',
  navAccentTint: '#E6F2EC',
  neutralBg: '#FAF9F9',
  cardBg: '#FFFFFF',
  cardBorder: '#ECE9E9',
  ink: '#1A1819',
  inkSecondary: '#585455',
  inkMuted: '#9C9698',
  slotAvailable: '#9C9698',
  slotScheduled: '#DC2626',
  slotPersonal: '#CA8A04',
  slotCompany: '#2563EB',
  slotDone: '#16A34A',
  success: '#16A34A',
  successBg: '#ECFAF1',
  warning: '#CA8A04',
  warningBg: '#FCF6E5',
  danger: '#DC2626',
  dangerBg: '#FDECEC',
  white: '#FFFFFF',
};

export const darkHex: typeof lightHex = {
  brandPrimary: '#F4767B',
  brandDark: '#F0555C',
  brandLight: '#3A2224',
  brandTint: '#241618',
  navAccent: '#17A673', // brighter emerald so it reads on the dark surface
  navAccentTint: '#12321F',
  neutralBg: '#161314',
  cardBg: '#211D1E',
  cardBorder: '#332E2F',
  ink: '#F5F1F2',
  inkSecondary: '#BDB6B8',
  inkMuted: '#847E80',
  slotAvailable: '#847E80',
  slotScheduled: '#F05252',
  slotPersonal: '#EAB308',
  slotCompany: '#3B82F6',
  slotDone: '#22C55E',
  success: '#22C55E',
  successBg: '#122820',
  warning: '#EAB308',
  warningBg: '#2A2410',
  danger: '#F05252',
  dangerBg: '#2A1516',
  white: '#FFFFFF',
};

const toVars = (h: typeof lightHex) => ({
  '--brand-primary': rgb(h.brandPrimary),
  '--brand-dark': rgb(h.brandDark),
  '--brand-light': rgb(h.brandLight),
  '--brand-tint': rgb(h.brandTint),
  '--nav-accent': rgb(h.navAccent),
  '--nav-accent-tint': rgb(h.navAccentTint),
  '--neutral-bg': rgb(h.neutralBg),
  '--card-bg': rgb(h.cardBg),
  '--card-border': rgb(h.cardBorder),
  '--ink': rgb(h.ink),
  '--ink-secondary': rgb(h.inkSecondary),
  '--ink-muted': rgb(h.inkMuted),
  '--slot-available': rgb(h.slotAvailable),
  '--slot-scheduled': rgb(h.slotScheduled),
  '--slot-personal': rgb(h.slotPersonal),
  '--slot-company': rgb(h.slotCompany),
  '--slot-done': rgb(h.slotDone),
  '--success': rgb(h.success),
  '--success-bg': rgb(h.successBg),
  '--warning': rgb(h.warning),
  '--warning-bg': rgb(h.warningBg),
  '--danger': rgb(h.danger),
  '--danger-bg': rgb(h.dangerBg),
});

export const lightVars = toVars(lightHex);
export const darkVars = toVars(darkHex);

/** Runtime color object consumed by `useThemeColors()`. */
export const buildColors = (h: typeof lightHex) => ({
  brand: { primary: h.brandPrimary, dark: h.brandDark, light: h.brandLight, tint: h.brandTint },
  nav: { accent: h.navAccent, tint: h.navAccentTint },
  neutralBg: h.neutralBg,
  card: { bg: h.cardBg, border: h.cardBorder },
  ink: { DEFAULT: h.ink, secondary: h.inkSecondary, muted: h.inkMuted },
  slot: {
    available: h.slotAvailable,
    scheduled: h.slotScheduled,
    personal: h.slotPersonal,
    company: h.slotCompany,
    done: h.slotDone,
  },
  success: h.success,
  warning: h.warning,
  danger: h.danger,
  white: h.white,
});

export const lightColors = buildColors(lightHex);
export const darkColors = buildColors(darkHex);
export type ThemeColors = ReturnType<typeof buildColors>;
