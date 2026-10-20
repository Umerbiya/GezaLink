import { describe, expect, it } from 'vitest';
import { Prisma } from '@Gezalink/database';
import { integrityHoldReason } from '../deal-integrity';

const base = {
  closing_price: new Prisma.Decimal('15000'),
  accepted_offer_amount: new Prisma.Decimal('15000'),
  tenant_confirmation_status: 'not_required',
};

describe('integrityHoldReason: paper vs closing variance (P4.4)', () => {
  it('holds a deal whose closing price is far from the signed paper (20,000 vs 15,000)', () => {
    const reason = integrityHoldReason({ ...base, agreed_amount_variance_pct: new Prisma.Decimal('-25.00') });
    expect(reason).toMatch(/signed agreement by -25\.00%/);
  });

  it('holds a closing ABOVE the paper too: |variance| is what counts', () => {
    expect(integrityHoldReason({ ...base, agreed_amount_variance_pct: new Prisma.Decimal('4.00') })).not.toBeNull();
  });

  it('passes within tolerance, exactly at it, and with no agreement to compare', () => {
    expect(integrityHoldReason({ ...base, agreed_amount_variance_pct: new Prisma.Decimal('1.99') })).toBeNull();
    expect(integrityHoldReason({ ...base, agreed_amount_variance_pct: new Prisma.Decimal('-2.00') })).toBeNull();
    expect(integrityHoldReason({ ...base, agreed_amount_variance_pct: null })).toBeNull();
    expect(integrityHoldReason(base)).toBeNull();
  });

  it('honours a tolerance passed from the settings', () => {
    const t = { ...base, agreed_amount_variance_pct: new Prisma.Decimal('4.00') };
    expect(integrityHoldReason(t, 5)).toBeNull();
    expect(integrityHoldReason(t, 3)).not.toBeNull();
  });

  it('keeps the older triggers first', () => {
    expect(integrityHoldReason({ ...base, tenant_confirmation_status: 'mismatch', agreed_amount_variance_pct: new Prisma.Decimal('50') })).toMatch(/mismatch/);
    expect(integrityHoldReason({ ...base, closing_price: new Prisma.Decimal('10000') })).toMatch(/10% below/);
  });
});
