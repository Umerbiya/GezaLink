/** M3: the "Chat messages" tab rendered to static HTML. Proves the empty state, the queue facts, and that nothing is read before a click. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const read = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api/modules/engagement/actions', () => ({
  readReportedConversationAction: (...a: unknown[]) => read(...a),
  resolveReportedConversationAction: async () => ({ data: { closed: 1 }, error: null }),
}));

import type { ReportedConversation } from '@Gezalink/api/modules/engagement';
import { ConversationReportDetail } from './ConversationReportDetail';
import { ConversationReportsQueue, ReportKindNav } from './ConversationReportsQueue';

const item = (over: Partial<ReportedConversation> = {}): ReportedConversation => ({
  conversation_id: 'c1', listing_id: 'l1', listing_reference: 'GZ-2026-000125', listing_title: '2-bedroom in Bole', open_reports: 2,
  first_reported_at: '2026-12-01T08:00:00.000Z', last_reported_at: '2026-12-02T08:00:00.000Z', reasons: ['scam', 'spam'], ...over,
});
const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

describe('ConversationReportsQueue', () => {
  it('shows an empty state', () => {
    expect(html(createElement(ConversationReportsQueue, { items: [] }))).toContain('No reported conversations');
  });

  it('lists oldest first with reasons, report count and resolve actions, and reads nothing on render', () => {
    const out = html(createElement(ConversationReportsQueue, {
      items: [item({ conversation_id: 'late', listing_title: 'Later one', first_reported_at: '2026-12-05T08:00:00.000Z' }), item()],
    }));
    expect(out.indexOf('2-bedroom in Bole')).toBeLessThan(out.indexOf('Later one'));
    expect(out).toContain('2 open reports');
    expect(out).toContain('Scam');
    expect(out).toContain('Spam');
    expect(out).toContain('Viewing this conversation is recorded in the audit log.');
    expect(out).toContain('Read conversation');
    expect(out).toContain('Resolve');
    expect(out).toContain('Dismiss');
    expect(read).not.toHaveBeenCalled();
  });
});

describe('ConversationReportDetail', () => {
  it('asks before loading: the audit notice and a button, no messages', () => {
    const out = html(createElement(ConversationReportDetail, { conversationId: 'c1' }));
    expect(out).toContain('recorded in the audit log');
    expect(out).not.toContain('Reported conversation');
    expect(read).not.toHaveBeenCalled();
  });
});

describe('ReportKindNav', () => {
  it('links both tabs, marks the active one and shows the chat count', () => {
    const out = html(createElement(ReportKindNav, { kind: 'chat', chatCount: 3 }));
    expect(out).toContain('href="/admin/moderation/reports"');
    expect(out).toContain('href="/admin/moderation/reports?kind=chat"');
    expect(out).toContain('aria-current="page"');
    expect(out).toContain('>3<');
  });
  it('omits the count when it could not be loaded', () => {
    expect(html(createElement(ReportKindNav, { kind: 'listings', chatCount: null }))).not.toMatch(/tabular-nums/);
  });
});
