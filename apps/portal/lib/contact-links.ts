/**
 * Deep links for the messaging channels Ethiopians actually use. One copy for
 * the listing contact card, the viewing detail page and /company/contact.
 */

/** `https://wa.me/<digits>`, optionally with a prefilled message. */
export function waLink(number: string, text?: string): string {
  const base = `https://wa.me/${number.replace(/[^0-9]/g, '')}`;
  return text ? `${base}?text=${encodeURIComponent(text)}` : base;
}

/** A bare number → phone deep link; a @username or t.me URL passes through. */
export function tgLink(handle: string): string {
  const h = handle.trim();
  if (/^\+?[0-9]+$/.test(h)) return `https://t.me/+${h.replace(/[^0-9]/g, '')}`;
  if (h.startsWith('http')) return h;
  return `https://t.me/${h.replace(/^@/, '')}`;
}

/** `tel:` URI with only the dialable characters kept. */
export function telLink(phone: string): string {
  return `tel:${phone.replace(/[^0-9+]/g, '')}`;
}
