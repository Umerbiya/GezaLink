import { useEffect, useRef, useState } from 'react';

import { normalizeSearchText, SEARCH_LIMITS } from '@/lib/search-query';
import { fetchSuggestions, type Suggestion } from '@/services/api/search-repo';

const DEBOUNCE_MS = 200;

export interface SearchSuggestions {
  suggestions: Suggestion[];
  /** A request for the current text is in flight. */
  loading: boolean;
}

/**
 * What the search box offers for `text` (flag `v2_smart_search`): asked 200 ms after typing stops, from two characters, and an answer for
 * text that has since changed is dropped (the server echoes the text it answered, normalized). A failure is no suggestions.
 */
export function useSearchSuggestions(text: string, enabled: boolean): SearchSuggestions {
  const wanted = normalizeSearchText(text);
  const active = enabled && wanted.length >= SEARCH_LIMITS.suggestMinChars;
  const [answer, setAnswer] = useState<{ text: string; suggestions: Suggestion[] } | null>(null);
  const latest = useRef(wanted);
  useEffect(() => {
    latest.current = wanted;
  });

  useEffect(() => {
    if (!active) return;
    let live = true;
    const timer = setTimeout(() => {
      void fetchSuggestions(text)
        .then((r) => {
          if (live && r.text === latest.current) setAnswer(r);
        })
        .catch(() => {
          if (live) setAnswer({ text: latest.current, suggestions: [] });
        });
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `text` is read through the effect, the key is its normalized form
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, wanted]);

  if (!active) return { suggestions: [], loading: false };
  const current = answer?.text === wanted ? answer.suggestions : [];
  return { suggestions: current, loading: answer?.text !== wanted };
}
