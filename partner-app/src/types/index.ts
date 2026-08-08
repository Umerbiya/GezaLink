export type BrokerTier = 'standard' | 'verified' | 'premium';

export interface ListingVideo {
  id: string;
  storage_url: string;
  status: 'pending' | 'ready' | 'failed';
}

export type ConstructionStatus = 'off_plan' | 'under_construction' | 'ready_to_move';

export type ApplicationStatus = 'none' | 'pending' | 'approved' | 'rejected';

/** Resolved by get_broker_context — the app's central identity/gating object. */
export interface BrokerContext {
  profile_id: string;
  full_name: string;
  phone: string;
  email: string | null;
  avatar_url: string | null;
  role: string;
  tier: BrokerTier | null;
  subcity_id: string | null;
  subcity_name: string | null;
  is_active: boolean;
  is_blocked: boolean; // restricted from new showing assignments by City Admin
  member_since: string | null;
  identity_status: string | null;
  license_status: string | null;
  application_status: ApplicationStatus;
  application_reason: string | null;
  application_reference: string | null;
}

export interface DashboardStats {
  total_deals: number;
  total_received: number;
  pending_payment: number;
  deals_pending: number;
  deals_active: number;
  deals_paid: number;
  listings_active: number;
  listings_pending: number;
  listings_rejected: number;
  recent_activity: ActivityItem[];
}

export interface ActivityItem {
  id: string;
  title: string;
  body: string | null;
  created_at: string;
}

export type ListingStatus =
  | 'draft'
  | 'active'
  | 'pending_verification'
  | 'rejected' // synthesized by the API (draft + rejection_reason)
  | 'rented'
  | 'sold'
  | 'expired'
  | 'closed'
  | 'reserved' // single-unit listing with an accepted offer, locked pending lease
  | 'unavailable'
  | 'sold_outside_platform'
  | 'rented_outside_platform'
  | 'temporarily_closed';

export interface BrokerListing {
  id: string;
  title: string;
  description: string | null;
  price: number;
  purpose: 'rent' | 'sale';
  property_type: string;
  status: ListingStatus;
  subcity_id: string | null;
  subcity_name: string | null;
  woreda: string | null;
  bedrooms: number | null;
  bathrooms: number | null;
  area_sqm: number | null;
  floor_count: number | null;
  amenities: string[];
  cover_url: string | null;
  images: string[];
  video: ListingVideo | null;
  active_leads: number;
  rejection_reason: string | null;
  suspended: boolean;
  is_negotiable: boolean;
  is_high_value?: boolean;
  construction_status: ConstructionStatus;
}

export interface ListingFormValues {
  title: string;
  property_type: string;
  purpose: 'rent' | 'sale';
  price: string;
  is_negotiable: boolean;
  subcity_id: string;
  woreda: string;
  description: string;
  bedrooms: string;
  bathrooms: string;
  area_sqm: string;
  floor: string;
  amenities: string[];
  images: string[]; // storage object keys / urls
  construction_status: ConstructionStatus;
  lat: number | null;
  lng: number | null;
}

export type DealBucket = 'pending' | 'active' | 'paid';
export type DealFilterBucket = 'all' | DealBucket;
export type CommissionStatus = 'pending' | 'approved' | 'payment_submitted' | 'rejected' | 'settled';

export interface BrokerDeal {
  payout_id: string | null;
  transaction_id: string;
  listing_id: string;
  listing_title: string;
  closing_price: number;
  commission_amount: number;
  total_commission: number | null;
  contract_type: 'rental' | 'sale' | null;
  payment_channel: string | null;
  payment_reference: string | null;
  payment_date: string | null;
  invoice_number: string | null;
  invoice_status: string | null;
  verification_status: string;
  commission_status: CommissionStatus | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  seller_name: string | null;
  seller_phone: string | null;
  bucket: DealBucket;
  closed_at: string | null;
}

export interface DealClosureValues {
  closing_price: string;
  contract_type: 'rental' | 'sale';
  buyer_name: string;
  buyer_phone: string;
  seller_name: string;
  seller_phone: string;
  payment_channel: 'bank_transfer' | 'telebirr' | 'chapa' | 'cash' | 'wallet';
  /** The specific company bank/wallet account confirmed with the buyer/seller. */
  payment_account_id: string | null;
  payment_reference: string;
  documents: string[];
  remarks: string;
}

/** Active company bank/wallet account shown at Deal Closure (list_deal_payment_accounts RPC). */
export interface PaymentAccountRow {
  id: string;
  kind: 'bank' | 'wallet';
  provider_name: string;
  account_name: string;
  account_number: string;
}

/** Live commission total for a not-yet-closed deal (get_deal_commission_preview RPC). */
export interface CommissionPreview {
  total_commission: number;
  total_commission_pct: number;
}

export type SlotType =
  | 'available'
  | 'showing_scheduled'
  | 'personal_time'
  | 'company_activity'
  | 'completed';

export interface CalendarSlot {
  id: string | null; // null for synthesized "available" slots
  slot_index: number; // 1..4
  slot_type: SlotType;
  start_at: string;
  end_at: string;
  note: string | null;
  showing_request_id: string | null;
  showing_status: string | null;
  showing_outcome: string | null;
  lead_ref: string | null;
  listing_id: string | null;
  property_title: string | null;
  tenant_name: string | null;
  tenant_phone: string | null;
}

export interface CityOption {
  id: string;
  name: string;
}

export interface SubCityOption {
  id: string;
  name: string;
  city_id: string;
  city_name: string | null;
}

export type ShowingOutcome =
  | 'interested'
  | 'not_interested'
  | 'needs_follow_up'
  | 'owner_cancelled'
  | 'tenant_did_not_attend';

export interface AppNotification {
  id: string;
  title: string;
  body: string | null;
  deep_link: string | null;
  is_read: boolean;
  created_at: string;
}

export interface NotificationPrefs {
  push_enabled: boolean;
  listings: boolean;
  deals: boolean;
  showings: boolean;
  account: boolean;
}
