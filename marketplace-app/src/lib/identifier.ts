import { isValidEthiopianPhone, toE164Ethiopia } from '@/lib/phone';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isValidEmail = (raw: string): boolean => EMAIL_RE.test(raw.trim());

export type Identifier = { kind: 'email'; email: string } | { kind: 'phone'; phone: string };

/** Classify what someone typed as an email or an Ethiopian phone number; `null` when it is neither. */
export function detectIdentifier(raw: string): Identifier | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.includes('@')) return isValidEmail(value) ? { kind: 'email', email: value.toLowerCase() } : null;
  return isValidEthiopianPhone(value) ? { kind: 'phone', phone: toE164Ethiopia(value) } : null;
}

/** True when a contact string (as passed through the OTP screens) is an email rather than a phone number. */
export const isEmailContact = (contact: string): boolean => contact.includes('@');
