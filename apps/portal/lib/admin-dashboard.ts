import type { Tone } from './finance';
import { waitingText } from './finance';

/**
 * Pure rules of the dashboard's tiles (S6.1): how a queue's state reads, how the funnel is laid out. Kept out of the components so the
 * wording and the colour are testable, and so a colour never carries a state on its own (every tone has a word, `queueWord`).
 */

/** An empty queue is calm, a queue with waiting items is neutral, one with items past their SLA is a problem. */
export function queueTone(pending: number, breached: number): Tone {
  if (breached > 0) return 'danger';
  if (pending > 0) return 'info';
  return 'success';
}

/** The state of a queue as a sentence fragment: `3 past the 24 h SLA`, `Nothing waiting`, `Within the 24 h SLA`. */
export function queueWord(pending: number, breached: number, slaHours: number): string {
  if (pending === 0) return 'Nothing waiting';
  if (breached > 0) return `${breached} past the ${slaHours} h SLA`;
  return `Within the ${slaHours} h SLA`;
}

/** `null` when nothing waits, otherwise `Oldest: 3 h 10 min`. */
export function oldestWord(minutes: number | null, pending: number): string | null {
  if (pending === 0 || minutes === null || minutes === undefined) return null;
  return `Oldest: ${waitingText(minutes)}`;
}

export interface FunnelInput {
  days: number;
  drafts: number;
  slot: number;
  paid_slot: number;
  live: number;
}

export interface FunnelStep {
  key: 'drafts' | 'slot' | 'live';
  label: string;
  count: number;
  /** Share of the first step, 0 to 100, whole percent (the first step is 100 unless there are none). */
  percent: number;
  /** A line under the label: how the step splits, or how it compares with the one before. */
  detail: string;
}

const pct = (part: number, whole: number): number => (whole <= 0 ? 0 : Math.round((part / whole) * 100));

/**
 * draft → paid → live. The middle step is "holds a slot": a paid one, a subscription's, or the free window's grant. While billing is
 * off every listing gets a free one, so the step reads as the share that got through the gate, and its detail says how many were paid
 * (the day fees are charged that is the number to watch).
 */
export function funnelSteps(f: FunnelInput): FunnelStep[] {
  const free = Math.max(0, f.slot - f.paid_slot);
  return [
    { key: 'drafts', label: 'Started', count: f.drafts, percent: f.drafts > 0 ? 100 : 0, detail: `Listings created in the last ${f.days} days` },
    {
      key: 'slot',
      label: 'Paid for',
      count: f.slot,
      percent: pct(f.slot, f.drafts),
      detail: f.slot === 0 ? 'None holds a slot yet' : `${f.paid_slot} paid, ${free} free window`,
    },
    { key: 'live', label: 'Live', count: f.live, percent: pct(f.live, f.drafts), detail: `${pct(f.live, f.slot)}% of those holding a slot went live` },
  ];
}
