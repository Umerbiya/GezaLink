import type { CalendarSlot } from '@/types';
import { rpc } from './rpc';

/** All calendar rows for the broker between two ISO dates (YYYY-MM-DD). */
export function listSlots(from: string, to: string) {
  return rpc<CalendarSlot[]>('list_broker_slots', { p_from: from, p_to: to });
}

/** Block a fixed daily slot as personal or company time (pr-broker §9.5). */
export function blockSlot(date: string, slotIndex: number, type: 'personal_time' | 'company_activity') {
  return rpc<{ id: string }>('block_broker_slot', {
    p_date: date,
    p_slot_index: slotIndex,
    p_type: type,
  });
}

/** Remove a personal/company block → slot returns to Available. */
export function unblockSlot(slotId: string) {
  return rpc<{ ok: boolean }>('unblock_broker_slot', { p_slot_id: slotId });
}

/** Move an assigned showing to a new available slot (pr-broker §9.6). */
export function rescheduleShowing(showingId: string, date: string, slotIndex: number) {
  return rpc<{ ok: boolean }>('reschedule_broker_showing', {
    p_showing_id: showingId,
    p_date: date,
    p_slot_index: slotIndex,
  });
}

/**
 * Fan-out overdue showing notifications to the rep, city admins, and call
 * center agents. Deduped server-side (8 h window). Call when today's schedule
 * loads and at least one slot-time has passed with an unstarted showing.
 */
export function notifyOverdueShowings() {
  return rpc<{ notified: number }>('notify_overdue_showings');
}
