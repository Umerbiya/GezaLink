import type { MessageKey } from '@/i18n/messages';

/**
 * Error code -> English copy for Plan & billing, Invoices and the agency page (S6.4): the codes the `billing.*` plan and invoice contracts and
 * the `identity.*` agency contracts answer. `apps/api`'s error-contract test reads this map to prove every code here is still one the server
 * can raise; the screens show the translated `planError.<code>` string and fall back to this one. `plan-errors.test.ts` holds the two equal and
 * holds the map to the contracts' error lists.
 */
const ERROR_MESSAGES: Record<string, string> = {
  forbidden: 'You cannot do this with your account.',
  account_suspended: 'Your account is suspended, so you can read this page but not change it.',
  subscription_not_found: 'You have no plan. Choose one first.',
  subscription_not_active: 'Your plan is not active, so this change is not open.',
  subscription_not_upgradable: 'Your plan cannot be upgraded right now.',
  subscription_not_downgradable: 'Your plan cannot be moved to a smaller one right now.',
  subscription_already_active: 'You already have a plan. Upgrade or renew it instead.',
  subscription_order_open: 'An order for your plan is already waiting. Pay it or cancel it first.',
  subscription_plan_mismatch: 'That plan does not fit your current one.',
  plan_not_found: 'That plan no longer exists. Reload the screen.',
  plan_not_available: 'That plan is not on sale.',
  plan_not_allowed_for_account: 'That plan is not open to your type of account.',
  product_not_available: 'That plan has no price for this period yet.',
  price_not_set: 'That plan has no price for this period yet.',
  reference_exhausted: 'We could not create the order. Try again in a minute.',
  invoice_not_found: 'We could not find that invoice.',
  invoice_pdf_pending: 'The PDF is being prepared. Try again in a minute.',
  invoice_pdf_unavailable: 'The PDF is not available. Try again later.',
  invalid_locale: 'That language is not available for invoices.',
  invalid_billing_name: 'Use at most 160 characters for the name.',
  invalid_tin: 'A TIN has 5 to 20 letters, digits or dashes.',
  invalid_address: 'Use at most 300 characters for the address.',
  invalid_business_name: 'Enter your business name, up to 160 characters.',
  invalid_slug: 'The address uses letters, numbers and dashes, 3 to 60 characters.',
  slug_taken: 'That address is taken. Try another.',
  already_agency: 'Your account is already an agency.',
  not_agency: 'Your account is not an agency yet.',
  invalid_sub_city: 'Choose a sub-city from the list.',
  invalid_phone: 'Enter a phone number such as 0911 234 567.',
  invalid_website: 'Enter a full web address that starts with https://.',
  invalid_languages: 'Choose from the languages we list.',
  invalid_about: 'The description is too long.',
  invalid_media_key: 'The picture could not be used. Upload it again.',
  unsupported_format: 'Use a JPEG, PNG or WebP picture.',
  file_too_large: 'That picture is larger than 5 MB.',
  unauthenticated: 'Sign in to continue.',
};

export { ERROR_MESSAGES as PLAN_ERROR_MESSAGES };

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

function codeOf(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) return String((err as { message: unknown }).message).trim();
  return '';
}

/** User-facing copy for a failed call, in the app's language; a transport failure says so, an unknown code gets one generic line. */
export function planErrorMessage(err: unknown, t: Translate): string {
  const code = codeOf(err);
  if (code === 'network_error') return t('planError.network_error');
  const key = `planError.${code}` as MessageKey;
  const translated = code ? t(key) : '';
  if (translated && translated !== key) return translated;
  return ERROR_MESSAGES[code] ?? t('planError.generic');
}
