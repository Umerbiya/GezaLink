/** @type {import('tailwindcss').Config} */
// GezaLink Partner design tokens — light-red ("coral") brand.
// Colors resolve from CSS variables (space-separated RGB channels) so light/dark flip
// automatically: the channel values are supplied at the app root by NativeWind `vars()`
// (see `src/theme/tokens.ts`, applied in `ThemeProvider`). `darkMode: 'class'` lets the
// user override the system scheme.
const withVar = (name) => `rgb(var(${name}) / <alpha-value>)`;

module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        brand: {
          primary: withVar('--brand-primary'), // light red / coral — primary actions
          dark: withVar('--brand-dark'), // pressed / emphasis
          light: withVar('--brand-light'), // tinted surfaces (secondary buttons, chips)
          tint: withVar('--brand-tint'),
        },
        // Nav shell accent (deep emerald) — sidebar/drawer active + Add button.
        nav: {
          accent: withVar('--nav-accent'),
          tint: withVar('--nav-accent-tint'),
        },
        neutral: {
          bg: withVar('--neutral-bg'),
        },
        card: {
          bg: withVar('--card-bg'),
          border: withVar('--card-border'),
        },
        ink: {
          DEFAULT: withVar('--ink'),
          secondary: withVar('--ink-secondary'),
          muted: withVar('--ink-muted'),
        },
        // Calendar / status semantics (Schedule tab color code, pr-broker §9.2).
        slot: {
          available: withVar('--slot-available'), // ⚪ gray/silver
          scheduled: withVar('--slot-scheduled'), // 🔴 red
          personal: withVar('--slot-personal'), // 🟡 yellow
          company: withVar('--slot-company'), // 🔵 blue
          done: withVar('--slot-done'), // 🟢 green
        },
        success: {
          DEFAULT: withVar('--success'),
          bg: withVar('--success-bg'),
        },
        warning: {
          DEFAULT: withVar('--warning'),
          bg: withVar('--warning-bg'),
        },
        danger: {
          DEFAULT: withVar('--danger'),
          bg: withVar('--danger-bg'),
        },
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
