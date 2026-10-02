import { apiClient } from '@/lib/api';
import type { BoostBank, BoostPackage, BoostRequest } from '@/types/listing-management';

/**
 * Listing boosting via bank transfer (see db/2026-07-05-boost-and-listing-media.sql).
 * The owner picks a package + bank, transfers, and submits the bank reference; an
 * admin approves (`approve_boost`) to activate the Featured placement.
 */

const ERROR_MESSAGES: Record<string, string> = {
  unauthenticated: 'Please sign in again to continue.',
  not_found: 'This listing no longer exists.',
  forbidden: 'You can only boost your own listings.',
  listing_not_active: 'Only live listings can be boosted. Submit and get it approved first.',
  invalid_package: 'That boost package is unavailable.',
  invalid_bank: 'Choose a valid bank.',
  invalid_reference: 'Enter the bank transfer reference (at least 3 characters).',
  boost_pending: 'This listing already has a boost request awaiting approval.',
};

export function friendlyBoostError(err: unknown): string {
  const message =
    err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : '';
  return ERROR_MESSAGES[message] ?? 'Something went wrong. Please try again.';
}

interface BoostOptionsRow {
  packages: { id: string; label: string; duration_days: number; price_etb: string }[];
  banks: { id: string; bank_name: string; account_name: string; account_number: string }[];
}

/** Boost packages + bank accounts for the purchase screen. */
export async function fetchBoostOptions(): Promise<{ packages: BoostPackage[]; banks: BoostBank[] }> {
  const { data, error } = await apiClient.call<BoostOptionsRow>('get_boost_options');
  if (error) throw error;
  const r = data ?? { packages: [], banks: [] };
  return {
    packages: r.packages.map((p) => ({
      id: p.id,
      label: p.label,
      durationDays: p.duration_days,
      priceEtb: Number(p.price_etb),
    })),
    banks: r.banks.map((b) => ({
      id: b.id,
      bankName: b.bank_name,
      accountName: b.account_name,
      accountNumber: b.account_number,
    })),
  };
}

/** Submit a bank-transfer boost request; returns the new record id. */
export async function requestBoost(
  listingId: string,
  packageId: string,
  bankAccountId: string,
  bankReference: string,
): Promise<string> {
  const { data, error } = await apiClient.call<string>('request_boost', {
    p_listing_id: listingId,
    p_package_id: packageId,
    p_bank_account_id: bankAccountId,
    p_bank_reference: bankReference.trim(),
  });
  if (error) throw error;
  return data as string;
}

interface BoostRequestRow {
  id: string;
  status: string;
  amount: string;
  duration_days: number;
  bank_name: string | null;
  bank_reference: string | null;
  created_at: string;
  expires_at: string | null;
  listing_title: string;
  listing_id: string;
  package_label: string | null;
}

/** The caller's boost requests, newest first. */
export async function fetchMyBoostRequests(): Promise<BoostRequest[]> {
  const { data, error } = await apiClient.call<BoostRequestRow[]>('get_my_boost_requests');
  if (error) throw error;
  const rows = data ?? [];
  return rows.map((r) => ({
    id: r.id,
    status: r.status as BoostRequest['status'],
    amount: Number(r.amount),
    durationDays: r.duration_days,
    bankName: r.bank_name ?? undefined,
    bankReference: r.bank_reference ?? undefined,
    createdAt: r.created_at,
    expiresAt: r.expires_at ?? undefined,
    listingTitle: r.listing_title,
    listingId: r.listing_id,
    packageLabel: r.package_label ?? undefined,
  }));
}
