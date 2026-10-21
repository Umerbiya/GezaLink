import { cva, type VariantProps } from 'class-variance-authority';

/**
 * Pill-shaped call-to-action styles for the public marketplace. `ui/button` is
 * the admin's square-cornered primitive; the consumer site uses pills, and this
 * keeps every CTA (a `<Link>` or a `<button>`) on one set of sizes, colours and
 * focus rings instead of hand-rolled class strings per page.
 */
export const ctaVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-[color,background-color,border-color,box-shadow,transform] duration-200 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground shadow-sm hover:bg-brand-dark',
        secondary: 'bg-brand-light text-brand hover:bg-brand/15',
        outline: 'border border-border bg-background text-foreground hover:border-foreground/25 hover:bg-muted',
        ghost: 'text-muted-foreground hover:bg-muted hover:text-foreground',
        link: 'rounded-md text-brand underline-offset-4 hover:underline',
      },
      size: {
        sm: 'h-9 px-4 text-sm [&_svg]:size-4',
        md: 'h-10 px-5 text-sm [&_svg]:size-4',
        lg: 'h-12 px-6 text-base [&_svg]:size-5',
        none: '',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type CtaVariantProps = VariantProps<typeof ctaVariants>;
