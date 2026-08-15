import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Local-first Agreement draft storage (§9, Phase 2, Objective 3). Sub-city
 * admins/brokers fill Agreements in low-signal areas — every draft is written
 * here FIRST (instant, offline-safe), then a background sync pushes it to the
 * server via save_agreement_draft (idempotent on client_draft_id, so a retried
 * sync never duplicates).
 */

const STORAGE_KEY = 'gzp_agreement_drafts';

export interface LocalAgreementDraft {
  clientDraftId: string;
  listingId: string;
  showingRequestId?: string | null;
  leadId?: string | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  tenantName?: string | null;
  tenantPhone?: string | null;
  agreedAmount?: string | null;
  leasePeriodMonths?: number | null;
  otherTerms?: string | null;
  /** Device-reported — captured once, at fill time, never overwritten by sync. */
  deviceFilledAt: string; // ISO
  fillLat?: number | null;
  fillLng?: number | null;
  /** Set once the server has accepted this draft at least once. */
  serverId?: string | null;
  serverStatus?: string | null;
  /** True while local edits haven't yet round-tripped to the server. */
  pendingSync: boolean;
  updatedAt: string; // ISO — local edit time
}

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
    return raw ? JSON.parse(raw) : {};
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

/** Find the most recent local draft for a listing (used to resume an in-progress fill). */
export async function getLocalDraftForListing(listingId: string): Promise<LocalAgreementDraft | null> {
  const all = await listLocalDrafts();
  return all.find((d) => d.listingId === listingId) ?? null;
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
