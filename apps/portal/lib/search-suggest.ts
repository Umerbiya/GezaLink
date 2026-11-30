'use client';

import { useEffect, useRef, useState } from 'react';
import { suggestSearch, type SearchSuggestions } from '@/src/app/[locale]/(public)/actions';

/**
 * Ships dark: the suggestion list is off unless `NEXT_PUBLIC_SEARCH_SUGGEST=true` at build time
 * (docs/UI/public_web plan 3.3). With it off the search box is a plain text field that submits.
 */
export const SEARCH_SUGGEST_ENABLED = process.env.NEXT_PUBLIC_SEARCH_SUGGEST === 'true';

const EMPTY: SearchSuggestions = { areas: [], listings: [] };
export const SUGGEST_MIN_CHARS = 2;
const DEBOUNCE_MS = 250;

/**
 * Debounced suggestions for `query`. A server action cannot be aborted, so a stale response is
 * dropped by comparing a request counter instead. `pending` is derived (the answer on screen is
 * for a different query than the one typed), and a query that has become too short yields nothing,
 * never the previous answer.
 */
export function useSearchSuggestions(query: string, enabled: boolean) {
  const [answer, setAnswer] = useState<{ query: string; data: SearchSuggestions }>({ query: '', data: EMPTY });
  const requestId = useRef(0);
  const trimmed = query.trim();
  const active = enabled && SEARCH_SUGGEST_ENABLED && trimmed.length >= SUGGEST_MIN_CHARS;

  useEffect(() => {
    const id = ++requestId.current;
    if (!active) return;
    const timer = setTimeout(async () => {
      let data = EMPTY;
      try {
        data = await suggestSearch(trimmed);
      } catch {
        /* a failed lookup shows no suggestions; the typed search still works */
      }
      if (id === requestId.current) setAnswer({ query: trimmed, data });
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [active, trimmed]);

  if (!active) return { data: EMPTY, pending: false };
  return { data: answer.query === trimmed ? answer.data : EMPTY, pending: answer.query !== trimmed };
}
