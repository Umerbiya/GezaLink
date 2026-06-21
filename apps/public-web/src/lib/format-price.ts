// ============================================================================
// CLIENT-SAFE PRICE FORMATTING UTILITIES
// NO server-only imports — safe for both Server and Client Components
// ============================================================================

/**
 * Compact price label: "ETB 1.2M", "ETB 450K".
 */
export function formatEtbCompact(priceStr: string, locale: 'en' | 'am' = 'en'): string {
  const num = parseFloat(priceStr);
  const currencySymbol = locale === 'am' ? 'ብር' : 'ETB';
  const prefix = locale === 'am' ? `${currencySymbol} ` : `${currencySymbol} `; // Same spacing for now
  
  if (isNaN(num)) return `${prefix}0`;
  if (num >= 1_000_000) return `${prefix}${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${prefix}${(num / 1_000).toFixed(0)}K`;
  
  // Use en-US to ensure Arabic numerals are always used
  return `${prefix}${Math.round(num).toLocaleString('en-US')}`;
}


