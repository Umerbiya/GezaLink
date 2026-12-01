/**
 * `@Gezalink/api-client` — the typed REST client the Expo app (`marketplace-app`) swapped onto in
 * Phase 8. It was written for two apps; `partner-app` was retired in v2 (S1.2) and is gone. Migration plan §3.3's third consumer of the registry, and §3.7's
 * "`packages/api-client` builds and type-checks under React Native's TS config".
 *
 * ---------------------------------------------------------------------------
 * The design constraint: Phase 8 must be a swap, not a rewrite
 * ---------------------------------------------------------------------------
 * `marketplace-app` has 13 repos and `partner-app` had 14 services, all of them
 * shaped like this:
 *
 *     const { data, error } = await supabase.rpc('submit_offer', { p_listing_id, … });
 *     if (error) throw error;                       // marketplace-app
 *     return MESSAGES[error.message] ?? …;          // partner-app
 *
 * The plan calls that seam "what makes Phase 8 tractable: swap the
 * implementations, keep every call site". A client with a *different* result shape
 * would break that promise — every `if (error)` and every `MESSAGES[error.message]`
 * would need rewriting, across 27 files, in two apps, under a forced-update
 * release.
 *
 * So `call()` returns **exactly what `supabase.rpc()` returned**:
 *
 *     { data: T; error: null } | { data: null; error: { message: string } }
 *
 * with `error.message` carrying the bare `RAISE` code. `partner-app`'s
 * `rpc.ts` became a one-line change and its 50-key `MESSAGES` map keeps
 * matching; `marketplace-app`'s `friendlyOfferError(err)` and friends keep
 * reading `err.message`. That is the entire reason this file does not invent a
 * nicer envelope.
 *
 * ---------------------------------------------------------------------------
 * Why return types are generic
 * ---------------------------------------------------------------------------
 * `call<T>(name, args)` — the `T` is the caller's. Argument types are generated
 * from the Postgres catalog and are exact; return shapes are built by
 * `jsonb_build_object` inside 84 function bodies and are not in any catalog.
 * Generating a guess would type-check and then be wrong at runtime, which is worse
 * than making the app name the shape it already names today
 * (`rpc<BrokerDeal[]>('list_broker_deals', …)`).
 *
 * ---------------------------------------------------------------------------
 * No dependencies
 * ---------------------------------------------------------------------------
 * Only `fetch`, `URL`-free string building and `JSON`. No zod (the *server*
 * validates; a second copy in the app would reject payloads the server accepts),
 * no `@Gezalink/*` (the mobile apps are not pnpm workspace members and cannot
 * resolve them), no Node built-ins.
 */

import {
  CONTRACTS,
  type ContractInputs,
  type ContractName,
  type ContractOutputs,
  type ContractSpec,
} from './contracts.generated';
import { ROUTES, type RpcArgs, type RpcName, type RouteSpec } from './generated';

export { CONTRACTS, ROUTES };
export type { RpcArgs, RpcName, RouteSpec };
export type * from './generated';
export type * from './contracts.generated';

/**
 * The result shape, identical to `supabase.rpc()`'s.
 *
 * `error.message` is the bare `RAISE EXCEPTION` code (`slot_taken`,
 * `offer_too_low`, …). Keep using it as a key into the app's copy map — that is
 * what the server's error contract guarantees (`apps/api/src/errors.ts`).
 */
export type RpcResponse<T> = { data: T; error: null } | { data: null; error: { message: string } };

export type ClientOptions = {
  /** e.g. `https://api.gezalink.com` — `EXPO_PUBLIC_API_BASE_URL`. */
  baseUrl: string;
  /**
   * The Better Auth bearer token, or `null`/`undefined` for a guest.
   *
   * A **function**, called per request, not a string captured at construction. The
   * token rotates (Better Auth's session `updateAge` is a day, the JWT's
   * `expirationTime` is 15 minutes), and a client holding a stale copy would start
   * failing silently — every RPC returning `unauthenticated`, which both apps
   * render as "please sign in" on a session that is actually fine.
   */
  getToken?: () => string | null | undefined | Promise<string | null | undefined>;
  /**
   * Which build is calling, sent as `x-app-name` / `x-app-version` / `x-app-platform` on every request.
   * The server's `endpoint_called` event (v2 S0.6) groups by it, which is how we know when no supported
   * build still calls a v1 route. Omit a field and its header is not sent (the server records `unknown`).
   */
  app?: { name?: string; version?: string; platform?: string };
  /** Per-request timeout in ms. Default 20s. */
  timeoutMs?: number;
  /** Injected in tests. Defaults to the global. */
  fetchImpl?: typeof fetch;
};

/**
 * Matches platform-level fetch/DNS failures.
 *
 * Copied in spirit from the deleted `partner-app/src/services/rpc.ts`, which had the same
 * check for the same reason: a raw Java/JS exception string must never reach a
 * user. The code returned here is `network_error`, which the app maps to its own
 * "No internet connection" copy — a *code*, so it goes through the same lookup as
 * every server code rather than being special-cased.
 */
const NETWORK_PATTERNS = [
  'unknownhost',
  'network request failed',
  'fetch failed',
  'failed to fetch',
  'timeout',
  'timed out',
  'aborted',
];

function isNetworkError(message: string): boolean {
  const m = message.toLowerCase();
  return NETWORK_PATTERNS.some((p) => m.includes(p));
}

/** Build the URL, substituting path parameters and appending query arguments. */
function buildUrl(baseUrl: string, spec: RouteSpec, args: Record<string, unknown>): string {
  let path = spec.path;
  const consumed = new Set<string>();

  for (const [argName, paramName] of Object.entries(spec.pathBound)) {
    const value = args[argName];
    if (value === undefined || value === null) {
      throw new Error(`[api-client] ${paramName} is required in the path but was not supplied`);
    }
    path = path.replace(`:${paramName}`, encodeURIComponent(String(value)));
    consumed.add(argName);
  }

  const url = `${baseUrl.replace(/\/+$/, '')}/v1${path}`;
  if (spec.source !== 'query') return url;

  const query: string[] = [];
  for (const [key, value] of Object.entries(args)) {
    if (consumed.has(key) || value === undefined) continue;
    // `null` is sent as the literal string so the server can tell it apart from
    // absent — omitting the key means "use the Postgres default", sending null
    // means "set NULL", and those are different things.
    const encoded =
      value === null
        ? 'null'
        : spec.arrayArgs.includes(key) && Array.isArray(value)
          ? value.map(String).join(',')
          : String(value);
    query.push(`${encodeURIComponent(key)}=${encodeURIComponent(encoded)}`);
  }
  return query.length > 0 ? `${url}?${query.join('&')}` : url;
}

/** Strip path-bound arguments from the JSON body — they travel in the path. */
function buildBody(spec: RouteSpec, args: Record<string, unknown>): string | undefined {
  if (spec.source !== 'body') return undefined;
  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    // Sending a path-bound argument in the body would be an unknown key, and the
    // server's schemas are `.strict()` — a deliberate 422 rather than a silently
    // ignored field, so it must not be sent.
    if (key in spec.pathBound) continue;
    // `undefined` is dropped so the Postgres default applies. `null` is kept.
    if (value === undefined) continue;
    body[key] = value;
  }
  return JSON.stringify(body);
}

/**
 * URL and body for a contract endpoint (v2, R7). Path keys fill `:name` segments;
 * the other keys travel in the query string (`GET`, `DELETE`) or the JSON body.
 * `undefined` is dropped; arrays are comma-joined in a query string.
 */
function buildContractRequest(
  baseUrl: string,
  name: ContractName,
  input: Record<string, unknown>,
): { url: string; body: string | undefined } {
  // Widened: with few contracts the literal types are too narrow to index with a string.
  const spec: ContractSpec = CONTRACTS[name];
  let path: string = spec.path;
  for (const param of spec.pathParams) {
    const value = input[param];
    if (value === undefined || value === null) {
      throw new Error(`[api-client] ${param} is required in the path of ${name}`);
    }
    path = path.replace(`:${param}`, encodeURIComponent(String(value)));
  }
  const rest = Object.entries(input).filter(
    ([key, value]) => !spec.pathParams.includes(key) && value !== undefined,
  );
  const url = `${baseUrl.replace(/\/+$/, '')}/v1${path}`;

  if (spec.source === 'body') {
    return { url, body: JSON.stringify(Object.fromEntries(rest)) };
  }
  const query = rest.map(
    ([key, value]) =>
      `${encodeURIComponent(key)}=${encodeURIComponent(Array.isArray(value) ? value.map(String).join(',') : String(value))}`,
  );
  return { url: query.length > 0 ? `${url}?${query.join('&')}` : url, body: undefined };
}

export type GezalinkClient = {
  /**
   * Call one RPC by name, with catalog-checked arguments.
   *
   * @example
   * const { data, error } = await client.call<{ status: string }>(
   *   'respond_offer',
   *   { p_offer_id: id, p_action: 'accept' },
   * );
   */
  call<T = unknown, N extends RpcName = RpcName>(
    name: N,
    args?: RpcArgs[N],
  ): Promise<RpcResponse<T>>;

  /**
   * Call one contract-first endpoint (v2, R7) by name. Input and output are typed from
   * the contract (`contracts.generated.ts`), and the server enforces both. Resolves to
   * the same `{ data, error }` result shape as `call`, with the bare error code in
   * `error.message`.
   *
   * @example
   * const { data, error } = await client.contract('locations.listCities');
   */
  contract<N extends ContractName>(
    name: N,
    ...args: Record<string, never> extends ContractInputs[N] ? [input?: ContractInputs[N]] : [input: ContractInputs[N]]
  ): Promise<RpcResponse<ContractOutputs[N]>>;

  /**
   * The five direct table/view reads, which are not RPCs.
   *
   * `path` is relative to `/v1`, e.g. `'/listings?limit=50'` or `'/favorites'`.
   * Kept as a thin escape hatch rather than 11 generated methods: these have no
   * catalog entry to generate from, and typing them by hand here would duplicate
   * the shapes the apps already declare.
   */
  request<T = unknown>(
    method: RouteSpec['method'],
    path: string,
    body?: unknown,
  ): Promise<RpcResponse<T>>;
};

export function createGezalinkClient(options: ClientOptions): GezalinkClient {
  const doFetch = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;

  async function send<T>(
    method: RouteSpec['method'],
    url: string,
    body: string | undefined,
  ): Promise<RpcResponse<T>> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (body !== undefined) headers['content-type'] = 'application/json';

    if (options.app?.name) headers['x-app-name'] = options.app.name;
    if (options.app?.version) headers['x-app-version'] = options.app.version;
    if (options.app?.platform) headers['x-app-platform'] = options.app.platform;

    const token = await options.getToken?.();
    if (token) headers.authorization = `Bearer ${token}`;

    // A hung request is indistinguishable from a broken one to a user staring at a
    // spinner, and React Native's fetch has no default timeout.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await doFetch(url, {
        method,
        headers,
        body,
        signal: controller.signal,
        // Cookies are for the portal; mobile authenticates with a bearer token.
        credentials: 'omit',
      });

      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = text ? JSON.parse(text) : null;
      } catch {
        // A proxy error page, a 502 from Nginx, a captive portal. Never surface the
        // HTML.
        return { data: null, error: { message: 'internal_error' } };
      }

      const envelope = parsed as { data?: unknown; error?: unknown; message?: unknown } | null;

      if (!response.ok) {
        // The server sends the bare code in both `error` and `message`; prefer
        // `error`, fall back to `message`, then to a generic code. Never a status
        // line — the app's copy map is keyed on codes.
        const code =
          typeof envelope?.error === 'string'
            ? envelope.error
            : typeof envelope?.message === 'string'
              ? envelope.message
              : 'internal_error';
        return { data: null, error: { message: code } };
      }

      return { data: (envelope?.data ?? null) as T, error: null };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        data: null,
        error: { message: isNetworkError(message) ? 'network_error' : 'internal_error' },
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    async call<T = unknown, N extends RpcName = RpcName>(name: N, args?: RpcArgs[N]) {
      const spec = ROUTES[name] as RouteSpec | undefined;
      if (!spec) {
        // Unreachable through the types; reachable from untyped JS.
        return { data: null, error: { message: 'internal_error' } } as RpcResponse<T>;
      }
      const supplied = (args ?? {}) as Record<string, unknown>;
      try {
        return await send<T>(
          spec.method,
          buildUrl(options.baseUrl, spec, supplied),
          buildBody(spec, supplied),
        );
      } catch (error) {
        // buildUrl throws on a missing path parameter — a programming error, not a
        // server one, so it gets the input code rather than being swallowed.
        return {
          data: null,
          error: { message: error instanceof Error ? 'invalid_input' : 'internal_error' },
        } as RpcResponse<T>;
      }
    },

    async contract<N extends ContractName>(name: N, ...args: [input?: ContractInputs[N]]) {
      const spec: ContractSpec | undefined = CONTRACTS[name];
      if (!spec) {
        return { data: null, error: { message: 'internal_error' } } as RpcResponse<ContractOutputs[N]>;
      }
      try {
        const { url, body } = buildContractRequest(
          options.baseUrl,
          name,
          (args[0] ?? {}) as Record<string, unknown>,
        );
        return await send<ContractOutputs[N]>(spec.method, url, body);
      } catch (error) {
        return {
          data: null,
          error: { message: error instanceof Error ? 'invalid_input' : 'internal_error' },
        } as RpcResponse<ContractOutputs[N]>;
      }
    },

    request<T = unknown>(method: RouteSpec['method'], path: string, body?: unknown) {
      const url = `${options.baseUrl.replace(/\/+$/, '')}/v1${path}`;
      return send<T>(method, url, body === undefined ? undefined : JSON.stringify(body));
    },
  };
}

// Pure helpers both Expo apps used to keep their own drifting copies of (P1.6).
export * from './shared';
