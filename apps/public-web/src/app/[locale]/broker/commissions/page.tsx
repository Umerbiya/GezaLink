import { getBrokerCommissions } from '@kiraylink/api/public/broker-finance';
import { Wallet, CheckCircle2, AlertCircle, Calendar, ChevronRight, FileText } from 'lucide-react';
import Link from 'next/link';
import dynamic from 'next/dynamic';

const InvoiceDownloadButton = dynamic(
  () => import('@/src/components/broker/invoice-download').then(mod => mod.InvoiceDownloadButton),
  { ssr: false, loading: () => <span className="text-xs text-slate-400">Loading invoice...</span> }
);

export default async function BrokerCommissionsPage() {
  const { data: commissions, error } = await getBrokerCommissions();

  if (error || !commissions) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-8 text-center text-rose-600">
        <AlertCircle className="mx-auto mb-4 h-12 w-12 opacity-50" />
        <h3 className="text-lg font-bold">Failed to load commission data</h3>
        <p className="mt-2 text-sm opacity-80">{error || 'Unknown error occurred'}</p>
      </div>
    );
  }

  return (
    <div className="space-y-8 py-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Commissions & Payouts</h1>
          <p className="mt-1 text-sm text-slate-500">Track your closed deals, pending payouts, and download invoices.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-indigo-200 bg-gradient-to-br from-indigo-50 to-white p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="rounded-full bg-indigo-100 p-2 text-indigo-600"><Wallet size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Lifetime Earnings</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">
            {commissions.lifetime_earnings}
            <span className="text-base font-semibold text-slate-500 ml-1">ETB</span>
          </p>
          <p className="text-xs text-slate-500 mt-2">Total gross commission accrued</p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 to-white p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="rounded-full bg-amber-100 p-2 text-amber-600"><AlertCircle size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Pending Payout</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">
            {commissions.pending_payout}
            <span className="text-base font-semibold text-slate-500 ml-1">ETB</span>
          </p>
          <p className="text-xs text-slate-500 mt-2">Awaiting bank transfer</p>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50 to-white p-6 shadow-sm">
          <div className="flex items-center gap-3 mb-4">
            <div className="rounded-full bg-emerald-100 p-2 text-emerald-600"><CheckCircle2 size={20} /></div>
            <h3 className="text-sm font-bold text-slate-700">Settled This Month</h3>
          </div>
          <p className="text-3xl font-extrabold text-slate-900">
            {commissions.settled_this_month}
            <span className="text-base font-semibold text-slate-500 ml-1">ETB</span>
          </p>
          <p className="text-xs text-slate-500 mt-2">Transferred to your account since 1st</p>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-sm">
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <FileText size={20} className="text-slate-400" />
            Commission Ledger
          </h2>
        </div>
        
        {commissions.history.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-white text-slate-500 uppercase text-[11px] font-bold tracking-wider border-b border-slate-200">
                <tr>
                  <th className="px-6 py-4">Transaction / Property</th>
                  <th className="px-6 py-4">Closing Price</th>
                  <th className="px-6 py-4">Commission</th>
                  <th className="px-6 py-4">Status</th>
                  <th className="px-6 py-4 text-right">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {commissions.history.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-6 py-4">
                      <div className="font-bold text-slate-900">{entry.listing_title}</div>
                      <div className="flex items-center gap-1 text-xs text-slate-500 mt-1">
                        <Calendar size={12} />
                        {entry.closed_at ? new Date(entry.closed_at).toLocaleDateString() : 'N/A'}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-slate-600 font-medium">
                      {entry.closing_price} ETB
                    </td>
                    <td className="px-6 py-4">
                      <div className="font-bold text-indigo-700">{entry.amount} ETB</div>
                      <div className="text-xs font-semibold text-slate-400 mt-0.5">{entry.commission_percent}% split</div>
                    </td>
                    <td className="px-6 py-4">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ${
                        entry.status === 'settled' ? 'bg-emerald-100 text-emerald-700' :
                        entry.status === 'approved' ? 'bg-blue-100 text-blue-700' :
                        entry.status === 'rejected' ? 'bg-rose-100 text-rose-700' :
                        'bg-amber-100 text-amber-700'
                      }`}>
                        {entry.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      {entry.status === 'settled' && entry.payout_reference ? (
                        <InvoiceDownloadButton 
                          brokerName="Broker" // Should really pass from layout or top level, but simplified here
                          listingTitle={entry.listing_title}
                          amount={entry.amount}
                          bankReference={entry.payout_reference}
                          date={entry.closed_at}
                        />
                      ) : entry.status === 'settled' && !entry.payout_reference ? (
                        <span className="text-xs font-medium text-emerald-600 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-100">Settled (No Ref)</span>
                      ) : (
                        <span className="text-xs font-medium text-slate-400">Awaiting Settlement</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="px-6 py-12 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-slate-50 border border-slate-100">
              <Wallet className="h-6 w-6 text-slate-300" />
            </div>
            <h3 className="text-sm font-semibold text-slate-900">No commissions yet</h3>
            <p className="mt-1 text-sm text-slate-500">Close a deal to see your earnings appear here.</p>
          </div>
        )}
      </div>
    </div>
  );
}
