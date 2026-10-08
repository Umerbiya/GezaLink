import { describe, expect, it } from 'vitest';

import { mayPresignAgreementPhoto } from '../routes/v1/documents.ts';

// D10 rule 3 (stage-2.md §2.8): the agreement photo may be registered by whoever filled the
// agreement or by the listing's designated closer. The presign route used to admit only the
// first, so a closer photographing an advisor-captured agreement was refused an upload URL
// even though `register_agreement_photo` would have accepted the result.
describe('mayPresignAgreementPhoto', () => {
  const advisor = 'advisor-1';
  const broker = 'broker-1';

  it('admits the capturer', () => {
    expect(mayPresignAgreementPhoto(advisor, advisor, null)).toBe(true);
  });

  it('admits the designated closer on an agreement someone else filled', () => {
    expect(mayPresignAgreementPhoto(broker, advisor, broker)).toBe(true);
  });

  it('refuses everyone else', () => {
    expect(mayPresignAgreementPhoto('stranger', advisor, broker)).toBe(false);
    expect(mayPresignAgreementPhoto('stranger', advisor, null)).toBe(false);
  });

  it('refuses when the agreement has no capturer and the actor is not the closer', () => {
    expect(mayPresignAgreementPhoto('anyone', null, null)).toBe(false);
  });
});
