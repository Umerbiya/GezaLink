/**
 * S6.3: the public words (help centre, terms, privacy) quote numbers that the services enforce. Each is pinned to its constant, so a
 * change in the code that is not followed by a change in the words fails here, with the sentence that is now untrue.
 * The wizard's own limits (photos, description length) are pinned in the portal (`apps/portal/lib/help.test.ts`).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ unstable_cache: <T>(fn: T) => fn, revalidatePath: () => undefined }));
vi.mock('@sentry/nextjs', () => ({ startSpan: (_o: unknown, f: () => unknown) => f(), captureException: () => undefined }));

import { MATERIAL_PRICE_CHANGE } from '../modules/listings/rules';
import { EVIDENCE_RETENTION_DAYS } from '../modules/identity/rules';
import { RETENTION_PURGE_DAYS } from '../modules/engagement/rules';
import { POSTING_DURATIONS } from '../modules/billing/posting-fee';
import { MIN_CREDIT_DAYS } from '../modules/billing/boosts';
import { EXPIRING_WINDOW_DAYS } from '../modules/listings/dashboard';

const messages = (locale: 'en' | 'am') =>
  JSON.parse(readFileSync(resolve(__dirname, `../../../../apps/portal/messages/${locale}.json`), 'utf8')) as {
    help: { pages: Record<string, unknown> };
    company: { terms: Record<string, string>; privacy: Record<string, string> };
  };

const en = messages('en');
const text = (v: unknown) => JSON.stringify(v);

describe('the public words quote what the code enforces', () => {
  it('posting lengths: 30, 60 or 90 days', () => {
    expect(POSTING_DURATIONS).toEqual([30, 60, 90]);
    expect(text(en.help.pages.payments)).toContain('30, 60 or 90 days');
  });

  it('a material edit is a price move of more than 30%', () => {
    expect(MATERIAL_PRICE_CHANGE).toBe(0.3);
    expect(text(en.help.pages.posting)).toContain('more than 30%');
  });

  it('the listing reminders: 7 days and 1 day before the end', () => {
    expect(EXPIRING_WINDOW_DAYS).toBe(7);
    expect(text(en.help.pages.posting)).toContain('7 days and 1 day before');
  });

  it('a boost comes back as credit when three or more days are left', () => {
    expect(MIN_CREDIT_DAYS).toBe(3);
    expect(en.company.terms.refundsBody).toContain('three or more are left');
    expect(text(en.help.pages.payments)).toContain('three or more are left');
  });

  it('retention: verification files and a deleted account\'s messages are held 90 days', () => {
    expect(EVIDENCE_RETENTION_DAYS).toBe(90);
    expect(RETENTION_PURGE_DAYS).toBe(90);
    expect(en.company.privacy.documentsBody).toContain('90 days');
    expect(en.company.privacy.retentionBody).toContain('90-day');
  });

  it('the terms name every section the page renders, in both languages', () => {
    const sections = ['using', 'accounts', 'listings', 'conduct', 'contacting', 'fees', 'refunds', 'suspension', 'liability', 'changes'];
    for (const l of ['en', 'am'] as const) {
      const terms = messages(l).company.terms;
      for (const s of sections) {
        expect(terms[`${s}Title`], `${l} ${s}Title`).toBeTruthy();
        expect(terms[`${s}Body`], `${l} ${s}Body`).toBeTruthy();
      }
      const privacy = messages(l).company.privacy;
      for (const s of ['collect', 'guest', 'use', 'messages', 'documents', 'sharing', 'retention', 'rights']) {
        expect(privacy[`${s}Title`], `${l} privacy ${s}Title`).toBeTruthy();
        expect(privacy[`${s}Body`], `${l} privacy ${s}Body`).toBeTruthy();
      }
    }
  });

  it('says nothing the product no longer is: no Karta check, advisor, agent-accompanied showing or managed channel', () => {
    for (const l of ['en', 'am'] as const) {
      const all = text(messages(l).company) + text(messages(l).help);
      expect(all, l).not.toMatch(/Karta-verified|Karta-checked|advisor|agent-accompanied|verified channel|Talk to GezaLink|managed (property )?marketplace/i);
    }
  });
});
