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

/** The label of the field a `validateStep` error is keyed by, so the summary can say WHICH fields need attention. */
export function fieldLabelKey(field: string, purpose: string): MessageKey {
  switch (field) {
    case 'purpose': return 'wizard.field.purpose';
    case 'property_type': return 'wizard.field.propertyType';
    case 'sub_city_id': return 'wizard.field.subCity';
    case 'lat': return 'wizard.map.label';
    case 'title': return 'wizard.field.title';
    case 'description': return 'wizard.field.description';
    case 'bedrooms': return 'wizard.field.bedrooms';
    case 'bathrooms': return 'wizard.field.bathrooms';
    case 'floor_count': return 'wizard.field.floor';
    case 'area_sqm': return 'wizard.field.area';
    case 'price': return purpose === 'sale' ? 'wizard.field.priceSale' : 'wizard.field.priceRent';
    case 'photos': return 'wizard.step.photos';
    default: return 'wizard.field.title';
  }
}
