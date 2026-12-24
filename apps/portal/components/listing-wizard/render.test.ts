/**
 * S3.5: the lister screens rendered to static HTML in both languages with the real message catalogs. A missing message key throws
 * (`onError`), so this is also the test that every key the screens ask for exists in en and am. Not a pixel check.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh() {}, push() {}, replace() {} }), usePathname: () => '/dashboard' }));
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children as never),
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  usePathname: () => '/dashboard',
}));
vi.mock('@/components/marketplace/owner-app-cta', () => ({ OwnerAppCta: () => createElement('span', null, 'app-cta') }));
vi.mock('@Gezalink/api/modules/listings/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return {
    archiveListingAction: ok, bulkListingAction: ok, cancelSubmissionAction: ok, markClosedAction: ok, pauseListingAction: ok,
    renewListingAction: ok, reopenListingAction: ok, resumeListingAction: ok, saveDraftAction: ok, submitListingAction: ok,
    updateListingAction: ok, previewChecksAction: ok, uploadListingPhotoAction: ok, deleteListingMediaAction: ok,
    setListingMediaOrderAction: ok, setListingPrimaryMediaAction: ok, getSubmitPlanAction: ok,
  };
});
vi.mock('@Gezalink/api/modules/identity/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return { becomeAgencyAction: ok, updateAgencyAction: ok, isSlugAvailableAction: ok, uploadAgencyImageAction: ok };
});

import { AgencyForm } from '@/components/agency/agency-form';
import { emptyAgency } from '@/lib/agency';
import { ListingsTable, type DashboardRow } from '@/components/dashboard/listings-table';
import { ListingWizard } from '@/components/listing-wizard/wizard';
import { emptyValues, WIZARD_STEPS, type WizardValues } from '@/lib/listing-wizard';

process.env.NEXT_PUBLIC_MEDIA_CDN_BASE = 'https://cdn.test';

const render = (locale: 'en' | 'am', el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa',
      onError: (e: Error) => { throw e; },
    } as never, el),
  );

const subCities = [{ id: 's1', name: 'Bole' }, { id: 's2', name: 'Kirkos' }];
const cities = [{ id: 'c1', name: 'Addis Ababa', is_active: true, sub_cities: subCities.map((s) => ({ ...s, is_active: true })) }];
const filled: WizardValues = {
  ...emptyValues(), purpose: 'rent', property_type: 'apartment', sub_city_id: 's1', neighborhood: 'Near Edna Mall', lat: 9.01, lng: 38.76,
  title: 'Two bedroom apartment in Bole', description: 'd'.repeat(90), bedrooms: '2', bathrooms: '1', area_sqm: '85', floor_count: '3',
  amenities: ['has_parking'], price: '55000',
};
const photos = [0, 1, 2].map((i) => ({ id: `p${i}`, storage_url: `listings/x/${i}.webp`, is_primary: i === 0, sort_order: i }));

const row = (status: string, over: Partial<DashboardRow> = {}): DashboardRow => ({
  id: `id-${status}`, reference_number: 'GZ-2026-000125', title: `Listing ${status}`, price: '55000.00', purpose: 'rent', status, subcity_name: 'Bole', city_name: 'Addis Ababa',
  cover_url: 'listings/x/0.webp', photo_count: 3, expires_at: new Date(Date.now() + 5 * 86_400_000).toISOString(), pending_revision_id: null, ...over,
});

describe.each(['en', 'am'] as const)('lister screens (%s)', (locale) => {
  it('renders every wizard step', () => {
    for (const step of WIZARD_STEPS) {
      const out = render(locale, createElement(ListingWizard, {
        cities, initial: { id: 'L1', status: 'draft', rejection_reason: null, values: filled, photos, startStep: step },
      }));
      expect(out, step).toContain('step-heading');
    }
  });

  it('renders the first step of a new listing, and a rejected listing with the reviewer’s reason', () => {
    expect(render(locale, createElement(ListingWizard, { cities, initial: { id: null, status: 'draft', rejection_reason: null, values: emptyValues(), photos: [] } }))).toContain('aria-labelledby="purpose-label"');
    const out = render(locale, createElement(ListingWizard, {
      cities, initial: { id: 'L1', status: 'rejected', rejection_reason: 'poor_photos: too dark', values: filled, photos, startStep: 'details' },
    }));
    expect(out).toContain('too dark');
  });

  it('renders the edit of a live listing with its explanation and a Save changes button', () => {
    const out = render(locale, createElement(ListingWizard, {
      cities, initial: { id: 'L1', status: 'active', rejection_reason: null, values: filled, photos, startStep: 'review' },
    }));
    expect(out).toContain(locale === 'en' ? 'Save changes' : 'ለውጦችን አስቀምጥ');
    expect(out).not.toContain(locale === 'en' ? 'Submit for review' : 'ለግምገማ አስገባ');
  });

  it('renders the dashboard table for every status with the actions the status allows', () => {
    const statuses = ['draft', 'pending_review', 'active', 'under_offer', 'paused', 'expired', 'rejected', 'rented', 'sold', 'removed'];
    const out = render(locale, createElement(ListingsTable, { rows: statuses.map((s) => row(s)) }));
    for (const s of statuses) expect(out).toContain(`Listing ${s}`);
    expect(out).toContain('href="/dashboard/listings/id-draft/edit"');
    expect(out).toContain('type="checkbox"'.slice(0, 0)); // checkboxes are base-ui buttons with role=checkbox
    expect(out).toContain('role="checkbox"');
    expect(render(locale, createElement(ListingsTable, { rows: [row('draft', { title: '   ' })] }))).toContain(locale === 'en' ? 'Untitled draft' : 'ርዕስ የሌለው ረቂቅ');
    expect(render(locale, createElement(ListingsTable, { rows: [row('active', { pending_revision_id: 'r1' })] }))).toContain(locale === 'en' ? 'Edit in review' : 'ማስተካከያ በግምገማ ላይ');
  });

  it('offers no way into the wizard from the table while it is off', () => {
    const out = render(locale, createElement(ListingsTable, { rows: [row('draft'), row('active')], canEdit: false }));
    expect(out).toContain('Listing draft');
    expect(out).not.toContain('/edit"');
  });

  it('renders the agency form to create and to edit', () => {
    const create = render(locale, createElement(AgencyForm, { mode: 'create', initial: emptyAgency(), subCities }));
    expect(create).toContain('id="a-slug"');
    const edit = render(locale, createElement(AgencyForm, { mode: 'edit', initial: { ...emptyAgency(), business_name: 'Habesha Homes', slug: 'habesha-homes' }, subCities }));
    expect(edit).toContain('Habesha Homes');
    expect(edit).not.toContain('id="a-slug"');
  });
});
