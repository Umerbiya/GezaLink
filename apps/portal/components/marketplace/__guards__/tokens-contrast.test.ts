import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Pins the marketplace colour tokens (docs/UI/public_web/audit.md §3, findings C-02..C-04, X-11).
 *
 * Parses `src/app/globals.css`, resolves the `.marketplace` and `.dark .marketplace` token blocks
 * (dark inherits every token it does not override, as in the cascade) and computes WCAG 2.x contrast
 * for each documented pair. Small text must reach 4.5:1; non-text and large text 3:1.
 */

const ROOT = resolve(__dirname, '../../..');
const css = readFileSync(join(ROOT, 'src/app/globals.css'), 'utf8');

function block(selectorStart: string): Record<string, string> {
  const at = css.indexOf(selectorStart);
  if (at < 0) throw new Error(`selector not found: ${selectorStart}`);
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  const out: Record<string, string> = {};
  for (const m of css.slice(open + 1, close).matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)) out[m[1]] = m[2];
  return out;
}

const light = block('.marketplace,\nbody:has(.marketplace) {');
const dark = { ...light, ...block('.dark .marketplace,\n.dark body:has(.marketplace) {') };

const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(channel);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE = '#ffffff';
type Theme = Record<string, string>;
const T = (theme: Theme, name: string) => {
  const v = theme[name];
  if (!v) throw new Error(`token --${name} is not defined as a hex colour`);
  return v;
};

function expectAA(fg: string, bg: string, min = 4.5) {
  expect(contrast(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(min);
}

describe.each([
  ['light', light],
  ['dark', dark],
] as const)('marketplace tokens: contrast (%s)', (_name, theme) => {
  it('white on --primary and --brand fills (primary CTA, badges)', () => {
    expectAA(WHITE, T(theme, 'primary'));
    expectAA(WHITE, T(theme, 'brand'));
  });

  it('white on --brand-dark (hover fill)', () => {
    expectAA(WHITE, T(theme, 'brand-dark'));
  });

  it('--brand-text on every surface it is used on', () => {
    for (const surface of ['brand-light', 'brand-tint', 'background', 'card', 'muted']) {
      expectAA(T(theme, 'brand-text'), T(theme, surface));
    }
  });

  it('--trust-text on every surface a trust badge sits on (D17: a trust badge is a different colour family, so the pair is pinned)', () => {
    for (const surface of ['trust-bg', 'background', 'card', 'muted']) {
      expectAA(T(theme, 'trust-text'), T(theme, surface));
    }
  });

  it('--danger-text on page, card and danger-bg', () => {
    for (const surface of ['background', 'card', 'danger-bg']) {
      expectAA(T(theme, 'danger-text'), T(theme, surface));
    }
  });

  it('--destructive (inline error copy, `text-destructive`) on page and card (C-04 sweep)', () => {
    for (const surface of ['background', 'card']) {
      expectAA(T(theme, 'destructive'), T(theme, surface));
    }
  });

  it('--gold-text on page, card and gold-bg', () => {
    for (const surface of ['background', 'card', 'gold-bg']) {
      expectAA(T(theme, 'gold-text'), T(theme, surface));
    }
  });

  it('white on the --danger-solid and --gold-solid fills', () => {
    expectAA(WHITE, T(theme, 'danger-solid'));
    expectAA(WHITE, T(theme, 'gold-solid'));
  });

  it('white on --whatsapp and --telegram (C-02)', () => {
    expectAA(WHITE, T(theme, 'whatsapp'));
    expectAA(WHITE, T(theme, 'telegram'));
  });

  it('muted-foreground (input placeholder) on card', () => {
    expectAA(T(theme, 'muted-foreground'), T(theme, 'card'));
  });

  it('the large-type tokens still clear 3:1 (deal prices, icons)', () => {
    expectAA(T(theme, 'danger'), T(theme, 'card'), 3);
    expectAA(T(theme, 'gold'), T(theme, 'card'), 3);
  });
});

describe('brand tokens are split into fill and text (C-03)', () => {
  it('dark --primary is a fill, not the bright text emerald', () => {
    expect(dark.primary).toBe(light.primary);
    expect(dark['brand-text']).not.toBe(dark.brand);
  });
});

describe('decorative-only tokens (X-11)', () => {
  it('--ink-muted (2.80:1) is gone from the stylesheet and from the source', () => {
    expect(css).not.toContain('ink-muted');
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === '.next' || name === '__guards__') continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(tsx?|css)$/.test(name) && readFileSync(full, 'utf8').includes('ink-muted')) hits.push(full);
      }
    };
    walk(join(ROOT, 'components'));
    walk(join(ROOT, 'src'));
    expect(hits).toEqual([]);
  });
});
