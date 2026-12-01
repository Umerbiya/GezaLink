/**
 * The client's request shaping, and the one property Phase 8 depends on: the
 * result shape is byte-for-byte what `supabase.rpc()` returned.
 *
 * `fetchImpl` is injected, so nothing here touches a network or a database. What
 * is asserted is the part that is easy to get subtly wrong and hard to notice: how
 * arguments become a URL and a body, and what an error turns into.
 */

import { describe, expect, it } from 'vitest';

import { createGezalinkClient, ROUTES, type RpcResponse } from './index';

type Recorded = { url: string; method: string; body: unknown; headers: Record<string, string> };

function clientWith(
  respond: (req: Recorded) => { status: number; body: unknown },
  getToken?: () => string | null,
) {
  const calls: Recorded[] = [];
  const client = createGezalinkClient({
    baseUrl: 'https://api.gezalink.com/',
    getToken,
    fetchImpl: (async (url: string, init: RequestInit) => {
      const recorded: Recorded = {
        url: String(url),
        method: init.method!,
        body: init.body ? JSON.parse(String(init.body)) : undefined,
        headers: init.headers as Record<string, string>,
      };
      calls.push(recorded);
      const { status, body } = respond(recorded);
      return {
        ok: status >= 200 && status < 300,
        status,
        text: async () => (body === undefined ? '' : JSON.stringify(body)),
      } as Response;
    }) as unknown as typeof fetch,
  });
  return { client, calls };
}

const ok = (data: unknown) => () => ({ status: 200, body: { data, error: null } });

describe('client / URL and body shaping', () => {
  it('substitutes a path parameter and keeps it out of the body', async () => {
    const { client, calls } = clientWith(ok({ status: 'accepted' }));

    await client.call('respond_offer', {
      p_offer_id: '11111111-1111-1111-1111-111111111111',
      p_action: 'accept',
    });

    expect(calls[0].url).toBe(
      'https://api.gezalink.com/v1/offers/11111111-1111-1111-1111-111111111111/respond',
    );
    // The server's schemas are `.strict()`: a path-bound argument in the body would
    // be an unknown key and a deliberate 422.
    expect(calls[0].body).toEqual({ p_action: 'accept' });
  });

  it('omits an undefined optional argument so the Postgres default applies', async () => {
    const { client, calls } = clientWith(ok(null));

    await client.call('owner_add_listing_media', {
      p_listing_id: '22222222-2222-2222-2222-222222222222',
      p_storage_url: 'listings/a.jpg',
      p_sort_order: undefined,
    });

    // `p_sort_order` must be *absent*, not null. This is the single distinction the whole
    // binding design turns on — see apps/api/src/rpc/bind.ts.
    expect(calls[0].body).toEqual({ p_storage_url: 'listings/a.jpg' });
    expect('p_sort_order' in (calls[0].body as object)).toBe(false);
  });

  it('sends an explicit null as null', async () => {
    const { client, calls } = clientWith(ok(null));
    await client.call('owner_add_listing_media', {
      p_listing_id: '22222222-2222-2222-2222-222222222222',
      p_storage_url: 'listings/a.jpg',
      p_sort_order: null,
    });
    // An explicit null is a value the caller chose; dropping it would apply the function's
    // DEFAULT instead of what was asked for.
    expect(calls[0].body).toEqual({ p_storage_url: 'listings/a.jpg', p_sort_order: null });
  });

  it('puts GET arguments in the query string', async () => {
    const { client, calls } = clientWith(ok([]));
    await client.call('get_my_offers', { p_limit: 50 });
    expect(calls[0].url).toBe('https://api.gezalink.com/v1/offers?p_limit=50');
    expect(calls[0].method).toBe('GET');
    expect(calls[0].body).toBeUndefined();
  });

  it('comma-joins an array argument in a query string', async () => {
    const { client, calls } = clientWith(ok([]));
    const a = '33333333-3333-3333-3333-333333333333';
    const b = '44444444-4444-4444-4444-444444444444';
    await client.call('get_public_offer_counts', { p_listing_ids: [a, b] });
    expect(decodeURIComponent(calls[0].url)).toBe(
      `https://api.gezalink.com/v1/listings/offer-counts?p_listing_ids=${a},${b}`,
    );
  });

  it("sends the literal 'null' in a query string so absent and NULL stay distinct", async () => {
    const { client, calls } = clientWith(ok([]));
    await client.call('owner_list_offers', { p_bucket: null });
    expect(calls[0].url).toBe('https://api.gezalink.com/v1/owner/offers?p_bucket=null');

    const { calls: calls2 } = await (async () => {
      const c = clientWith(ok([]));
      await c.client.call('owner_list_offers', {});
      return c;
    })();
    expect(calls2[0].url).toBe('https://api.gezalink.com/v1/owner/offers');
  });

  it('normalises a trailing slash on the base URL', async () => {
    const { client, calls } = clientWith(ok([]));
    await client.call('list_cities');
    expect(calls[0].url).toBe('https://api.gezalink.com/v1/geography/cities');
  });

  it('sends no body and no arguments for a zero-argument POST', async () => {
    const { client, calls } = clientWith(ok('tenant'));
    await client.call('become_owner');
    expect(calls[0].body).toEqual({});
  });
});

describe('client / authentication', () => {
  it('attaches the bearer token when there is one', async () => {
    const { client, calls } = clientWith(ok([]), () => 'token-abc');
    await client.call('get_my_notifications');
    expect(calls[0].headers.authorization).toBe('Bearer token-abc');
  });

  it('sends no authorization header for a guest', async () => {
    const { client, calls } = clientWith(ok([]), () => null);
    await client.call('list_cities');
    expect(calls[0].headers.authorization).toBeUndefined();
  });

  it('re-reads the token on every request', async () => {
    // The token rotates (Better Auth's JWT expires in 15 minutes). A client that
    // captured it once would start returning `unauthenticated` on a session that is
    // perfectly valid — and both apps render that as "please sign in".
    let current = 'first';
    const { client, calls } = clientWith(ok([]), () => current);
    await client.call('list_cities');
    current = 'second';
    await client.call('list_cities');
    expect(calls.map((c) => c.headers.authorization)).toEqual(['Bearer first', 'Bearer second']);
  });
});

describe('client / the result shape Phase 8 depends on', () => {
  it('returns { data, error: null } on success, exactly like supabase.rpc()', async () => {
    const { client } = clientWith(ok({ id: 'x' }));
    const result: RpcResponse<{ id: string }> = await client.call('submit_offer', {
      p_listing_id: '55555555-5555-5555-5555-555555555555',
      p_amount: 30000,
      p_occupant_count: 2,
      p_move_in_date: '2026-11-01',
    });
    expect(result).toEqual({ data: { id: 'x' }, error: null });
  });

  it('puts the bare RAISE code in error.message', async () => {
    // THE contract. `marketplace-app` does `ERROR_MESSAGES[err.message]`
    // (as `partner-app` did with `MESSAGES`), so it keeps working only if the code
    // lands in `message`, unwrapped.
    const { client } = clientWith(() => ({
      status: 409,
      body: { data: null, error: 'slot_taken', message: 'slot_taken' },
    }));
    const result = await client.call('cancel_showing', {
      p_showing_id: '55555555-5555-5555-5555-555555555555',
    });
    expect(result).toEqual({ data: null, error: { message: 'slot_taken' } });
  });

  it('falls back to `message` when `error` is absent', async () => {
    const { client } = clientWith(() => ({ status: 422, body: { message: 'offer_too_low' } }));
    const result = await client.call('withdraw_offer', {
      p_offer_id: '66666666-6666-6666-6666-666666666666',
    });
    expect(result.error).toEqual({ message: 'offer_too_low' });
  });

  it('never surfaces an HTML error page', async () => {
    // Nginx 502s, captive portals and proxy pages are all HTML. Forwarding any of
    // it would put markup through a copy-map lookup and into the UI.
    const { client } = clientWith(() => ({ status: 502, body: undefined }));
    const bad = createGezalinkClient({
      baseUrl: 'https://api.gezalink.com',
      fetchImpl: (async () =>
        ({
          ok: false,
          status: 502,
          text: async () => '<html><body>502 Bad Gateway</body></html>',
        }) as Response) as unknown as typeof fetch,
    });
    const result = await bad.call('list_cities');
    expect(result.error).toEqual({ message: 'internal_error' });
    expect(JSON.stringify(result)).not.toContain('html');
    void client;
  });

  it('maps a transport failure to network_error, not a raw exception', async () => {
    const client = createGezalinkClient({
      baseUrl: 'https://api.gezalink.com',
      fetchImpl: (async () => {
        throw new Error('Network request failed');
      }) as unknown as typeof fetch,
    });
    // A *code*, so it goes through the app's copy map like every server code rather
    // than being special-cased at each call site.
    expect(await client.call('list_cities')).toEqual({
      data: null,
      error: { message: 'network_error' },
    });
  });

  it('times out rather than hanging', async () => {
    const client = createGezalinkClient({
      baseUrl: 'https://api.gezalink.com',
      timeoutMs: 10,
      fetchImpl: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('Aborted')));
        })) as unknown as typeof fetch,
    });
    // React Native's fetch has no default timeout; a hung request and a broken one
    // look the same to someone watching a spinner.
    expect(await client.call('list_cities')).toEqual({
      data: null,
      error: { message: 'network_error' },
    });
  });

  it('reports a missing path parameter as invalid_input', async () => {
    const { client } = clientWith(ok(null));
    // A programming error rather than a server one, so it gets the input code
    // instead of being swallowed into a confusing 500.
    const result = await client.call('respond_offer', {
      p_offer_id: null as unknown as string,
      p_action: 'accept',
    });
    expect(result.error).toEqual({ message: 'invalid_input' });
  });
});

describe('client / the generated route table', () => {
  // The count is not pinned: the table is generated from apps/api's registry, and
  // a freshness test there fails if it is stale, so a hard-coded number only
  // breaks every time a route is added.
  it('is non-empty and every route name is a snake_case RPC name', () => {
    const names = Object.keys(ROUTES);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) expect(name).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('marks exactly the five guest routes public', () => {
    const publicRoutes = Object.entries(ROUTES)
      .filter(([, spec]) => spec.auth === 'public')
      .map(([name]) => name)
      .sort();
    expect(publicRoutes).toEqual([
      'create_find_me_request',
      'create_inquiry',
      'get_public_offer_counts',
      'list_cities',
      'list_sub_cities',
    ]);
  });

  it('every path parameter in a path is bound', () => {
    for (const [name, spec] of Object.entries(ROUTES)) {
      const params = [...spec.path.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
      expect(Object.values(spec.pathBound).sort(), name).toEqual(params.sort());
    }
  });

  it('the direct-read escape hatch builds a /v1 URL', async () => {
    const { client, calls } = clientWith(ok([]));
    await client.request('GET', '/listings?limit=50');
    expect(calls[0].url).toBe('https://api.gezalink.com/v1/listings?limit=50');
  });
});

describe('client / contract endpoints (R7)', () => {
  const rows = [{ id: '00000000-0000-0000-0000-000000000001', name: 'Addis Ababa' }];

  it('calls a no-input GET contract with no query string and returns the typed data', async () => {
    const { client, calls } = clientWith(ok(rows));

    const result = await client.contract('locations.listCities');

    expect(calls[0].url).toBe('https://api.gezalink.com/v1/locations/cities');
    expect(calls[0].method).toBe('GET');
    expect(calls[0].body).toBeUndefined();
    expect(result).toEqual({ data: rows, error: null });
    // The output is typed from the contract, not `unknown`.
    if (result.data) expect(result.data[0].name).toBe('Addis Ababa');
  });

  it('sends the bearer token like an RPC call does', async () => {
    const { client, calls } = clientWith(ok(rows), () => 'tok');
    await client.contract('locations.listSubCities');
    expect(calls[0].headers.authorization).toBe('Bearer tok');
  });

  it('returns the bare error code in error.message, same shape as call()', async () => {
    const { client } = clientWith(() => ({
      status: 422,
      body: { data: null, error: 'invalid_input', message: 'invalid_input' },
    }));
    expect(await client.contract('locations.listCities')).toEqual({
      data: null,
      error: { message: 'invalid_input' },
    });
  });

  it('answers internal_error for an unknown contract name instead of throwing', async () => {
    const { client, calls } = clientWith(ok(rows));
    const result = await (client.contract as (n: string) => Promise<RpcResponse<unknown>>)('nope.nothing');
    expect(result).toEqual({ data: null, error: { message: 'internal_error' } });
    expect(calls).toHaveLength(0);
  });
});

describe('app identification headers (v2 S0.6)', () => {
  function recorded(app?: { name?: string; version?: string; platform?: string }) {
    const calls: Array<Record<string, string>> = [];
    const client = createGezalinkClient({
      baseUrl: 'https://api.gezalink.com',
      app,
      fetchImpl: (async (_url: string, init: RequestInit) => {
        calls.push(init.headers as Record<string, string>);
        return { ok: true, status: 200, text: async () => JSON.stringify({ data: [], error: null }) } as Response;
      }) as unknown as typeof fetch,
    });
    return { client, calls };
  }

  it('sends the name, version and platform on every request', async () => {
    const { client, calls } = recorded({ name: 'marketplace', version: '2.4.1', platform: 'ios' });
    await client.request('GET', '/v1/config');
    await client.request('GET', '/v1/config');
    expect(calls).toHaveLength(2);
    for (const h of calls) {
      expect(h['x-app-name']).toBe('marketplace');
      expect(h['x-app-version']).toBe('2.4.1');
      expect(h['x-app-platform']).toBe('ios');
    }
  });

  it('sends nothing when the app does not identify itself', async () => {
    const { client, calls } = recorded();
    await client.request('GET', '/v1/config');
    expect(Object.keys(calls[0]).filter((k) => k.startsWith('x-app-'))).toEqual([]);
  });
});
