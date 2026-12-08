import { describe, expect, it } from 'vitest';
import {
  chronological, conversationErrorMessage, countReports, messageReasonLabel, oldestFirst, parseReportKind, parseReportTab, reportKindHref, reportsHref, senderLabels,
} from './reports';

describe('parseReportKind', () => {
  it('selects chat only for kind=chat; everything else is the listing reports', () => {
    expect(parseReportKind('chat')).toBe('chat');
    expect(parseReportKind(['chat', 'listings'])).toBe('chat');
    expect(parseReportKind('listings')).toBe('listings');
    expect(parseReportKind(undefined)).toBe('listings');
    expect(parseReportKind('nope')).toBe('listings');
  });
  it('leaves the listing tabs alone', () => {
    expect(parseReportTab(undefined)).toBe('pending');
    expect(parseReportTab('dismissed')).toBe('dismissed');
  });
  it('links the listing tab to the bare route and the chat tab to ?kind=chat', () => {
    expect(reportKindHref('listings')).toBe('/admin/moderation/reports');
    expect(reportKindHref('chat')).toBe('/admin/moderation/reports?kind=chat');
  });
});

describe('ordering', () => {
  it('puts the oldest report first', () => {
    const out = oldestFirst([{ first_reported_at: '2026-12-03T10:00:00Z', id: 'b' }, { first_reported_at: '2026-12-01T10:00:00Z', id: 'a' }]);
    expect(out.map((x) => x.id)).toEqual(['a', 'b']);
  });
  it('shows a thread oldest message first', () => {
    expect(chronological([{ seq: 3 }, { seq: 1 }, { seq: 2 }]).map((m) => m.seq)).toEqual([1, 2, 3]);
  });
  it('labels senders by first appearance and skips system rows', () => {
    const labels = senderLabels([{ sender_id: null }, { sender_id: 'x' }, { sender_id: 'y' }, { sender_id: 'x' }]);
    expect(labels.get('x')).toBe('Person 1');
    expect(labels.get('y')).toBe('Person 2');
    expect(labels.size).toBe(2);
  });
});

describe('copy', () => {
  it('maps the codes the three actions can answer', () => {
    expect(conversationErrorMessage({ code: 'CONFLICT', message: 'conversation_not_found' })).toMatch(/no longer exists/);
    expect(conversationErrorMessage({ code: 'CONFLICT', message: 'forbidden' })).toMatch(/open report/);
    expect(conversationErrorMessage({ code: 'ASSIGNMENT_BLOCKED', message: 'Your account is suspended. Contact support.' })).toMatch(/suspended/);
    expect(conversationErrorMessage({ code: 'FORBIDDEN', message: 'You are not allowed to resolve a report.' })).toMatch(/cannot read/);
    expect(conversationErrorMessage({ code: 'CONFLICT', message: 'not_found' })).toMatch(/no open report/);
    expect(conversationErrorMessage({ code: 'INTERNAL', message: 'Something went wrong.' })).toMatch(/Try again/);
    expect(conversationErrorMessage(null)).toMatch(/Try again/);
  });
  it('names every message-report reason', () => {
    for (const r of ['spam', 'harassment', 'scam', 'inappropriate', 'other']) expect(messageReasonLabel(r)).not.toBe(r);
  });
});

describe('listing-report pagination (M5)', () => {
  it('reads the tab counts from the grouped count, not from the loaded page', () => {
    expect(countReports({ pending: 120, reviewed: 3, all: 130 })).toEqual({ pending: 120, reviewed: 3, action_taken: 0, dismissed: 0, all: 130 });
    expect(countReports(null)).toEqual({ pending: 0, reviewed: 0, action_taken: 0, dismissed: 0, all: 0 });
  });
  it('links a tab and a cursor page', () => {
    expect(reportsHref('pending')).toBe('/admin/moderation/reports');
    expect(reportsHref('dismissed')).toBe('/admin/moderation/reports?status=dismissed');
    expect(reportsHref('pending', 'abc')).toBe('/admin/moderation/reports?cursor=abc');
    expect(reportsHref('all', 'abc')).toBe('/admin/moderation/reports?status=all&cursor=abc');
  });
});
