import { StatusBadges, TrustBadges } from '@/components/badges/trust-badges';

/**
 * The other person's badges in the inbox (S5.6, decision D17): the trust badges (a profile shows all three) and the one status badge a
 * thread carries, "Responds quickly". Derived by the server, never decided here; never a phone number.
 */
export function CounterpartBadges({ trust, status, size = 'sm' }: { trust: readonly string[]; status: readonly string[]; size?: 'sm' | 'md' }) {
  const quick = status.filter((b) => b === 'responds_quickly');
  if (trust.length === 0 && quick.length === 0) return null;
  return (
    <span className="flex flex-wrap items-center gap-1">
      <TrustBadges badges={trust} size={size} />
      <StatusBadges badges={quick} size={size} />
    </span>
  );
}
