import { getTenantLeads } from '@Gezalink/api/public/tenant-account';
import { getServerSession } from '@Gezalink/api/auth';
import { redirect } from 'next/navigation';
import Image from 'next/image';
import Link from 'next/link';
import { Building2, MessageSquare, Phone } from 'lucide-react';

export const dynamic = 'force-dynamic';

const statusColors: Record<string, string> = {
  new: 'bg-blue-100 text-blue-800 border-blue-200',
  unlocked: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  contacted: 'bg-amber-100 text-amber-800 border-amber-200',
  converted: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  archived: 'bg-slate-100 text-slate-800 border-slate-200',
};

export default async function TenantLeadsPage({ params }: { params: { locale: string } }) {
  const { data: session } = await getServerSession();
  if (!session?.user) redirect(`/${params.locale}/auth/login`);

  const { data: leads, error } = await getTenantLeads(session.user.id);

  if (error || !leads) {
    return <div className="text-rose-600">Failed to load leads.</div>;
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900">My Leads</h1>

      {leads.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-12 text-center shadow-sm">
          <MessageSquare size={48} className="mx-auto text-slate-300" />
          <h3 className="mt-4 text-lg font-medium text-slate-900">No leads found</h3>
          <p className="mt-2 text-slate-500">When you request contact for a premium listing, it will appear here.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {leads.map(lead => {
            const adminPhone = lead.assigned_subcity_admin?.subcity_phone_number || lead.assigned_subcity_admin?.profile.phone_number;
            let whatsappLink = null;
            let telegramLink = null;
            if (adminPhone) {
              const cleanPhone = adminPhone.replace(/[^0-9]/g, '');
              const encodedTitle = encodeURIComponent(`I'm following up on my lead for: ${lead.listing.title}`);
              whatsappLink = `https://wa.me/${cleanPhone}?text=${encodedTitle}`;
              telegramLink = `https://t.me/${cleanPhone}`;
            }

            const isArchived = lead.status === 'archived';

            return (
              <div key={lead.id} className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm sm:flex-row">
                {/* Thumbnail */}
                <div className="relative h-48 w-full bg-slate-100 sm:h-auto sm:w-48 sm:flex-shrink-0">
                  {lead.listing.media[0]?.watermarked_url ? (
                    <Image
                      src={lead.listing.media[0].watermarked_url}
                      alt={lead.listing.title}
                      fill
                      className="object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-400">
                      <Building2 size={32} />
                    </div>
                  )}
                </div>

                {/* Content */}
                <div className="flex flex-1 flex-col justify-between p-5">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${statusColors[lead.status] || 'bg-slate-100 text-slate-800'}`}>
                        {lead.status === 'new' ? 'Awaiting Callback' : lead.status}
                      </span>
                      <span className="text-xs text-slate-500">
                        {new Date(lead.created_at).toLocaleDateString()}
                      </span>
                    </div>

                    <div>
                      <h3 className="text-lg font-bold text-slate-900 line-clamp-1">{lead.listing.title}</h3>
                      <p className="mt-1 text-sm font-medium text-indigo-600">
                        ETB {Number(lead.listing.price).toLocaleString()}
                      </p>
                    </div>

                    <p className="text-sm text-slate-600 line-clamp-2 italic">
                      &quot;{lead.message}&quot;
                    </p>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
                    <Link
                      href={`/listings/${lead.listing_id}`}
                      className="inline-flex items-center justify-center rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                    >
                      View Listing
                    </Link>

                    {!isArchived && whatsappLink && (
                      <a
                        href={whatsappLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 rounded-xl bg-green-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-green-700"
                      >
                        <Phone size={16} /> Unlock Contact
                      </a>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
