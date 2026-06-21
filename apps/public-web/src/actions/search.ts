'use server';

import { searchAutocomplete } from '@kiraylink/api/public/search';

export async function searchAutocompleteAction(q: string) {
  return searchAutocomplete(q);
}
