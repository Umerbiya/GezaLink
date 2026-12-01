/**
 * S3.2: one fixture table per automated check (spec `listing-lifecycle.md` §2). Pure: each check is a function of a listing
 * snapshot and the facts `facts.ts` fetches, so the cases are plain data.
 */
import { describe, expect, it } from 'vitest';

import { checkDuplicateListing, normalizeTitle, titleSimilarity } from '../checks/duplicate-listing';
import { checkDuplicatePhotos } from '../checks/duplicate-photos';
import { checkImageQuality } from '../checks/image-quality';
import { checkPriceSanity } from '../checks/price-sanity';
import { checkRequiredFields } from '../checks/required-fields';
import { evaluateChecks, summarize } from '../checks/run';
import { checkTextPolicy, DEFAULT_TEXT_POLICY, findContacts, stripContacts } from '../checks/text-policy';
import { CHECK_NAMES, type CheckFacts, type ListingSnapshot, type PhotoFact } from '../checks/types';

const listing = (over: Partial<ListingSnapshot> = {}): ListingSnapshot => ({
  id: '00000000-0000-4000-8000-000000000001',
  title: 'Two bedroom apartment in Bole',
  description: 'A bright two bedroom apartment on the fourth floor, close to the main road, with parking and a generator. '.repeat(1),
  price: '45000',
  purpose: 'rent',
  property_type: 'apartment',
  sub_city_id: '00000000-0000-4000-8000-0000000000aa',
  neighborhood: 'Bole Medhanialem',
  agent_display_name: null,
  ...over,
});

const photo = (i: number, over: Partial<PhotoFact> = {}): PhotoFact => ({
  id: `p${i}`, analyzed: true, width: 1600, height: 1200, is_blank: false, matches: 0, ...over,
});
const photos = (n: number, over: Partial<PhotoFact> = {}): PhotoFact[] => Array.from({ length: n }, (_, i) => photo(i, over));

const facts = (over: Partial<CheckFacts> = {}): CheckFacts => ({
  photos: photos(4),
  siblings: [],
  priceBand: { n: 40, p5: 15000, p95: 90000 },
  textPolicy: DEFAULT_TEXT_POLICY,
  ...over,
});

// ---------------------------------------------------------------------------------------------
describe('required_fields', () => {
  const cases: Array<[string, Partial<ListingSnapshot>, number, 'pass' | 'fail', string[]]> = [
    ['everything there', {}, 3, 'pass', []],
    ['title too short', { title: 'Short' }, 3, 'fail', ['title']],
    ['no price', { price: '0' }, 3, 'fail', ['price']],
    ['description 79 characters', { description: 'x'.repeat(79) }, 3, 'fail', ['description']],
    ['description exactly 80 characters', { description: 'x'.repeat(80) }, 3, 'pass', []],
    ['no description', { description: null }, 3, 'fail', ['description']],
    ['two photos', {}, 2, 'fail', ['photos']],
    ['three photos', {}, 3, 'pass', []],
    ['everything missing', { title: '', price: '0', description: null }, 0, 'fail', ['title', 'price', 'description', 'photos']],
    ['no sub-city', { sub_city_id: '' }, 3, 'fail', ['sub_city_id']],
  ];
  it.each(cases)('%s', (_name, over, nPhotos, status, missing) => {
    const r = checkRequiredFields(listing(over), photos(nPhotos));
    expect(r.status).toBe(status);
    expect(r.details.missing ?? []).toEqual(missing);
  });
});

// ---------------------------------------------------------------------------------------------
describe('text_policy', () => {
  const textCases: Array<[string, Partial<ListingSnapshot>, 'pass' | 'warn' | 'fail']> = [
    ['clean', {}, 'pass'],
    ['price in the text, with thousands separators', { description: 'Rent is 45,000 birr a month, 1,500,000 to buy the neighbour.' }, 'pass'],
    ['a bare nine-digit number is a price, not a phone', { description: 'Asking 900000000 ETB for the whole block.' }, 'pass'],
    ['a plain 8-digit number', { description: 'Plot number 12345678 in the registry.' }, 'pass'],
    ['mobile, local format', { description: 'Call 0911234567 for a viewing.' }, 'warn'],
    ['mobile, spaced', { description: 'Call 0911 23 45 67 for a viewing.' }, 'warn'],
    ['mobile, +251', { description: 'WhatsApp +251 911 234 567.' }, 'warn'],
    ['mobile, 251 without the plus', { description: 'Reach me on 251911234567 anytime.' }, 'warn'],
    ['mobile, 00251', { description: 'Reach me on 00251911234567.' }, 'warn'],
    ['mobile, dashes', { description: 'Phone 091-123-4567.' }, 'warn'],
    ['bare mobile, spaced', { description: 'Phone 911 23 45 67.' }, 'warn'],
    ['Addis landline', { description: 'Office 0111234567.' }, 'warn'],
    ['Arabic-Indic digits', { description: 'Phone ٠٩١١٢٣٤٥٦٧ now.' }, 'warn'],
    ['full-width digits', { description: 'Phone ０９１１２３４５６７ now.' }, 'warn'],
    ['phone in the title', { title: 'Apartment Bole call 0911234567' }, 'warn'],
    ['phone in the agent name', { agent_display_name: 'Abebe 0911234567' }, 'warn'],
    ['https url', { description: 'Photos at https://example.com/my-flat please.' }, 'warn'],
    ['www url', { description: 'More at www.myflats.et today.' }, 'warn'],
    ['telegram link', { description: 'Join t.me/bole_flats for more.' }, 'warn'],
    ['e-mail', { description: 'Write to abebe@example.com for details.' }, 'warn'],
    ['@handle', { description: 'Telegram @abebe_bole for details.' }, 'warn'],
    ['flagged word: commission', { description: 'No commission, deal directly with the owner of the flat.' }, 'warn'],
    ['flagged word, other case', { description: 'COMMISSION is paid by the tenant.' }, 'warn'],
    ['flagged Amharic term inside a word', { description: 'ያለ ኮሚሽን አፓርታማ' }, 'warn'],
    ['flagged Amharic with a prefix', { description: 'በኮሚሽን የሚከራይ' }, 'warn'],
    ['banned: western union', { description: 'Pay the deposit by Western Union before the visit.' }, 'fail'],
    ['banned: spaced out', { description: 'send   money first' }, 'fail'],
    ['banned: Amharic', { description: 'ቅድሚያ ክፍያ ይላኩ' }, 'fail'],
    ['banned wins over contact details', { description: 'Wire transfer to 0911234567 please.' }, 'fail'],
    ['banned word only inside a longer word is fine', { description: 'We talk about cryptocurrency elsewhere, not here, this is a flat.' }, 'pass'],
    ['banned word with punctuation around it', { description: 'No crypto, no deposits.' }, 'fail'],
  ];
  it.each(textCases)('%s', (_name, over, status) => {
    expect(checkTextPolicy(listing(over), DEFAULT_TEXT_POLICY).status).toBe(status);
  });

  it('reports each hit with its field, and suggests the text without the contact details', () => {
    const r = checkTextPolicy(listing({ description: 'Nice flat. Call 0911 23 45 67 or visit www.flats.et, no commission.' }), DEFAULT_TEXT_POLICY);
    expect(r.status).toBe('warn');
    const d = r.details as { contacts: Array<{ kind: string; field: string }>; flagged: Array<{ term: string }>; suggestions: Record<string, string> };
    expect(d.contacts.map((c) => c.kind)).toEqual(['phone', 'url']);
    expect(d.contacts.every((c) => c.field === 'description')).toBe(true);
    expect(d.flagged.map((f) => f.term)).toEqual(['commission']);
    expect(d.suggestions.description).toBe('Nice flat. Call or visit, no commission.');
    expect(d.suggestions.description).not.toMatch(/0911|www/);
  });

  it('finds two adjacent numbers as two phones, and a spaced number as one', () => {
    expect(findContacts('0911234567 0922334455').map((m) => m.kind)).toEqual(['phone', 'phone']);
    expect(findContacts('0911 23 45 67')).toHaveLength(1);
  });

  it('an e-mail is one hit, not an e-mail and a domain', () => {
    expect(findContacts('abebe@example.com').map((m) => m.kind)).toEqual(['email']);
  });

  it('stripContacts tidies the gaps', () => {
    const text = 'Call 0911234567, thanks';
    expect(stripContacts(text, findContacts(text))).toBe('Call, thanks');
  });

  it('uses the lists it is given (an admin edit takes effect)', () => {
    const policy = { ...DEFAULT_TEXT_POLICY, banned_words_en: ['villa'], flagged_words_en: [] };
    expect(checkTextPolicy(listing({ description: 'a lovely villa near the road, with a garden and a view' }), policy).status).toBe('fail');
    expect(checkTextPolicy(listing({ description: 'a wonderful commission free flat near the road' }), policy).status).toBe('pass');
  });

  it('an empty list matches nothing', () => {
    const none = { banned_words_en: [], banned_words_am: [], flagged_words_en: [], flagged_words_am: [] };
    expect(checkTextPolicy(listing({ description: 'western union commission' }), none).status).toBe('pass');
  });
});

// ---------------------------------------------------------------------------------------------
describe('duplicate_photos', () => {
  const cases: Array<[string, PhotoFact[], 'pass' | 'warn' | 'fail']> = [
    ['no matches', photos(5), 'pass'],
    ['no photos at all', [], 'pass'],
    ['one photo matches', [photo(0, { matches: 1 }), ...photos(3).slice(1)], 'warn'],
    ['two photos match', [photo(0, { matches: 1 }), photo(1, { matches: 4 }), photo(2)], 'warn'],
    ['three photos match', [photo(0, { matches: 1 }), photo(1, { matches: 1 }), photo(2, { matches: 2 }), photo(3)], 'fail'],
    ['one photo matching many others is still one match', [photo(0, { matches: 9 }), photo(1), photo(2)], 'warn'],
    ['photos not hashed yet', [photo(0, { analyzed: false }), photo(1), photo(2)], 'warn'],
    ['a photo that is not hashed cannot count as a match', [photo(0, { analyzed: false, matches: 5 }), photo(1), photo(2), photo(3, { analyzed: false })], 'warn'],
  ];
  it.each(cases)('%s', (_name, ps, status) => {
    expect(checkDuplicatePhotos(ps).status).toBe(status);
  });

  it('names this listing\'s matched photos and never another listing', () => {
    const r = checkDuplicatePhotos([photo(0, { matches: 2 }), photo(1), photo(2, { matches: 1 })]);
    expect(r.details).toEqual({ match_count: 2, matched_media_ids: ['p0', 'p2'] });
  });

  it('an unhashed photo does not turn three real matches into a pass', () => {
    const r = checkDuplicatePhotos([photo(0, { matches: 1 }), photo(1, { matches: 1 }), photo(2, { matches: 1 }), photo(3, { analyzed: false })]);
    expect(r.status).toBe('fail');
    expect(r.details.pending_media_ids).toEqual(['p3']);
  });
});

// ---------------------------------------------------------------------------------------------
describe('duplicate_listing', () => {
  const sibling = (title: string, price = '45000') => ({ id: 's1', title, price });
  const cases: Array<[string, string, string, 'pass' | 'warn']> = [
    ['the same title', 'Two bedroom apartment in Bole', 'Two bedroom apartment in Bole', 'warn'],
    ['case and punctuation', 'Two bedroom apartment in Bole', '2 bedroom apartment, Bole!'.replace('2', 'Two'), 'warn'],
    ['one word changed in a long title', 'Spacious two bedroom apartment in Bole near Atlas', 'Spacious two bedroom apartment in Bole near Edna', 'warn'],
    ['a different flat', 'Two bedroom apartment in Bole', 'Studio for rent near Piassa, furnished', 'pass'],
    ['same words, a different place', 'Two bedroom apartment in Bole', 'Three bedroom house in Gerji with garden', 'pass'],
  ];
  it.each(cases)('%s', (_name, mine, theirs, status) => {
    expect(checkDuplicateListing(listing({ title: mine }), [sibling(theirs)]).status).toBe(status);
  });

  it('no sibling, no warning', () => {
    expect(checkDuplicateListing(listing(), []).status).toBe('pass');
  });

  it('lists each similar sibling of the lister\'s own, with its similarity', () => {
    const r = checkDuplicateListing(listing(), [sibling('Two bedroom apartment in Bole'), { id: 's2', title: 'Garage near Mexico', price: '45000' }]);
    expect(r.details.matches).toEqual([{ listing_id: 's1', title: 'Two bedroom apartment in Bole', price: '45000', similarity: 1 }]);
  });

  it('similarity: identical 1, empty 0, symmetric, and the threshold is "more than 0.8"', () => {
    expect(titleSimilarity('abc def', 'ABC, def!')).toBe(1);
    expect(titleSimilarity('', '')).toBe(0);
    expect(titleSimilarity('kitten', 'sitting')).toBeCloseTo(1 - 3 / 7, 5);
    expect(titleSimilarity('abcde fghij', 'abcde fghxx')).toBe(titleSimilarity('abcde fghxx', 'abcde fghij'));
    // exactly 0.8 is not "more than 0.8"
    expect(titleSimilarity('abcdefghij', 'abcdefghxx')).toBeCloseTo(0.8, 10);
    expect(checkDuplicateListing(listing({ title: 'abcdefghij' }), [sibling('abcdefghxx')]).status).toBe('pass');
  });

  it('normalises Amharic titles without losing the letters', () => {
    expect(normalizeTitle('  ባለ ሁለት   መኝታ, ቦሌ! ')).toBe('ባለ ሁለት መኝታ ቦሌ');
  });
});

// ---------------------------------------------------------------------------------------------
describe('price_sanity', () => {
  const band = { n: 40, p5: 15000, p95: 90000 }; // accepted: [5000, 270000]
  const cases: Array<[string, string, typeof band, 'pass' | 'warn']> = [
    ['inside the band', '45000', band, 'pass'],
    ['on the lower edge', '5000', band, 'pass'],
    ['just under the lower edge', '4999', band, 'warn'],
    ['on the upper edge', '270000', band, 'pass'],
    ['just over the upper edge', '270001', band, 'warn'],
    ['absurdly high', '45000000', band, 'warn'],
    ['too few comparable listings', '45000000', { n: 9, p5: 15000, p95: 90000 }, 'pass'],
    ['exactly the minimum sample', '45000000', { n: 10, p5: 15000, p95: 90000 }, 'warn'],
    ['no market at all', '1', { n: 0, p5: null, p95: null }, 'pass'],
  ];
  it.each(cases)('%s', (_name, price, b, status) => {
    expect(checkPriceSanity(listing({ price }), b).status).toBe(status);
  });

  it('says which way the price is off and what the band is', () => {
    const r = checkPriceSanity(listing({ price: '100' }), band);
    expect(r.details).toMatchObject({ below_market: true, band: { low: 5000, high: 270000 }, sample: 40 });
  });
});

// ---------------------------------------------------------------------------------------------
describe('image_quality', () => {
  const cases: Array<[string, PhotoFact[], 'pass' | 'warn']> = [
    ['all large', photos(3), 'pass'],
    ['exactly 800x600', photos(3, { width: 800, height: 600 }), 'pass'],
    ['portrait 600x800 is the same size', photos(3, { width: 600, height: 800 }), 'pass'],
    ['799x600', [photo(0, { width: 799, height: 600 })], 'warn'],
    ['800x599', [photo(0, { width: 800, height: 599 })], 'warn'],
    ['a thumbnail', [photo(0, { width: 320, height: 240 })], 'warn'],
    ['a blank picture', [photo(0, { is_blank: true })], 'warn'],
    ['not analysed yet', [photo(0, { analyzed: false, width: null, height: null, is_blank: null })], 'warn'],
    ['no photos', [], 'pass'],
  ];
  it.each(cases)('%s', (_name, ps, status) => {
    expect(checkImageQuality(ps).status).toBe(status);
  });

  it('names the photos at fault', () => {
    const r = checkImageQuality([photo(0), photo(1, { width: 300, height: 200 }), photo(2, { is_blank: true }), photo(3, { analyzed: false })]);
    expect(r.details).toMatchObject({ low_resolution_media_ids: ['p1'], blank_media_ids: ['p2'], pending_media_ids: ['p3'] });
  });
});

// ---------------------------------------------------------------------------------------------
describe('evaluateChecks', () => {
  it('runs all six, in the documented order, and a clean listing passes every one', () => {
    const results = evaluateChecks(listing(), facts());
    expect(results.map((r) => r.check)).toEqual([...CHECK_NAMES]);
    expect(results.every((r) => r.status === 'pass')).toBe(true);
    expect(summarize(results)).toEqual({ pass: 6, warn: 0, fail: 0 });
  });

  it('a listing with several problems reports each on its own check', () => {
    const results = evaluateChecks(
      listing({ description: 'Call 0911234567 for details of this flat, no commission, send me money first please ok?'.padEnd(90, '.') }),
      facts({ photos: [photo(0, { matches: 1 }), photo(1, { width: 200, height: 100 }), photo(2)] }),
    );
    const by = Object.fromEntries(results.map((r) => [r.check, r.status]));
    expect(by).toEqual({
      required_fields: 'pass', text_policy: 'fail', duplicate_photos: 'warn',
      duplicate_listing: 'pass', price_sanity: 'pass', image_quality: 'warn',
    });
    expect(summarize(results)).toEqual({ pass: 3, warn: 2, fail: 1 });
  });
});
