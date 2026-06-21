import { getBrokerDashboard } from '@kiraylink/api/public/broker';
import { Star, AlertCircle, Building2, LayoutList, CheckCircle2, Wallet, RefreshCw } from 'lucide-react';
import Link from 'next/link';

export default async function BrokerDashboardPage() {
  const { data: dashboard, error } = await getBrokerDashboard();

  if (error || !dashboard) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-8 text-center text-rose-600">
        <AlertCircle className="mx-auto mb-4 h-12 w-12 opacity-50" />
        <h3 className="text-lg font-bold">Failed to load dashboard</h3>
        <p className="mt-2 text-sm opacity-80">{error || 'Unknown error occurred'}</p>
      </div>
    );
  }

  const { full_name, tier, subcity_name, performance_rating, stats } = dashboard;

  const renderTierBadge = (t: string) => {
    switch (t) {
      case 'verified': return <span className="inline-flex items-center rounded-full bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-700 border border-blue-200">✓ Verified</span>;
      case 'premium': return <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-700 border border-amber-200">⭐ Premium</span>;
      default: return <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-700 border border-slate-200">Standard</span>;
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900 tracking-tight">
            Welcome back, {full_name}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            {renderTierBadge(tier)}
            <span className="text-sm font-medium text-slate-500 flex items-center gap-1.5">
              <Building2 size={16} /> {subcity_name} SubCity
            </span>
          </div>
        </div>

        <div className="flex flex-col md:items-end gap-1">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Performance Rating</span>
          <div className="flex items-center gap-1.5" title="Updated after each closed deal">
            <div className="flex text-amber-400">
              {[...Array(5)].map((_, i) => (
                <Star key={i} size={18} fill={i < Math.round(Number(performance_rating)) ? "currentColor" : "none"} />
              ))}
            </div>
            <span className="font-bold text-slate-800">{performance_rating}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="rounded-full bg-emerald-100 p-2 text-emerald-600"><CheckCircle2 size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Active Listings</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">{stats.active_listings}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="rounded-full bg-amber-100 p-2 text-amber-600"><RefreshCw size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Pending Review</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">{stats.pending_listings}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="rounded-full bg-indigo-100 p-2 text-indigo-600"><Building2 size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Closed Deals</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">{stats.closed_deals}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="rounded-full bg-emerald-100 p-2 text-emerald-600"><Wallet size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Total Earned</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">
            {stats.total_commission_earned}
            <span className="text-base font-semibold text-slate-500 ml-1">ETB</span>
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-3 mb-3">
            <div className="rounded-full bg-amber-100 p-2 text-amber-600"><Wallet size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Pending Payout</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">
            {stats.pending_payout}
            <span className="text-base font-semibold text-slate-500 ml-1">ETB</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-8">
        <Link href="/broker/listings" className="group rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-white p-6 shadow-sm hover:shadow-md transition-all">
          <div className="flex items-center justify-between mb-4">
            <div className="rounded-full bg-indigo-100 p-3 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white transition-colors"><LayoutList size={24} /></div>
            <span className="text-sm font-bold text-indigo-600 group-hover:translate-x-1 transition-transform">→</span>
          </div>
          <h3 className="text-lg font-bold text-slate-900">My Listings</h3>
          <p className="mt-1 text-sm text-slate-500">Manage your active listings and add new properties.</p>
        </Link>
        
        <Link href="/broker/commissions" className="group rounded-2xl border border-indigo-100 bg-gradient-to-br from-indigo-50 to-white p-6 shadow-sm hover:shadow-md transition-all">
          <div className="flex items-center justify-between mb-4">
            <div className="rounded-full bg-indigo-100 p-3 text-indigo-600 group-hover:bg-indigo-600 group-hover:text-white transition-colors"><Wallet size={24} /></div>
            <span className="text-sm font-bold text-indigo-600 group-hover:translate-x-1 transition-transform">→</span>
          </div>
          <h3 className="text-lg font-bold text-slate-900">Commissions & Payouts</h3>
          <p className="mt-1 text-sm text-slate-500">Track earnings, view payout history, and download invoices.</p>
        </Link>
      </div>
    </div>
  );
}
