'use server';

import { searchAutocomplete } from '@Gezalink/api/public/search';

export async function searchAutocompleteAction(q: string) {
  return searchAutocomplete(q);
}
