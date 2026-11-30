/**
 * The v2 status tracker: plan parsing and trailer semantics.
 *
 *   node --import tsx --test scripts/__tests__/v2-status.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { applyTrailers, parsePlan, render } from '../v2-status';

const plan = parsePlan([
  {
    name: 'stage-1-x.md',
    text: '# Stage 1: decommission\n\n## S1.1 Hide `things`\n\n## S1.2 Sunset\n\n## Stage 1 exit gate\n',
  },
  { name: 'stage-0-y.md', text: '# Stage 0: foundations\n\n## S0.1 Clean tree\n' },
]);

describe('parsePlan', () => {
  it('collects stages in order with their phase headings', () => {
    assert.deepEqual(plan.map((s) => s.number), [0, 1]);
    assert.deepEqual(plan[1].phases.map((p) => p.id), ['S1.1', 'S1.2']);
    assert.equal(plan[1].phases[0].title, 'Hide things');
  });
});

describe('applyTrailers', () => {
  it('applies trailers oldest first; latest wins; done is sticky against Phase', () => {
    const r = applyTrailers(plan, [
      { sha: 'a1', date: '2026-12-01', body: 'x\n\nPhase: S1.1' },
      { sha: 'b2', date: '2026-12-02', body: 'y\n\nPhase-Done: S1.1, s0.1' },
      { sha: 'c3', date: '2026-12-03', body: 'z\n\nPhase: S1.1\nPhase-Blocked: S1.2\nGate-Passed: 0' },
    ]);
    assert.equal(r.phases.get('S1.1')!.state, 'done');
    assert.deepEqual(r.phases.get('S1.1')!.commits, ['a1', 'b2', 'c3']);
    assert.equal(r.phases.get('S0.1')!.state, 'done');
    assert.equal(r.phases.get('S1.2')!.state, 'blocked');
    assert.equal(r.gates.get(0), '2026-12-03');
  });

  it('reopen moves a done phase back to in progress', () => {
    const r = applyTrailers(plan, [
      { sha: 'a1', date: '2026-12-01', body: 'Phase-Done: S0.1' },
      { sha: 'b2', date: '2026-12-02', body: 'Phase-Reopen: S0.1' },
    ]);
    assert.equal(r.phases.get('S0.1')!.state, 'in_progress');
  });

  it('reports ids that are not in the plan', () => {
    const r = applyTrailers(plan, [{ sha: 'a1', date: '2026-12-01', body: 'Phase-Done: S9.9' }]);
    assert.deepEqual(r.unknown, ['S9.9']);
  });
});

describe('render', () => {
  it('shows overall progress and a row per phase', () => {
    const md = render(plan, applyTrailers(plan, [{ sha: 'a1', date: '2026-12-01', body: 'Phase-Done: S0.1' }]));
    assert.match(md, /1\/3 phases \(33%\)/);
    assert.match(md, /\| S0\.1 \| Clean tree \| ✅ Done \| 2026-12-01 \| `a1` \|/);
    assert.match(md, /\| S1\.2 \| Sunset \| ⬜ Not started \|/);
  });
});
