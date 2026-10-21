import { describe, expect, it } from 'vitest';
import { tgLink, telLink, waLink } from './contact-links';

describe('contact-links', () => {
  it('builds WhatsApp links from formatted numbers', () => {
    expect(waLink('+251 91 123 4567')).toBe('https://wa.me/251911234567');
    expect(waLink('0911', 'Hi & bye')).toBe('https://wa.me/0911?text=Hi%20%26%20bye');
  });
  it('resolves Telegram handles, numbers and URLs', () => {
    expect(tgLink('@gezalink')).toBe('https://t.me/gezalink');
    expect(tgLink('+251911234567')).toBe('https://t.me/+251911234567');
    expect(tgLink('https://t.me/x')).toBe('https://t.me/x');
  });
  it('keeps only dialable characters in tel links', () => {
    expect(telLink('+251 (11) 555-0100')).toBe('tel:+251115550100');
  });
});
