/** dec-22 DEP-01: zod 3 builds one issue per bad element (GHSA-mrhx-c7xc-m3w5), so a long array is refused before any schema sees it. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { build } from '../server.ts';
import { loadEnv } from '../env.ts';

let app: FastifyInstance;
beforeAll(async () => {
  app = build(loadEnv());
  await app.ready();
});
afterAll(() => app.close());

describe('oversized arrays in a request body', () => {
  it.each(['/v1/listing-events', '/v1/listings/draft', '/v1/auth/sign-in/email'])('POST %s answers 422 before validating', async (url) => {
    const res = await app.inject({ method: 'POST', url, payload: { events: Array(1001).fill({}) } });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ data: null, error: 'invalid_input' });
  });
});
