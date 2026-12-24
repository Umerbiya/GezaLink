/**
 * dec-23 3.1: the portal uploads evidence through the server. These are the two service rules that needs: what may be removed
 * after a refused submission, and that one member never reaches another member's documents.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld } from '../../../__tests__/module-harness';
import { getEvidenceLinks, listMyVerifications, unreferencedEvidence } from '../verification';
import { fakeDeps, individual, keysFor, submittedRow } from './helpers';

const d = describe.skipIf(!hasDatabase);

d('unreferencedEvidence', () => {
  it('is only the caller\'s own uploads that no verification row holds', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const other = await individual(w, 'Sara Haile Mariam');
      const held = await submittedRow(w, me, fakeDeps());
      const [loose] = keysFor(me, 1);
      const [theirs] = keysFor(other, 1);
      const actor = await w.asUser(me);
      expect(await unreferencedEvidence(w.tx, actor, [...held.keys, loose!, theirs!, 'listings/x.jpg'])).toEqual([loose]);
    }));
});

d('another member\'s verification', () => {
  it('is in neither their list nor reachable by its id', () =>
    inWorld(async (w) => {
      const owner = await individual(w);
      const other = await individual(w, 'Sara Haile Mariam');
      const deps = fakeDeps();
      const row = await submittedRow(w, owner, deps);
      const actor = await w.asUser(other);
      expect((await listMyVerifications(w.tx, actor)).items.filter((i) => i.kind !== 'phone')).toEqual([]);
      expect(await w.refusal(() => getEvidenceLinks(w.tx, actor, { id: row.id }, deps))).toBe('verification_not_found');
    }));
});
