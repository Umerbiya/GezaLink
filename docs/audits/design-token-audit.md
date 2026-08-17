# W58 — Design-token audit (web `.marketplace` vs mobile `theme/tokens.ts`)

**Date:** 2026-08-17. **Scope:** the public marketplace surface only (`.marketplace` /
`.dark .marketplace` scopes in `apps/portal/src/app/globals.css`) compared against the
mobile source of truth (`marketplace-app/src/theme/tokens.ts` + `tailwind.config.js`).
The admin surface keeps its own neutral shadcn palette and is intentionally **out of scope**.

Mobile is the spec. This is the "optional audit" bullet of Phase W58 — the goal was to
verify token parity, not to guarantee code changes. One actionable divergence was found and
fixed; the rest are matches or accepted differences.

## Method

Both platforms derive every `bg-*/text-*/border-*` class from the same named tokens. Mobile
supplies them as space-separated RGB channels via NativeWind `vars()` (`lightVars`/`darkVars`);
web mirrors them as hex custom properties scoped to `.marketplace`. The audit diffs the two
palettes value-by-value (light + dark), then the radius/spacing/type scales.

## Color palette — MATCH

Every brand/surface/ink token matches mobile exactly, in both light and dark:

| Token | Light | Dark | Status |
|---|---|---|---|
| brand / brand-primary | `#0E7A57` | `#12936A` | ✅ |
| brand-dark | `#0A5A40` | `#0E7A57` | ✅ |
| brand-light | `#E7F3EC` | `#12291F` | ✅ |
| brand-tint | `#F3F8F5` | `#14231D` | ✅ |
| background / neutral-bg | `#FAFAF8` | `#0D0F0E` | ✅ |
| card | `#FFFFFF` | `#181B19` | ✅ |
| border / card-border | `#ECEBE6` | `#2A2E2B` | ✅ |
| foreground / ink | `#1A1A1C` | `#F0F0EE` | ✅ |
| muted-foreground / ink-secondary | `#565659` | `#B0B2AE` | ✅ |
| ink-muted | `#9A9A9F` | `#7A7E7A` | ✅ |
| gold | `#9A6B12` | `#D6AD5C` | ✅ |
| gold-bg | `#FBF3E2` | `#2B2414` | ✅ |
| danger / destructive | `#E5484D` | `#FF6B70` | ✅ |
| danger-bg | `#FDECEC` | `#2B1818` | ✅ |
| whatsapp | `#25D366` | `#25D366` | ✅ (fixed brand color, same both themes) |

## Divergences

1. **Telegram brand color — FIXED.** Web hard-coded `#229ED9` (contact-card, listing-contact)
   while the mobile token is `#0088CC`. Aligned web to the mobile value. (Still a hard-coded
   literal rather than a token — see note 3.)

2. **`--success` / `--success-bg` tokens absent on web — NO ACTION (unused).** Mobile defines
   `success` `#22C55E` / `successBg` `#E9F9EF` (dark `#34D67A` / `#1B2E20`). The web
   `.marketplace` scope has no success token, but a repo-wide grep found **zero** `success`/
   green literals in `components/marketplace` or `(public)/*` — no public surface currently
   needs it (status tones reuse brand/danger/muted). Left unadded to avoid dead tokens; add
   them here if a future public surface needs a green "success/confirmed" tone.

## Accepted differences (no action)

3. **WhatsApp/Telegram are literals, not CSS vars.** Mobile exposes `--whatsapp`/`--telegram`
   as tokens; web inlines the hex (now matching values). Cosmetically identical output.
   Tokenizing them into `.marketplace` would be tidier but changes nothing visually — deferred
   as optional cleanup.

4. **Radius scale.** Mobile names radii (`badge 10px`, `field 14px`, `card 20px`, `pill 999px`);
   web uses Tailwind's derived scale off `--radius: 0.625rem` (`rounded-2xl` ≈ 18px for cards,
   `rounded-full` for pills). Card corners differ by ~2px (18 vs 20). Visually negligible and
   not worth diverging the web from the shadcn radius system it shares with the admin surface.

5. **Typography.** Web layers `--font-sans` (Inter) + `--font-display` + a `--font-ethiopic`
   (Noto Sans Ethiopic) fallback for `:lang(am)`. Mobile's RN font stack isn't
   directly comparable (no web font-face); `tokens.ts` defines no type scale. Not a token diff.

## Conclusion

Color parity is effectively complete — every semantic color token matches mobile in both
themes after the Telegram fix. The remaining items (missing-but-unused `success`, literal vs
tokenized chat colors, ~2px card radius) are non-visual or accepted platform differences. G5
(brand consistency) remains MATCH; this audit closes the optional W58 token-diff bullet.
