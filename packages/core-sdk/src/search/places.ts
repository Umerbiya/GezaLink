/**
 * The other names a city or sub-city is searched by (`cities` / `sub_cities` `name_am` and `aliases`; migration
 * `20261226100000_v2_smart_search`), as `/admin/geography` saves them. Pure, so the action and its test share it.
 *
 * - `name_am`: trimmed, at most 100 characters; blank is none.
 * - `aliases`: a list, or one string split on commas and new lines. Each is trimmed with its inner spaces collapsed, at most 60 characters;
 *   a blank, a repeat, or a spelling of the name itself (all compared normalized, so "Bolé" repeats "Bole") is dropped; at most 20.
 */

import { normalizeSearchText } from './normalize';

export const PLACE_NAME_LIMITS = { nameAmMax: 100, aliasMax: 60, aliasesMax: 20 } as const;

export type PlaceAlternatesInput = { name_am?: string | null; aliases?: readonly string[] | string | null };
export type PlaceAlternates = { name_am: string | null; aliases: string[] };

export function normalizePlaceAlternates(name: string, input: PlaceAlternatesInput): PlaceAlternates | { error: string } {
  const nameAm = (input.name_am ?? '').trim();
  if (nameAm.length > PLACE_NAME_LIMITS.nameAmMax) {
    return { error: `The Amharic name is at most ${PLACE_NAME_LIMITS.nameAmMax} characters.` };
  }
  const raw = typeof input.aliases === 'string' ? input.aliases.split(/[,\n]/) : [...(input.aliases ?? [])];
  const seen = new Set([normalizeSearchText(name), normalizeSearchText(nameAm)].filter(Boolean));
  const aliases: string[] = [];
  for (const a of raw) {
    const alias = a.replace(/\s+/g, ' ').trim();
    if (!alias) continue;
    if (alias.length > PLACE_NAME_LIMITS.aliasMax) return { error: `An alias is at most ${PLACE_NAME_LIMITS.aliasMax} characters: "${alias.slice(0, 20)}…".` };
    const key = normalizeSearchText(alias);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    aliases.push(alias);
  }
  if (aliases.length > PLACE_NAME_LIMITS.aliasesMax) return { error: `At most ${PLACE_NAME_LIMITS.aliasesMax} aliases.` };
  return { name_am: nameAm || null, aliases };
}
