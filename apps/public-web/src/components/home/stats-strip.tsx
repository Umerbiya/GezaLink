import type { PlatformStats } from '@/src/lib/public-types';

// ============================================================================
// STATS STRIP — "Trusted by Addis Ababa"
// Server Component — receives pre-fetched stats as props
// ============================================================================

function formatStatNumber(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M+`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K+`;
  return n > 0 ? `${n.toLocaleString()}+` : '0';
}

interface StatItem {
  icon: React.ReactNode;
  value: string;
  label: string;
  description: string;
}

export function PlatformStatsStrip({ stats }: { stats: PlatformStats }) {
  const items: StatItem[] = [
    {
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-6 w-6 text-indigo-600" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M3 9.75L12 3l9 6.75V21H3V9.75z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 21V12h6v9" />
        </svg>
      ),
      value: formatStatNumber(stats.active_listings),
      label: 'Active Listings',
      description: 'Properties available right now',
    },
    {
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-6 w-6 text-emerald-600" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
      ),
      value: formatStatNumber(stats.closed_deals),
      label: 'Closed Deals',
      description: 'Successfully matched & closed',
    },
    {
      icon: (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-6 w-6 text-violet-600" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
      ),
      value: formatStatNumber(stats.registered_brokers),
      label: 'Verified Brokers',
      description: 'Field agents across Addis Ababa',
    },
  ];

  return (
    <section
      className="border-y border-slate-200 bg-white py-10"
      aria-label="Trusted by Addis Ababa — platform statistics"
    >
      <div className="mx-auto max-w-screen-xl px-4 sm:px-6">
        <p className="mb-8 text-center text-xs font-bold uppercase tracking-widest text-slate-400">
          Trusted by Addis Ababa
        </p>
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          {items.map((stat) => (
            <div
              key={stat.label}
              className="flex flex-col items-center gap-2 rounded-2xl border border-slate-100 bg-slate-50/60 p-6 text-center"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white shadow-sm">
                {stat.icon}
              </div>
              <p className="text-3xl font-black tracking-tight text-slate-900">{stat.value}</p>
              <p className="text-sm font-bold text-slate-700">{stat.label}</p>
              <p className="text-xs text-slate-400">{stat.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
