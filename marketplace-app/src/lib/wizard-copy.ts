import { LIMITS, type FieldError } from '@/lib/listing-wizard';
import type { MessageKey } from '@/i18n/messages';

/** The catalog key and placeholder values for a wizard field error (`validateStep` answers codes, never sentences). */
export function fieldErrorCopy(code: FieldError): { key: MessageKey; params?: Record<string, number> } {
  const key = `wizard.error.${code}` as MessageKey;
  if (code === 'titleShort') return { key, params: { min: LIMITS.minTitle } };
  if (code === 'descriptionShort') return { key, params: { min: LIMITS.minDescription } };
  if (code === 'photosFew') return { key, params: { min: LIMITS.minPhotos } };
  return { key };
}
