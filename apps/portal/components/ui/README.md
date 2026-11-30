# components/ui

shadcn **base-nova** primitives, built on `@base-ui/react` (not Radix). Shared by the admin
dashboard and the public marketplace.

- **Additive only.** Add a variant or size; never change what a default looks like. `button` has 95
  admin importers, `badge` 66, `input` 48. Marketplace looks come from the `.marketplace` tokens
  (`globals.css`) and the marketplace-only variants/sizes (`Button`: `brand-link`, `whatsapp`,
  `telegram`, sizes `md` / `touch` / `xl` / `icon-md` / `icon-touch`, `shape="pill"`; `Badge`:
  `success` / `warning` / `deal` / `muted`, sizes `sm` / `lg`; `Input controlSize="md"`;
  `SelectTrigger size="md"`).
- **Never `shadcn add --overwrite` an existing primitive.** Run the binary directly
  (`apps/portal/node_modules/.bin/shadcn add <name>`), answer **n** to every overwrite prompt, then
  `git diff components/ui/` should show only new files. Generated files import `cn` from `"cn"`:
  change it to `@/lib/utils`, and remove the stray `cn` package it adds to `package.json`.
- **Focus.** Every interactive primitive carries `focus-visible:ring-3 ring-ring/50` (or the
  `focus-visible:border-ring` equivalent). A new variant must keep it; never `outline-none` without it.
- **Links that look like buttons:** `<Link className={buttonVariants({ ... })}>`, not
  `<Button render={<Link/>}>` (Base UI would add `role="button"` to the anchor).
- **Calling `buttonVariants` directly** only merges conflicting classes for the marketplace
  additions; for anything else pass a `className` that does not fight the size's radius or height.
