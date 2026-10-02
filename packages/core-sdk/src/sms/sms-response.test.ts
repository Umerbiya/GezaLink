import { describe, expect, it } from 'vitest';
import { isSmsEthiopiaDelivered } from './sms-response';

describe('isSmsEthiopiaDelivered', () => {
  it('accepts the real SMS Ethiopia acceptance payload (sent:true, id:0)', () => {
    // The exact body that previously caused a false failure/500.
    expect(isSmsEthiopiaDelivered({ sent: true, id: 0, description: 'Accepted for delivery' })).toBe(true);
  });

  it("accepts an 'Accepted for delivery' description alone", () => {
    expect(isSmsEthiopiaDelivered({ description: 'Accepted for delivery' })).toBe(true);
  });

  it("accepts the legacy {status:'success'} shape", () => {
    expect(isSmsEthiopiaDelivered({ status: 'success' })).toBe(true);
  });

  it('rejects an explicit failure payload', () => {
    expect(isSmsEthiopiaDelivered({ sent: false, description: 'Invalid number' })).toBe(false);
  });

  it('rejects an empty / unknown payload', () => {
    expect(isSmsEthiopiaDelivered({})).toBe(false);
  });
});
