/**
 * The dec-13 remediation tracker: plan parsing, finding parsing and trailer semantics.
 *
 *   node --import tsx --test scripts/__tests__/dec13-status.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { applyTrailers, closedFindings, parseFindings, parsePlan, readyPhases, render } from '../dec13-status';

const stages = parsePlan([
  {
    name: 'stage-2-b.md',
    text: [
      '# Stage 2: Security',
      '## R2.1 Email `override`',
      '- **Type:** build',
      '- **Resolves:** AUD-010, AUD-028',
      '- **Depends on:** R1.1',
      '- **Decision:** DEC-8',
      '## Exit gate',
      '- **Resolves:** AUD-099',
    ].join('\n'),
  },
  {
    name: 'stage-1-a.md',
    text: [
      '# Stage 1: Secure',
      'intro',
      '## R1.1 Push',
      '- **Type:** ops (owner)',
      '- **Resolves:** AUD-002, AUD-010',
      '- **Depends on:** none',
    ].join('\n'),
  },
]);

const findings = parseFindings(
  [
    '| ID | Severity | Category | Title | Evidence | Impact |',
    '|---|---|---|---|---|---|',
    '| AUD-002 | **Critical** | Technical Gap | Not on a remote | x | y |',
    '| AUD-010 | Medium | Technical Gap | Override | x | y |',
    '| AUD-028 | Low | Technical Gap | Tests | x | y |',
    '| AUD-031 | **High** | Technical Gap | Retry storm | x | y |',
    '| AUD-004 | What is incomplete | evidence | x |', // §4-style table: not a severity
  ].join('\n'),
);

describe('parsePlan', () => {
  it('reads stages in number order with phase metadata, and stops at a non-phase heading', () => {
    assert.deepEqual(stages.map((s) => s.number), [1, 2]);
    const r21 = stages[1].phases[0];
    assert.deepEqual(r21, {
      id: 'R2.1',
      stage: 2,
      title: 'Email override',
      type: 'build',
      resolves: ['AUD-010', 'AUD-028'],
      dependsOn: ['R1.1'],
      decisions: ['DEC-8'],
      file: 'stage-2-b.md',
    });
    assert.equal(stages[0].phases[0].type, 'ops');
    assert.deepEqual(stages[0].phases[0].dependsOn, []);
  });
});

describe('parseFindings', () => {
  it('keeps only summary rows with a severity', () => {
    assert.deepEqual(findings.map((f) => `${f.id}:${f.severity}`), ['AUD-002:Critical', 'AUD-010:Medium', 'AUD-028:Low', 'AUD-031:High']);
  });
});

describe('applyTrailers', () => {
  const c = (sha: string, body: string) => ({ sha, date: '2026-12-14', body });

  it('lets the latest trailer win, keeps done on a later start, and records gates', () => {
    const r = applyTrailers(stages, [c('a', 'x\n\nDec13: R1.1'), c('b', 'Dec13-Done: R1.1'), c('c', 'Dec13: R1.1\nDec13-Gate: 1')]);
    assert.equal(r.phases.get('R1.1')!.state, 'done');
    assert.deepEqual(r.phases.get('R1.1')!.commits, ['a', 'b', 'c']);
    assert.equal(r.gates.get(1), '2026-12-14');
  });

  it('handles blocked, reopen, lists and unknown ids, and ignores other namespaces', () => {
    const r = applyTrailers(stages, [c('a', 'Dec13-Blocked: R2.1, R9.9'), c('b', 'Dec13-Reopen: R2.1'), c('d', 'Phase-Done: R1.1\nModule-Done: M1')]);
    assert.equal(r.phases.get('R2.1')!.state, 'in_progress');
    assert.equal(r.phases.get('R1.1')!.state, 'not_started');
    assert.deepEqual(r.unknown, ['R9.9']);
  });
});

describe('closedFindings, readyPhases and render', () => {
  it('closes a finding only when every owning phase is done', () => {
    const { phases } = applyTrailers(stages, [{ sha: 'a', date: '2026-12-14', body: 'Dec13-Done: R1.1' }]);
    assert.deepEqual([...closedFindings(stages, phases)], ['AUD-002']); // AUD-010 also needs R2.1
    assert.deepEqual(readyPhases(stages, phases).map((p) => p.id), ['R2.1']);
  });

  it('renders progress, waiting dependencies, open urgent findings and unassigned findings', () => {
    const md = render(stages, applyTrailers(stages, []), findings);
    assert.match(md, /0\/2 \(0%\)/);
    assert.match(md, /waits for R1\.1/);
    assert.match(md, /`AUD-002` \(Critical\) Not on a remote: R1\.1/);
    assert.match(md, /Not in any phase: `AUD-031`/);
    assert.match(md, /R1\.1 Push/); // ready list
  });
});
