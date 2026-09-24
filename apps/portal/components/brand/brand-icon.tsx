import { cn } from '@/lib/utils';

/**
 * The GezaLink icon mark (house + link) as an inline SVG, ported verbatim from
 * the mobile brand kit (`marketplace-app/assets/brand/icon-only/*`). Inline so
 * it can be sized with Tailwind and themed without shipping three raster files;
 * the raw SVGs also live at `/public/brand/icon-{light,dark,brand}.svg` for
 * `<img>`/`background-image` use and the PWA manifest.
 *
 * `variant` picks the exact colour pair from the brand kit:
 *  - `light` — emerald `#007A51` mark on `#111827` detail (for light surfaces)
 *  - `dark`  — mint `#35D39A` mark on `#FFFFFF` detail (for dark surfaces)
 *  - `brand` — `#027A51` / `#2A353E`, the app-icon lockup colours
 *
 * To follow the active theme, render both and toggle with `dark:` utilities:
 *   <BrandIcon variant="light" className="dark:hidden" />
 *   <BrandIcon variant="dark" className="hidden dark:block" />
 */
type BrandIconVariant = 'light' | 'dark' | 'brand';

const PALETTE: Record<BrandIconVariant, { mark: string; detail: string }> = {
  light: { mark: '#007A51', detail: '#111827' },
  dark: { mark: '#35D39A', detail: '#FFFFFF' },
  brand: { mark: '#027A51', detail: '#2A353E' },
};

export function BrandIcon({
  variant = 'light',
  className,
  title = 'GezaLink',
}: {
  variant?: BrandIconVariant;
  className?: string;
  title?: string;
}) {
  const { mark, detail } = PALETTE[variant];
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      role="img"
      aria-label={title}
      className={cn('h-8 w-8', className)}
    >
      <g transform="translate(30.720 64.638)" fillRule="evenodd" clipRule="evenodd">
        <path
          d="M 381.05 146.56 L 318.24 94.63 L 201.83 3.35 L 188.43 0.00 L 177.54 4.19 L 16.75 134.00 L 8.37 142.37 L 3.35 150.74 L 0.00 162.47 L 0.00 331.64 L 2.51 342.53 L 7.54 353.41 L 16.75 365.14 L 27.64 373.51 L 36.01 377.70 L 52.76 381.89 L 196.81 381.89 L 210.21 378.54 L 224.44 370.16 L 236.17 356.76 L 243.70 336.66 L 243.70 272.18 L 239.52 262.13 L 233.65 255.43 L 226.95 251.24 L 217.74 248.73 L 102.17 248.73 L 98.82 252.08 L 99.66 262.97 L 103.01 271.34 L 108.03 278.04 L 116.41 283.90 L 125.62 286.42 L 203.51 287.25 L 206.86 291.44 L 206.86 324.94 L 201.83 334.99 L 191.78 342.53 L 185.92 344.20 L 56.95 344.20 L 47.74 340.85 L 41.04 334.15 L 36.85 324.94 L 36.85 174.19 L 40.20 165.82 L 46.06 159.12 L 183.41 48.57 L 191.78 47.74 L 196.81 50.25 L 356.76 175.87 L 366.81 176.71 L 376.86 170.01 L 382.72 159.12 L 382.72 149.91 Z"
          fill={mark}
        />
        <path d="M 195.97 189.27 L 195.97 207.69 L 213.56 207.69 L 213.56 189.27 Z" fill={detail} />
        <path d="M 170.01 189.27 L 170.01 207.69 L 187.59 207.69 L 187.59 189.27 Z" fill={detail} />
        <path
          d="M 288.93 170.84 L 288.09 327.45 L 291.44 340.01 L 300.65 356.76 L 307.35 364.30 L 319.91 373.51 L 341.69 381.05 L 447.21 381.05 L 448.89 379.37 L 448.89 372.68 L 446.37 364.30 L 442.19 356.76 L 430.46 346.71 L 418.74 343.36 L 346.71 343.36 L 338.34 340.01 L 329.96 332.48 L 324.94 320.75 L 324.94 203.51 L 323.26 195.97 L 318.24 185.92 L 309.03 176.71 L 296.47 170.84 Z"
          fill={detail}
        />
        <path d="M 195.97 161.63 L 195.97 180.06 L 212.72 180.06 L 213.56 161.63 Z" fill={detail} />
        <path d="M 170.01 161.63 L 170.01 179.22 L 171.68 180.89 L 187.59 180.06 L 187.59 161.63 Z" fill={detail} />
      </g>
    </svg>
  );
}
