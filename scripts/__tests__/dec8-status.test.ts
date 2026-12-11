/**
 * The dec-8 remediation tracker: plan parsing and trailer semantics.
 *
 *   node --import tsx --test scripts/__tests__/dec8-status.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { applyTrailers, closedFindings, parseFindings, parsePlan, render } from '../dec8-status';

const plan = parsePlan(
  [
    '# Plan',
    '## Sequencing',
    '## Module 1: Auth `limits`',
    '',
    '- **Wave:** 1',
    '- **Depends on:** none',
    '- **Resolves:** BUG-001, BUG-002.',
    '## Module 2: Dead code',
    '',
    '- **Wave:** 2',
    '- **Depends on:** M1, and some evidence',
    '- **Resolves:** BUG-002, DEAD-001 (except media)',
    '- **Wave:** 9',
  ].join('\n'),
  ['module_01_auth.md', 'module_02_dead.md'],
);

describe('parsePlan', () => {
  it('reads modules with wave, dependencies, findings and prompt file', () => {
    assert.equal(plan.length, 2);
    assert.deepEqual(plan[0], { id: 'M1', number: 1, title: 'Auth limits', wave: 1, dependsOn: [], resolves: ['BUG-001', 'BUG-002'], prompt: 'module_01_auth.md' });
    assert.deepEqual(plan[1].dependsOn, ['M1']);
    assert.deepEqual(plan[1].resolves, ['BUG-002', 'DEAD-001']);
  });
});

describe('parseFindings', () => {
  it('collects ids from the summary matrix only', () => {
    const ids = parseFindings('| ID | x |\n| BUG-001 | a |\n| GAP-002 | b |\ntext BUG-009 here\n');
    assert.deepEqual(ids, ['BUG-001', 'GAP-002']);
  });
});

describe('applyTrailers', () => {
  const c = (sha: string, body: string) => ({ sha, date: '2026-12-09', body });

  it('lets the latest trailer win and keeps done on a later start', () => {
    const { statuses } = applyTrailers(plan, [c('a', 'x\n\nModule: M1'), c('b', 'y\n\nModule-Done: M1'), c('c', 'z\n\nModule: M1')]);
    assert.equal(statuses.get('M1')!.state, 'done');
    assert.deepEqual(statuses.get('M1')!.commits, ['a', 'b', 'c']);
  });

  it('handles blocked, reopen, lists and unknown ids', () => {
    const r = applyTrailers(plan, [c('a', 'Module-Blocked: M2, M9'), c('b', 'Module-Reopen: M2')]);
    assert.equal(r.statuses.get('M2')!.state, 'in_progress');
    assert.deepEqual(r.unknown, ['M9']);
  });
});

describe('closedFindings and render', () => {
  it('closes a finding only when every owning module is done', () => {
    const { statuses } = applyTrailers(plan, [{ sha: 'a', date: '2026-12-09', body: 'Module-Done: M1' }]);
    const { closed } = closedFindings(plan, statuses);
    assert.deepEqual([...closed], ['BUG-001']);
  });

  it('renders progress, waiting dependencies and unassigned findings', () => {
    const result = applyTrailers(plan, []);
    const md = render(plan, result, ['BUG-001', 'BUG-002', 'DEAD-001', 'PERF-002']);
    assert.match(md, /0\/2 \(0%\)/);
    assert.match(md, /waits for M1/);
    assert.match(md, /Not in any module: `PERF-002`/);
  });
});
