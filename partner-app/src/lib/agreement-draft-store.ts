import AsyncStorage from '@react-native-async-storage/async-storage';

import { normalizeStoredDraft, type LocalAgreementDraft } from '@/lib/agreement-payload';

export type { LocalAgreementDraft } from '@/lib/agreement-payload';

/**
 * Local-first Agreement draft storage (§9, Phase 2, Objective 3). Sub-city
 * admins/brokers fill Agreements in low-signal areas — every draft is written
 * here FIRST (instant, offline-safe), then a background sync pushes it to the
 * server via save_agreement_draft (idempotent on client_draft_id, so a retried
 * sync never duplicates).
 *
 * Drafts are keyed by the ACCEPTED OFFER they capture (D10). Drafts written by a build before
 * Phase 4.2 carry a lead and a listing instead; `normalizeStoredDraft` renames those keys on
 * read and the server maps them during the compatibility window.
 */

const STORAGE_KEY = 'gzp_agreement_drafts';

function uuidv4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

async function readAll(): Promise<Record<string, LocalAgreementDraft>> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    return Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, normalizeStoredDraft(v)]));
  } catch {
    return {};
  }
}

async function writeAll(drafts: Record<string, LocalAgreementDraft>): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(drafts));
}

export function newClientDraftId(): string {
  return uuidv4();
}

export async function getLocalDraft(clientDraftId: string): Promise<LocalAgreementDraft | null> {
  const all = await readAll();
  return all[clientDraftId] ?? null;
}

export async function listLocalDrafts(): Promise<LocalAgreementDraft[]> {
  const all = await readAll();
  return Object.values(all).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function listPendingDrafts(): Promise<LocalAgreementDraft[]> {
  return (await listLocalDrafts()).filter((d) => d.pendingSync);
}

/** The most recent local draft for an offer (used to resume an in-progress fill). */
export async function getLocalDraftForOffer(offerId: string): Promise<LocalAgreementDraft | null> {
  const all = await listLocalDrafts();
  return all.find((d) => d.offerId === offerId) ?? null;
}

export async function saveLocalDraft(draft: Omit<LocalAgreementDraft, 'pendingSync' | 'updatedAt'>): Promise<LocalAgreementDraft> {
  const all = await readAll();
  const next: LocalAgreementDraft = { ...draft, pendingSync: true, updatedAt: new Date().toISOString() };
  all[draft.clientDraftId] = next;
  await writeAll(all);
  return next;
}

export async function markDraftSynced(clientDraftId: string, serverId: string, serverStatus: string): Promise<void> {
  const all = await readAll();
  const existing = all[clientDraftId];
  if (!existing) return;
  all[clientDraftId] = { ...existing, serverId, serverStatus, pendingSync: false };
  await writeAll(all);
}
