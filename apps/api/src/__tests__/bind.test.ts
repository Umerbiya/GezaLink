/**
 * Argument binding — the difference between an omitted argument and a NULL one.
 *
 * This is the file that exists because the first implementation got it wrong. The
 * original bound positionally (matching `packages/api/src/rpc.ts`), truncated the
 * list at the last supplied argument, and rejected any *gap*. Measured against the
 * running service, that turned the single most common guest request into a 422:
 *
 *     POST /v1/listings/<id>/contact-attempt  {"p_device_id":"dev-1"}
 *       → 422 invalid_input
 *
 * because `create_contact_attempt(p_listing_id, p_contact DEFAULT NULL,
 * p_device_id DEFAULT NULL)` supplies the 1st and 3rd and omits the 2nd. Named
 * notation — which is what PostgREST used — expresses that exactly, and the gap
 * rule disappeared along with the error class it needed.
 *
 * So the assertions below are mostly about *absence*: that an argument the caller
 * did not send does not appear in the bound map at all, which is the only way a
 * Postgres `DEFAULT` gets to apply.
 */

import { describe, expect, it } from 'vitest';

import { bindArgs, normaliseQuery } from '../rpc/bind.ts';
import { RPCS } from '../rpc/registry.ts';

const LISTING = '00000000-0000-0000-0000-0000000000aa';

describe('bindArgs / absent is not null', () => {
  it('omits an unsupplied optional argument entirely', () => {
    const bound = bindArgs(RPCS.create_contact_attempt, { id: LISTING }, { p_device_id: 'dev-1' });

    expect(Object.keys(bound)).toEqual(['p_listing_id', 'p_device_id']);
    // The one that matters: `p_contact` sits *between* them in the declaration and
    // is simply not mentioned, so the function's own DEFAULT applies.
    expect('p_contact' in bound).toBe(false);
  });

  it('binds an explicit null as null', () => {
    // Several mobile call sites send `null` deliberately (`p_status: null` for "no
    // filter"). That must reach the database as NULL, not be dropped.
    const bound = bindArgs(RPCS.list_broker_listings, {}, { p_status: null });
    expect(bound.p_status).toEqual({ value: null, cast: 'text' });
  });

  it('never invents a value for a default that is not NULL', () => {
    // `owner_create_listing` has `p_bedrooms DEFAULT 0`, `p_is_furnished DEFAULT
    // false` and `p_construction_status DEFAULT 'ready_to_move'`. Binding NULL for
    // any of them would overwrite a meaningful default with nothing.
    const bound = bindArgs(RPCS.owner_create_listing, {}, {
      p_title: 'A flat in Bole',
      p_description: 'Two bedrooms',
      p_price: '30000',
      p_property_type: 'apartment',
      p_purpose: 'rent',
      p_sub_city_id: LISTING,
    });

    expect(Object.keys(bound)).toEqual([
      'p_title',
      'p_description',
      'p_price',
      'p_property_type',
      'p_purpose',
      'p_sub_city_id',
    ]);
    for (const defaulted of ['p_bedrooms', 'p_is_furnished', 'p_construction_status']) {
      expect(defaulted in bound, defaulted).toBe(false);
    }
  });

  it('binds path parameters from the path, not the body', () => {
    const bound = bindArgs(RPCS.respond_offer, { id: LISTING }, { p_action: 'accept' });
    expect(bound.p_offer_id).toEqual({ value: LISTING, cast: 'uuid' });
    expect(bound.p_action).toEqual({ value: 'accept', cast: 'text' });
  });

  it('follows declared parameter order regardless of key order', () => {
    // Named notation makes order semantically irrelevant, but stable SQL text keeps
    // a slow-query log readable and Postgres's plan cache warm.
    const bound = bindArgs(RPCS.complete_broker_showing, { showingId: LISTING }, {
      p_note: 'tenant liked it',
      p_outcome: 'completed',
    });
    expect(Object.keys(bound)).toEqual(['p_showing_id', 'p_outcome', 'p_note']);
  });

  it('attaches the Postgres cast for every argument', () => {
    // The casts PostgREST inferred from the catalog and a raw bind does not
    // (phase-2-findings §1). `numeric` and `date` are the two that fail loudly
    // without one; `jsonb` and `uuid[]` fail by resolving to the wrong overload.
    const bound = bindArgs(RPCS.submit_offer, {}, {
      p_listing_id: LISTING,
      p_amount: '30000',
      p_occupant_count: 2,
      p_move_in_date: '2026-10-01',
    });
    expect(bound.p_listing_id).toMatchObject({ cast: 'uuid' });
    expect(bound.p_amount).toMatchObject({ cast: 'numeric' });
    expect(bound.p_occupant_count).toMatchObject({ cast: 'integer' });
    expect(bound.p_move_in_date).toMatchObject({ cast: 'date' });

    expect(bindArgs(RPCS.upsert_broker_listing, {}, { p_payload: {} }).p_payload).toMatchObject({
      cast: 'jsonb',
    });
    expect(
      bindArgs(RPCS.get_public_offer_counts, {}, { p_listing_ids: [LISTING] }).p_listing_ids,
    ).toMatchObject({ cast: 'uuid[]' });
  });

  it('binds nothing for a zero-argument function', () => {
    expect(bindArgs(RPCS.become_owner, {}, {})).toEqual({});
    expect(bindArgs(RPCS.get_my_listings, {}, {})).toEqual({});
  });
});

describe('normaliseQuery / a query string is all strings', () => {
  it('splits a comma-joined array argument', () => {
    const a = '00000000-0000-0000-0000-00000000000a';
    const b = '00000000-0000-0000-0000-00000000000b';
    expect(normaliseQuery(RPCS.get_public_offer_counts, { p_listing_ids: `${a},${b}` })).toEqual({
      p_listing_ids: [a, b],
    });
  });

  it('treats a single value as a one-element array', () => {
    // The case a naive `value.split(',')` gets right and a naive
    // `Array.isArray(value) ? value : [value]` gets wrong for multi-values.
    expect(normaliseQuery(RPCS.get_public_offer_counts, { p_listing_ids: LISTING })).toEqual({
      p_listing_ids: [LISTING],
    });
  });

  it('treats the empty string as an empty array, not [""]', () => {
    // A client with nothing to send would otherwise insert a blank entry —
    // `report_listing` would store an empty reason.
    expect(normaliseQuery(RPCS.get_public_offer_counts, { p_listing_ids: '' })).toEqual({
      p_listing_ids: [],
    });
  });

  it("maps the literal string 'null' back to null", () => {
    // `?p_status=null` is how "no filter" travels over a query string.
    expect(normaliseQuery(RPCS.list_broker_listings, { p_status: 'null' })).toEqual({
      p_status: null,
    });
  });

  it('drops parameters that are not arguments', () => {
    // A cache-buster or an analytics tag must not 422 a working request, while an
    // unknown *argument* still must — `.strict()` on the schema handles that, and
    // this is what keeps the two cases apart.
    expect(normaliseQuery(RPCS.get_my_offers, { p_limit: '20', _t: '12345' })).toEqual({
      p_limit: '20',
    });
  });

  it('leaves an absent argument absent', () => {
    expect(normaliseQuery(RPCS.get_my_offers, {})).toEqual({});
    expect('p_limit' in normaliseQuery(RPCS.get_my_offers, {})).toBe(false);
  });
});

/**
 * The casts, round-tripped through a real Postgres bind.
 *
 * `bindArgs` attaching `cast: 'jsonb'` is only half the claim; the other half is that
 * node-postgres actually sends a JS object, a JS array and a 20-digit numeric string
 * in a form Postgres accepts for that type. Three broker routes
 * (`upsert_broker_listing`, `close_broker_deal`, `save_agreement_draft`) pass a whole
 * payload as `jsonb`, and `p_amount`/`p_price` are `numeric` on the money path — so
 * these are the binds where a silent coercion would be most expensive.
 *
 * Asserted against the database rather than reasoned about, because the failure is
 * not a type error: a `numeric` that arrives as a double is still a number, just the
 * wrong one.
 */
describe.skipIf(!process.env.DATABASE_URL)('casts round-trip through Postgres', () => {
  it('jsonb, text[] and numeric all survive the bind', async () => {
    const { withUser } = await import('@Gezalink/api/rpc-core');

    const rows = await withUser({ id: '00000000-0000-0000-0000-000000000001' }, (tx) =>
      tx.$queryRawUnsafe<Array<{ title: string; arr: string[]; num: string }>>(
        `SELECT ($1::jsonb->>'title') AS title, ($2::text[]) AS arr, ($3::numeric)::text AS num`,
        { title: 'A flat in Bole', rooms: 2 },
        ['spam', 'fraud'],
        '12345678901234567890',
      ),
    );

    // A JS object reaches a jsonb parameter as JSON, not as "[object Object]".
    expect(rows[0].title).toBe('A flat in Bole');
    // A JS array reaches text[] as an array, not as a comma string.
    expect(rows[0].arr).toEqual(['spam', 'fraud']);
    // And the money path keeps every digit: this value is well past a double's
    // exact-integer range, which is why `numeric` args are carried as strings.
    expect(rows[0].num).toBe('12345678901234567890');
  });
});
