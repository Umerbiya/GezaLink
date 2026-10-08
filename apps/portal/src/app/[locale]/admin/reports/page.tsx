import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Building2, HandCoins, Receipt, ShieldAlert, ChevronRight, Filter, PhoneCall } from 'lucide-react';

export const metadata = { title: 'Reports | Gezalink Portal' };

const REPORTS = [
  { href: '/admin/reports/listings', title: 'Listings report', desc: 'Source, status, days-on-platform, high-value.', icon: Building2 },
  { href: '/admin/reports/deals', title: 'Deals report', desc: 'Closing price, commission, verification status.', icon: Receipt },
  { href: '/admin/reports/commissions', title: 'Commissions report', desc: 'Payouts by recipient, status and aging.', icon: HandCoins },
  { href: '/admin/reports/leakage', title: 'Leakage indicators', desc: 'Rented/sold outside platform after a showing, offer or shortlist.', icon: ShieldAlert },
  { href: '/admin/reports/requirements', title: 'Requirements funnel', desc: 'Created → qualified → active → showing → offer → accepted → fulfilled, plus where the rest left.', icon: Filter },
  { href: '/admin/reports/intake', title: 'Intake performance', desc: 'Inquiries handled, time to handle, unreachable and qualification rates, per agent.', icon: PhoneCall },
  { href: '/admin/reports/fallback', title: 'Blocked-fallback impact', desc: 'Showings that fell back from the primary rep, by city + reason.', icon: ShieldAlert },
];

export default async function ReportsIndexPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/admin');

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Reports</h1>
        <p className="text-sm text-muted-foreground mt-1">Cursor-paginated, CSV-exportable platform reports.</p>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {REPORTS.map((r) => (
          <Link key={r.href} href={r.href}>
            <Card className="bg-card border-border shadow-none transition-colors hover:border-indigo-500/40">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <r.icon className="h-5 w-5 text-indigo-400" /> {r.title}
                  <ChevronRight className="h-4 w-4 ml-auto text-muted-foreground" />
                </CardTitle>
                <CardDescription>{r.desc}</CardDescription>
              </CardHeader>
              <CardContent className="pt-0" />
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
