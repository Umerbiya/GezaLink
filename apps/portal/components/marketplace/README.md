# Marketplace UI conventions

Applies to `components/marketplace/**` and `src/app/[locale]/(public)/**` (including `(member)`).
Origin: `docs/UI/public_web/` (audit + implementation plan). The enforcement is named next to
each rule.

## 1. Primitives

Build from `components/ui` (shadcn **base-nova**, on `@base-ui/react`, not Radix).

| Need | Use |
|---|---|
| Any button, or a link that looks like one | `Button`, or `buttonVariants()` on a `Link` / `<a>` |
| Text field, multi-line, choice | `Input` (`controlSize="md"`), `Textarea`, `Select`, `Checkbox`, `Switch`, `ChoiceGroup` |
| Label + control + error | `Field`, `FieldLabel`, `FieldDescription`, `FieldError` |
| Status pill | `Badge` (`success`, `warning`, `deal`, `muted`; sizes `sm`/`md`/`lg`) |
| Inline error or notice | `Alert` (it carries `role="alert"`) |
| Empty or failed section | `EmptyState` from `page-shell` (`as="h1"` when it *is* the page) |
| Overlay | `Dialog` (`md+`), `Sheet side="bottom"` (phone). Pass `closeLabel={t('…')}` |
| Feedback after an action | Sonner toast via `MarketplaceToaster` |

**Enforced:** `__guards__/no-raw-controls.test.ts` (the allow-list is empty) and the
`no-restricted-syntax` rule in `eslint.config.mjs` both reject a raw `<button>`, `<input>`,
`<select>` or `<textarea>`.

`components/ui/*` is shared with the admin dashboard: **additive changes only** (new variants and
sizes), never a new default. `components/ui/README.md` has the focus recipe and installer notes.

## 2. Tokens

- Small text uses the `*-text` tokens: `text-brand-text`, `text-danger-text`, `text-gold-text`
  (and `text-destructive`, which equals `--danger-text` inside `.marketplace`). The unsuffixed
  `--danger`, `--gold`, `--brand` are for fills, tints, icons and large type.
- White-on-fill pairs: `bg-primary`, `bg-whatsapp`, `bg-telegram`, `bg-danger-solid`, `bg-gold-solid`.
- Stacking order is `z-(--z-map-ui|header|bar|overlay|toast)`. No `z-[1000]`. Small local layers
  inside one component (`z-10` on a card badge) are fine.
- Headings use the `heading-*` utilities, not inline `tracking-[…]` / `leading-[…]`, so the
  Amharic overrides in `globals.css` have one place to act.

**Enforced:** `__guards__/tokens-contrast.test.ts` computes the WCAG ratio for every documented
pair in both themes and fails under 4.5:1 (3:1 for the large-type tokens). A colour pair used for
text belongs in that test.

## 3. Text and i18n

Every user-visible string, and every `aria-label` / `title` / `placeholder` / `alt`, goes through
`next-intl`. Add the key to **both** `messages/en.json` and `messages/am.json`, and list the new
Amharic strings in `docs/UI/public_web/phase-1-amharic-review.md`.

Not translated, because they are not prose: the brand (`BrandWordmark`, `BRAND_NAME`), store
names (`StoreBadges`) and format hints (`PHONE_PLACEHOLDER`). Put such a constant in
`lib/site-config.ts` rather than disabling the rule.

**Enforced:** `__guards__/am-parity.test.ts` (an `am` value with no Ethiopic fails, with an
allow-list for brands) and the ESLint rule on JSX text and those four attributes.

Layout must survive a string about 40 % longer: `min-w-0` with `truncate` / `line-clamp-*` for one
line of data, wrap everything else, never a fixed width on a text container.

## 4. Accessibility minimums

- **Focus:** every interactive element shows a ring on `:focus-visible`
  (`focus-visible:ring-3 ring-ring/50`). `Button`, `Input`, toggles and tabs carry it already; a
  hand-styled `Link` needs `outline-none focus-visible:ring-3 focus-visible:ring-ring/50`.
- **Targets:** primary mobile actions ≥ 44 px (`size="touch"`), everything else ≥ 40 px
  (`size="md"`), never below 24 px.
- **Headings:** one `h1` per page, then `h2`, then `h3`, no skips. A card on a list page is an `h2`.
- **Names:** an icon-only control has an `aria-label`; decorative icons have `aria-hidden`.
- **Pressed / current:** a toggle uses `aria-pressed` (`ToggleGroup` does it); navigation uses
  `aria-current="page"`. Do not use `Tabs` for page links.
- **Motion:** respect `prefers-reduced-motion`; nothing invisible until JS reveals it.
- **Deep links:** a `gezalink://` link only opens something on a phone. Gate it with
  `useMobilePlatform()`.

## 5. Checking a change

```bash
pnpm --filter @Gezalink/portal type-check && pnpm --filter @Gezalink/portal lint && pnpm --filter @Gezalink/portal test
```

Then, against a running portal whose database has listings, the browser checks:
`docs/UI/public_web/baseline/audit.mjs` (axe, horizontal overflow, `--pseudo` for +40 % text) and
`capture.mjs` (screenshot matrix). `lighthouserc.cjs` holds the LCP / CLS / accessibility /
best-practices budgets, run by `.github/workflows/lighthouse.yml`.
