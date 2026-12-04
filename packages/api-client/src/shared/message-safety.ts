/**
 * The message safety hint for the Expo app (spec `engagement.md` §1). A copy of `packages/core-sdk/src/messaging`; the fixture
 * `core-sdk/src/__fixtures__/message-safety.json` holds both to the same answers (`shared.test.ts` and `messaging.test.ts` run it).
 */

export const MESSAGE_MAX_LENGTH = 2000;
export const MESSAGE_MAX_ATTACHMENTS = 5;
export const MESSAGE_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MESSAGE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MESSAGE_EDIT_WINDOW_MS = 5 * 60 * 1000;

export type SafetyHint = 'phone' | 'payment';

// A digit run with the separators people type in it: 0911 63 95 55, +251-911-639-555, (091) 163 9555.
const DIGIT_RUN = /\+?\d[\d\s\-.()]{7,}\d/g;

function looksLikeEthiopianMobile(digits: string): boolean {
  return /^251[79]\d{8}$/.test(digits) || /^0[79]\d{8}$/.test(digits) || /^[79]\d{8}$/.test(digits);
}

/** A mobile number in the text: the Ethiopian forms, or any international `+` number. */
export function containsPhoneNumber(text: string): boolean {
  for (const m of text.matchAll(DIGIT_RUN)) {
    const raw = m[0];
    const digits = raw.replace(/\D/g, '');
    if (looksLikeEthiopianMobile(digits)) return true;
    if (raw.trimStart().startsWith('+') && digits.length >= 10 && digits.length <= 15) return true;
  }
  return false;
}

const PAYMENT_WORDS = [
  /\b(send|transfer|wire|deposit)\b[^.!?\n]{0,30}\b(money|cash|birr|etb|payment|fee|advance)\b/i,
  /\b(advance|upfront|holding|booking)\s+(payment|fee|deposit)\b/i,
  /\bpay\s+(me\s+)?(first|before|in\s+advance|now)\b/i,
  /\b(telebirr|cbe\s*birr|chapa|western\s+union|moneygram|hellocash|amole)\b/i,
  /\b(bank\s+)?account\s*(number|no\.?|#)\b/i,
  /\b(commercial\s+bank|cbe|awash|dashen|abyssinia)\b[^.!?\n]{0,30}\b(account|acc)\b/i,
  /ገንዘብ\s*(ላክ|ላኩ|አስገባ)/,
  /ቅድመ\s*ክፍያ/,
  /ተቀማጭ\s*ገንዘብ/,
  /ቴሌ\s*ብር/,
  /የባንክ\s*(አካውንት|ሂሳብ)/,
];

// A bare bank account: a CBE account is 13 digits starting 1000.
const BANK_ACCOUNT = /\b1000\d{9}\b/;

/** Money talk in the text: a request to send, deposit or advance a payment, a wallet or a bank account. */
export function containsPaymentRequest(text: string): boolean {
  return BANK_ACCOUNT.test(text) || PAYMENT_WORDS.some((re) => re.test(text));
}

/**
 * The gentle hint to show beside a message that carries a phone number or a payment request (never a block): "For your safety, never pay
 * before viewing the property." `payment` wins when both are present.
 */
export function detectSafetyHint(text: string | null | undefined): SafetyHint | null {
  if (!text) return null;
  if (containsPaymentRequest(text)) return 'payment';
  if (containsPhoneNumber(text)) return 'phone';
  return null;
}
