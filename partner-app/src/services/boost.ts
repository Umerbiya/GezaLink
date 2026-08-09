import type { BoostBank, BoostPackage, BoostRequest } from '@/types';
import { rpc } from './rpc';

/**
 * Listing boosting via bank transfer (see db/2026-08-07-broker-listing-renew-boost.sql).
 * The broker picks a package + bank, transfers, and submits the bank reference; an
 * admin approves to activate the Featured placement (pr.web-portal §admin boost review).
 */

interface BoostOptionsRow {
  packages: { id: string; label: string; duration_days: number; price_etb: string }[];
  banks: { id: string; bank_name: string; account_name: string; account_number: string }[];
}

/** Boost packages + bank accounts for the purchase screen (generic RPC, no broker scoping). */
export async function fetchBoostOptions(): Promise<{ packages: BoostPackage[]; banks: BoostBank[] }> {
  const res = await rpc<BoostOptionsRow>('get_boost_options');
  if (res.error || !res.data) throw new Error(res.error ?? 'Could not load boost options.');
  return {
    packages: res.data.packages.map((p) => ({
      id: p.id,
      label: p.label,
      durationDays: p.duration_days,
      priceEtb: Number(p.price_etb),
    })),
    banks: res.data.banks.map((b) => ({
      id: b.id,
      bankName: b.bank_name,
      accountName: b.account_name,
      accountNumber: b.account_number,
    })),
  };
}

/** Submit a bank-transfer boost request for a listing the broker owns; returns the new record id. */
export function requestBrokerBoost(
  listingId: string,
  packageId: string,
  bankAccountId: string,
  bankReference: string,
) {
  return rpc<string>('request_broker_boost', {
    p_listing_id: listingId,
    p_package_id: packageId,
    p_bank_account_id: bankAccountId,
    p_bank_reference: bankReference.trim(),
  });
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

/** The broker's own boost requests, newest first (generic RPC, scoped by requested_by_id). */
export async function fetchMyBoostRequests(): Promise<BoostRequest[]> {
  const res = await rpc<BoostRequestRow[]>('get_my_boost_requests');
  if (res.error || !res.data) throw new Error(res.error ?? 'Could not load boost requests.');
  return res.data.map((r) => ({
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
