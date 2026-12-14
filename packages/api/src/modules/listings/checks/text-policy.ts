/**
 * Check `text_policy` (spec §2): contact details and scam wording in the text a lister wrote.
 *
 *   fail  a word from the banned lists (`system_configuration.banned_words_en` / `_am`): scam phrases, prohibited content
 *   warn  a phone number, a URL or domain, an e-mail address or an @handle (the lister is shown a stripped version of the text),
 *         or a word from the flagged lists (`flagged_words_*`: "commission", broker fees)
 *   pass  none of those
 *
 * The scanned fields are the ones a seeker reads: title, description, neighbourhood and the agent's display name.
 * The point of the check is the platform's rule that contact happens in the app (the phone is revealed per listing, D13),
 * so a number in the description is a leak whether or not it is a scam.
 *
 * Matching, and where it is deliberately blunt:
 *   - English terms match on word boundaries ("bitcoin" is not "bitcoins" only because the list says so); Amharic terms
 *     match anywhere in a word, because the language attaches prefixes and suffixes ("በኮሚሽን" contains "ኮሚሽን").
 *     Both lists are applied to every field, with no language detection.
 *   - A phone number is a run of digits (spaces, dots, dashes and brackets allowed between them) that is an Ethiopian
 *     number: 0 or +251 / 251 / 00251 followed by 9 digits, or a bare 9-digit mobile (starting 7 or 9) written with
 *     separators. A bare 9-digit run with no separators is a price ("900000000"), not a phone. Digits spelled as words and
 *     numbers broken up by letters are not caught; that is what the moderator and the spot check are for.
 *   - Arabic-Indic and full-width digits are read as the digits they are.
 */

import type { CheckOutcome, ListingSnapshot, TextPolicy } from './types';

/** The lists in the column defaults of migration `20261201180000_v2_listing_checks`; a test pins the two together. */
export const DEFAULT_TEXT_POLICY: TextPolicy = {
  banned_words_en: [
    'western union', 'moneygram', 'wire transfer', 'advance payment', 'pay before viewing', 'deposit before viewing',
    'send me money', 'send money', 'gift card', 'bitcoin', 'crypto', 'guaranteed returns', 'investment opportunity',
  ],
  banned_words_am: ['ዌስተርን ዩኒየን', 'ቅድሚያ ክፍያ', 'ገንዘብ ላኩ', 'ቢትኮይን'],
  flagged_words_en: ['commission', 'broker fee', 'agent fee', 'brokerage'],
  flagged_words_am: ['ኮሚሽን', 'ደላላ'],
};

export type ContactKind = 'phone' | 'url' | 'email' | 'handle';
export interface ContactMatch {
  kind: ContactKind;
  /** Offsets into the field's original text. */
  start: number;
  end: number;
  text: string;
}

const FIELDS = ['title', 'description', 'neighborhood', 'agent_display_name'] as const;
export type TextField = (typeof FIELDS)[number];

// ---------------------------------------------------------------------------------------------
// Contact details
// ---------------------------------------------------------------------------------------------

const DIGIT_FOLD: Record<string, string> = {};
for (let i = 0; i < 10; i++) {
  DIGIT_FOLD[String.fromCharCode(0x0660 + i)] = String(i); // Arabic-Indic
  DIGIT_FOLD[String.fromCharCode(0x06f0 + i)] = String(i); // Extended Arabic-Indic
  DIGIT_FOLD[String.fromCharCode(0xff10 + i)] = String(i); // full-width
}
/** One character for one character, so offsets in the folded text are offsets in the original. */
const foldDigits = (s: string): string => s.replace(/[٠-٩۰-۹０-９]/g, (c) => DIGIT_FOLD[c]!);

const CHAIN = /\+?\d(?:[\s.\-()‐-―]*\d)*/g;
const PREFIXED = /^(?:(?:00)?251[1-9]\d{8}|0[1-9]\d{8})$/;
const BARE_MOBILE = /^[79]\d{8}$/;

function phoneMatches(folded: string): ContactMatch[] {
  const out: ContactMatch[] = [];
  for (const chain of folded.matchAll(CHAIN)) {
    const base = chain.index!;
    const groups = [...chain[0].matchAll(/\d+/g)].map((g) => ({ digits: g[0], start: base + g.index!, end: base + g.index! + g[0].length }));
    if (groups.reduce((n, g) => n + g.digits.length, 0) < 9) continue;
    for (let i = 0; i < groups.length; i++) {
      let digits = '';
      for (let j = i; j < groups.length; j++) {
        digits += groups[j]!.digits;
        if (digits.length > 14) break;
        const joined = j > i;
        if (PREFIXED.test(digits) || (joined && BARE_MOBILE.test(digits))) {
          const start = groups[i]!.start;
          const end = groups[j]!.end;
          // a leading "+" belongs to the number
          const s = start > 0 && folded[start - 1] === '+' ? start - 1 : start;
          out.push({ kind: 'phone', start: s, end, text: folded.slice(s, end) });
          i = j;
          break;
        }
      }
    }
  }
  return out;
}

const TLDS = 'com|net|org|info|biz|io|me|co|app|et|gov|edu|tv|xyz|link|ly|ai|dev|site|online|shop|tk';
const URL_PATTERNS: Array<[ContactKind, RegExp]> = [
  ['email', /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi],
  ['url', /\b(?:https?:\/\/|www\.)[^\s]+/gi],
  ['url', new RegExp(`\\b[a-z0-9][a-z0-9-]*(?:\\.[a-z0-9-]+)*\\.(?:${TLDS})\\b(?:\\/[^\\s]*)?`, 'gi')],
  ['handle', /(?<![\w@.])@[a-z0-9_]{4,32}\b/gi],
];

/** Every contact detail in `text`, in order, with overlapping hits (the domain inside an e-mail) collapsed into the first. */
export function findContacts(text: string): ContactMatch[] {
  const folded = foldDigits(text);
  const all: ContactMatch[] = phoneMatches(folded);
  for (const [kind, re] of URL_PATTERNS) {
    for (const m of folded.matchAll(re)) {
      // "see www.flats.et, call" ends the address before the comma
      const text = kind === 'url' ? m[0].replace(/[.,;:!?)\]'"]+$/, '') : m[0];
      all.push({ kind, start: m.index!, end: m.index! + text.length, text });
    }
  }
  all.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: ContactMatch[] = [];
  for (const m of all) {
    const last = out[out.length - 1];
    if (last && m.start < last.end) continue;
    out.push(m);
  }
  return out;
}

/** The text with every contact detail removed and the gaps tidied: what the lister is offered as a replacement. */
export function stripContacts(text: string, contacts: readonly ContactMatch[]): string {
  let out = text;
  for (const m of [...contacts].sort((a, b) => b.start - a.start)) out = out.slice(0, m.start) + out.slice(m.end);
  return out.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.;:!?])/g, '$1').trim();
}

// ---------------------------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------------------------

const normalize = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[​-‍⁠﻿]/g, '');
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The terms of `list` found in `text`. `boundary` is for English (whole words); Amharic terms match inside words. */
export function findTerms(text: string, list: readonly string[], boundary: boolean): string[] {
  const haystack = normalize(text);
  const hits: string[] = [];
  for (const raw of list) {
    const term = normalize(raw).trim();
    if (!term) continue;
    const found = boundary
      ? new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(term).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'u').test(haystack)
      : haystack.includes(term);
    if (found) hits.push(raw.trim());
  }
  return hits;
}

// ---------------------------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------------------------

export function checkTextPolicy(listing: ListingSnapshot, policy: TextPolicy): CheckOutcome {
  const banned: Array<{ term: string; field: TextField }> = [];
  const flagged: Array<{ term: string; field: TextField }> = [];
  const contacts: Array<{ kind: ContactKind; field: TextField; text: string }> = [];
  const suggestions: Partial<Record<TextField, string>> = {};

  for (const field of FIELDS) {
    const text = listing[field];
    if (!text) continue;
    for (const term of [...findTerms(text, policy.banned_words_en, true), ...findTerms(text, policy.banned_words_am, false)]) {
      banned.push({ term, field });
    }
    for (const term of [...findTerms(text, policy.flagged_words_en, true), ...findTerms(text, policy.flagged_words_am, false)]) {
      flagged.push({ term, field });
    }
    const found = findContacts(text);
    if (found.length > 0) {
      for (const c of found) contacts.push({ kind: c.kind, field, text: c.text.slice(0, 60) });
      suggestions[field] = stripContacts(text, found);
    }
  }

  if (banned.length === 0 && flagged.length === 0 && contacts.length === 0) return { status: 'pass', details: {} };
  return {
    status: banned.length > 0 ? 'fail' : 'warn',
    details: {
      ...(banned.length > 0 ? { banned } : {}),
      ...(flagged.length > 0 ? { flagged } : {}),
      ...(contacts.length > 0 ? { contacts, suggestions } : {}),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// A wording edit to a live listing (dec-13 R3.4)
// ---------------------------------------------------------------------------------------------

/** The wording a live edit may carry (the same four fields the check reads). */
export type WordingEdit = Partial<Record<TextField, string | null | undefined>>;

const clean = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

/**
 * The wording fields `edit` actually changes, with the value each will have once written (trimmed, blank as null: what
 * `listingData` stores). A field that is sent back unchanged is left out, so a listing that already carries a phone number is
 * not judged again for an edit that never touched that text.
 */
export function changedWording(current: Record<TextField, string | null>, edit: WordingEdit): Partial<Record<TextField, string | null>> {
  const out: Partial<Record<TextField, string | null>> = {};
  for (const field of FIELDS) {
    if (edit[field] === undefined) continue;
    const next = clean(edit[field]);
    if (next !== clean(current[field])) out[field] = next;
  }
  return out;
}

export interface LiveWordingVerdict {
  outcome: CheckOutcome;
  /** The changed fields that hold a banned term (what a refusal names). */
  bannedFields: TextField[];
  /** The changed fields with their contact details removed (the suggestion the lister is offered). */
  stripped: Partial<Record<TextField, string>>;
}

/** The pure text-policy check over the wording an edit would write: `fail` is refused, `warn` is written and sampled. */
export function checkLiveWording(changed: Partial<Record<TextField, string | null>>, policy: TextPolicy): LiveWordingVerdict {
  const snapshot = { id: '', title: '', description: null, price: '0', purpose: '', property_type: '', sub_city_id: '', neighborhood: null, agent_display_name: null, ...changed } as ListingSnapshot;
  const outcome = checkTextPolicy(snapshot, policy);
  const banned = (outcome.details.banned ?? []) as Array<{ field: TextField }>;
  return {
    outcome,
    bannedFields: [...new Set(banned.map((b) => b.field))],
    stripped: (outcome.details.suggestions ?? {}) as Partial<Record<TextField, string>>,
  };
}
