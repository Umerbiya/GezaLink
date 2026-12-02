/** @type {import('tailwindcss').Config} */
// Design tokens — Gezalink "Quiet Luxury" system.
// Colors resolve from CSS variables (space-separated RGB channels) so light/dark flip
// automatically: the channel values are supplied at the app root by NativeWind `vars()`
// (see `src/theme/tokens.ts` -> `lightVars`/`darkVars`, applied in `ThemeProvider`).
// `darkMode: 'class'` lets the user override the system scheme via `setColorScheme`.
const withVar = (name) => `rgb(var(${name}) / <alpha-value>)`;

module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: withVar('--brand-primary'), // rich emerald — primary actions & status
          dark: withVar('--brand-dark'), // pressed / emphasis
          light: withVar('--brand-light'), // tinted surfaces (secondary buttons, chips)
          tint: withVar('--brand-tint'),
        },
        neutral: {
          bg: withVar('--neutral-bg'), // app background
        },
        card: {
          bg: withVar('--card-bg'),
          border: withVar('--card-border'),
        },
        ink: {
          DEFAULT: withVar('--ink'), // primary text
          secondary: withVar('--ink-secondary'),
          muted: withVar('--ink-muted'),
        },
        gold: {
          DEFAULT: withVar('--gold'), // "Boosted" accent
          bg: withVar('--gold-bg'),
        },
        danger: {
          DEFAULT: withVar('--danger'),
          bg: withVar('--danger-bg'),
        },
        success: {
          DEFAULT: withVar('--success'),
          bg: withVar('--success-bg'),
        },
        trust: {
          DEFAULT: withVar('--trust'), // D17: a document check by a moderator, never bought
          bg: withVar('--trust-bg'),
          text: withVar('--trust-text'),
        },
        whatsapp: withVar('--whatsapp'),
        telegram: withVar('--telegram'),
      },
      borderRadius: {
        badge: '10px',
        field: '14px',
        card: '20px',
        pill: '999px',
      },
    },
  },
  plugins: [],
};
