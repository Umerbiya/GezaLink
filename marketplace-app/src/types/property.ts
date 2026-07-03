export type PropertyType = 'House' | 'Apartment' | 'Condo' | 'Land' | 'Commercial';

export type BrokerTier = 'standard' | 'verified' | 'premium';

export interface ListingAgent {
  name: string;
  role: 'Broker' | 'Owner' | 'SubCity Office';
  tier?: BrokerTier;
  /** Local phone, e.g. "0911223344". */
  phone: string;
  /** Phone used to build a wa.me link; falls back to `phone`. */
  whatsapp?: string;
  /** Telegram username without the leading @. */
  telegram?: string;
}

export interface Property {
  id: string;
  title: string;
  /** Amount in ETB. Interpreted per `priceUnit`. */
  price: number;
  priceUnit: 'month' | 'sale';
  type: PropertyType;
  beds: number;
  baths: number;
  /** Floor / plot area in square meters. */
  areaSqm: number;
  subcity: string;
  city: string;
  /** Remote cover image URL (rendered via expo-image). */
  coverImage: string;
  /** Additional gallery images. Detail view falls back to `[coverImage]`. */
  images?: string[];
  description?: string;
  amenities?: string[];
  listedBy?: ListingAgent;
  verified?: boolean;
  boosted?: boolean;
  /** WGS84 coordinates for map rendering (project.md §5). */
  lat?: number;
  lng?: number;
  /** Pushed to the bottom of results by the 30-day demotion cron (project.md §5.3). */
  isDemoted?: boolean;
}
